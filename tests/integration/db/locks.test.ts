/**
 * F5-01a · `locks.ts` contra Postgres real como `moneo_app` (M-4, EN-5, F5-01-D7).
 *
 * - `withSpaceLock`: la primera sentencia revalida la membresía (0 filas → 404, sin correr `fn`) y
 *   serializa las escrituras del mismo espacio; otro espacio no espera.
 * - `withSpaceRead`: REPEATABLE READ y READ ONLY.
 * - `withNewSpace`: entrega un UUID v4 nuevo.
 * Lo que NO prueba: qué pasa si la función se congela con la transacción abierta (R44 en Vercel):
 * eso es F5-01c, contra staging. Revisión sin contexto del 2026-11-29: H1, H3, H4 y H7 corregidos.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  withInvitationLock,
  withNewSpace,
  withSpaceLock,
  withSpaceRead,
} from "@/server/shared/db/locks";
import { invitacionVigentePorToken } from "@/server/shared/db/invitaciones";
import { ErrorApi } from "@/server/shared/http/errores";
import { buildWorld, clientePrueba, hashToken, invitacionA } from "../api/_mundo";

// Pool de 5 (POOL de client.ts): A, B y Z caben a la vez.
const p = clientePrueba();
afterAll(async () => {
  await p.$disconnect();
});

const quien = (id: string) => ({ profileId: id });

/** Espera hasta que `cond` sea verdadera (sin sleeps fijos: H3). */
async function hasta(cond: () => Promise<boolean>, plazoMs = 5_000): Promise<void> {
  const fin = Date.now() + plazoMs;
  while (!(await cond())) {
    if (Date.now() > fin) throw new Error("la condición no se cumplió a tiempo");
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** ¿Hay alguna sesión de `moneo_app` esperando un bloqueo de fila? (`pg_stat_activity`). */
async function alguienEsperaBloqueo(): Promise<boolean> {
  const filas = await p.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM pg_stat_activity
    WHERE usename = current_user AND wait_event_type = 'Lock' AND query LIKE '%FOR UPDATE OF s%'`;
  return (filas[0]?.n ?? 0n) > 0n;
}

/** Membresía que empezó hace un día y terminó hace una hora (CHECK membership_end_after_start). */
const terminada = () => ({
  createdAt: new Date(Date.now() - 86_400_000),
  endedAt: new Date(Date.now() - 3_600_000),
});

describe("F5-01a withSpaceLock", () => {
  it("M-4: miembro activo → corre fn y devuelve su valor", async () => {
    const w = await buildWorld(p);
    expect(await withSpaceLock(quien(w.beto.id), w.X, async () => 42, p)).toBe(42);
  });

  it("M-4: otro espacio, espacio inexistente, membresía terminada o espacio borrado → 404 sin correr fn", async () => {
    const w = await buildWorld(p);
    const ex = randomUUID();
    await p.profile.create({ data: { id: ex, displayName: "Ex" } });
    // Estado que v1 no produce (salir es v1.1): membresía terminada insertada a mano.
    await p.membership.create({
      data: { spaceId: w.Z, profileId: ex, role: "collaborator", ...terminada() },
    });
    // Estado que v1 no produce (borrar espacio es v1.1): espacio borrado con su dueña activa.
    const duena = randomUUID();
    await p.profile.create({ data: { id: duena, displayName: "Dueña" } });
    const { id: borrado } = await p.space.create({
      data: { kind: "shared", name: "Borrado", createdById: duena, deletedAt: new Date() },
      select: { id: true },
    });
    await p.membership.create({ data: { spaceId: borrado, profileId: duena, role: "owner" } });

    let corrio = 0;
    const fn = async () => {
      corrio++;
    };
    for (const [actor, espacio] of [
      [quien(w.carla.id), w.X],
      [quien(w.ana.id), randomUUID()],
      [quien(ex), w.Z],
      [quien(duena), borrado],
    ] as const) {
      const err = await withSpaceLock(actor, espacio, fn, p).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ErrorApi);
      expect((err as ErrorApi).codigo).toBe("not_found");
    }
    expect(corrio).toBe(0);
    // Control: los mismos espacios sí abren para quien es miembro activo.
    expect(await withSpaceLock(quien(w.eva.id), w.Z, async () => "ok", p)).toBe("ok");
  });

  it("M-4: dos escrituras del mismo espacio se serializan; la de otro espacio no espera", async () => {
    const w = await buildWorld(p);
    const orden: string[] = [];
    let soltar!: () => void;
    const retenido = new Promise<void>((r) => (soltar = r));
    let avisarEntrada!: () => void;
    const aEntro = new Promise<void>((r) => (avisarEntrada = r));

    const primera = withSpaceLock(
      quien(w.ana.id),
      w.X,
      async () => {
        orden.push("A entra");
        avisarEntrada();
        await retenido;
        orden.push("A sale");
      },
      p,
    );
    await aEntro; // A tiene el bloqueo de X
    const segunda = withSpaceLock(quien(w.beto.id), w.X, async () => void orden.push("B entra"), p);
    await hasta(alguienEsperaBloqueo); // B está esperando el bloqueo, medido en la base
    await withSpaceLock(quien(w.eva.id), w.Z, async () => void orden.push("Z entra"), p);
    expect(orden).toEqual(["A entra", "Z entra"]);
    soltar();
    await Promise.all([primera, segunda]);
    expect(orden).toEqual(["A entra", "Z entra", "A sale", "B entra"]);
  });
});

describe("F5-01a withSpaceRead y withNewSpace", () => {
  it("H4 de F3-02: withSpaceRead corre en REPEATABLE READ", async () => {
    const w = await buildWorld(p);
    const nivel = await withSpaceRead(
      w.X,
      async (tx) =>
        (
          await tx.$queryRaw<{ n: string }[]>`SELECT current_setting('transaction_isolation') AS n`
        )[0]?.n,
      p,
    );
    expect(nivel).toBe("repeatable read");
  });

  it("H4 de F3-02: dentro de withSpaceRead no se puede escribir (READ ONLY, 25006)", async () => {
    const w = await buildWorld(p);
    const err = (await withSpaceRead(
      w.X,
      (tx) => tx.profile.create({ data: { id: randomUUID(), displayName: "No" } }),
      p,
    ).catch((e: unknown) => e)) as {
      meta?: { driverAdapterError?: { cause?: { originalCode?: string } } };
    };
    expect(err.meta?.driverAdapterError?.cause?.originalCode).toBe("25006");
  });

  it("withNewSpace entrega un UUID v4 distinto cada vez", async () => {
    const a = await withNewSpace(async (_tx, id) => id, p);
    const b = await withNewSpace(async (_tx, id) => id, p);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});

describe("F5-01b withInvitationLock e invitacionVigentePorToken (EN-5 con EN-27)", () => {
  const H = 3_600_000;
  const bytes = (b: Buffer) => new Uint8Array(b);

  it("token vigente → entrega el espacio y la invitación, y deja los dos bloqueados", async () => {
    const w = await buildWorld(p);
    const visto = await withInvitationLock(
      bytes(hashToken(w.tokenZ)),
      new Date(),
      async (tx, inv) => {
        // Dentro de la transacción, las dos filas están bloqueadas por esta sesión.
        const n = await tx.$queryRaw<{ n: bigint }[]>`
          SELECT count(*) AS n FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
          WHERE l.pid = pg_backend_pid() AND c.relname IN ('space', 'invitation')
            AND l.mode = 'RowShareLock'`;
        return { ...inv, tablas: Number(n[0]?.n ?? 0n) };
      },
      p,
    );
    expect(visto).toEqual({ spaceId: w.Z, invitationId: w.invitacionZ, tablas: 2 });
  });

  it("inventado, vencido en el borde exacto, usado, revocado o de un espacio borrado → 404 sin correr fn", async () => {
    const w = await buildWorld(p);
    const T = new Date("2026-11-01T12:00:00.000Z");
    const borde = await invitacionA(p, w.Y, w.carla, {
      creadaEn: T,
      venceEn: new Date(T.getTime() + 72 * H),
    });
    const usado = await invitacionA(p, w.Y, w.carla, {
      creadaEn: T,
      venceEn: new Date(T.getTime() + 72 * H),
      aceptadaPor: w.beto,
    });
    const revocado = await invitacionA(p, w.Y, w.carla, {
      creadaEn: T,
      venceEn: new Date(T.getTime() + 72 * H),
      revocadaEn: T,
    });
    // Estado que v1 no produce (borrar espacio es v1.1): espacio borrado con invitación abierta.
    const duena = randomUUID();
    await p.profile.create({ data: { id: duena, displayName: "Dueña" } });
    const { id: borrado } = await p.space.create({
      data: { kind: "shared", name: "Borrado", createdById: duena, deletedAt: T },
      select: { id: true },
    });
    const enBorrado = await invitacionA(
      p,
      borrado,
      { id: duena, sesion: { ...w.dani.sesion, profileId: duena } },
      {
        creadaEn: T,
        venceEn: new Date(T.getTime() + 72 * H),
      },
    );

    const justoA72 = new Date(T.getTime() + 72 * H);
    const antes = new Date(T.getTime() + H);
    let corrio = 0;
    const fn = async () => {
      corrio++;
    };
    const casos = [
      ["no-existe", antes],
      [borde.token, justoA72],
      [usado.token, antes],
      [revocado.token, antes],
      [enBorrado.token, antes],
    ] as const;
    // E-16 busca con el mismo predicado (`db/invitaciones.ts`): los mismos casos dan null.
    for (const [token, ahora] of casos) {
      expect(await invitacionVigentePorToken(bytes(hashToken(token)), ahora, p), token).toBeNull();
    }
    expect(
      await invitacionVigentePorToken(
        bytes(hashToken(borde.token)),
        new Date(justoA72.getTime() - 1),
        p,
      ),
    ).toEqual({ spaceId: w.Y, invitationId: borde.id });
    for (const [token, ahora] of casos) {
      const err = await withInvitationLock(bytes(hashToken(token)), ahora, fn, p).catch(
        (e: unknown) => e,
      );
      expect(err, token).toBeInstanceOf(ErrorApi);
      expect((err as ErrorApi).codigo).toBe("not_found");
    }
    expect(corrio).toBe(0);
    // Control: el token del borde sí abre un milisegundo antes de las 72 h.
    expect(
      await withInvitationLock(
        bytes(hashToken(borde.token)),
        new Date(justoA72.getTime() - 1),
        async (_tx, inv) => inv.invitationId,
        p,
      ),
    ).toBe(borde.id);
  });
});
