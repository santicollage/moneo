/**
 * F5-01c · Rama de invitación de E-02: `signup_invite.allow_email(token, correo)` (F5-01-D3).
 * Casos 26 y 27 aprobados por el autor (`claude/f5-01-casos.md` del Proyecto) y las decisiones
 * F5-01c-D1 (token en claro, `now()` de la base) y D2 (tope de 3 correos por invitación).
 *
 * El mundo es el de las pruebas de API (`buildWorld`, como `moneo_app`, QUEDA escrito): la función
 * se llama por otra conexión y la lista solo la lee el dueño. Por eso nada corre dentro de
 * `enTransaccion`: cada prueba usa correos y espacios propios y `afterAll` borra sus correos.
 * Las fechas son relativas a la BASE (`now()`), no a Node: es el reloj que usa la función.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registrar } from "@/server/shared/auth/cuenta";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { crearLogger } from "@/server/shared/log";
import { CONFIG_AUTH, errorGotrue, gotrueFalso } from "../../autorizacion/gotrue";
import { liberarCorreos, permitirPorInvitacion } from "@/server/shared/db/lista-permitida";
import {
  buildWorld,
  clientePrueba,
  hashToken,
  invitacionA,
  nuevaPersona,
  type Mundo,
} from "../api/_mundo";
import { conexiones, enTransaccion, errorDe, PG } from "./_conexion";

const { app, dueno } = conexiones();
let p: PrismaClient;
const H = 3_600_000;

beforeAll(() => {
  p = clientePrueba();
});
afterAll(async () => {
  await dueno.query(`DELETE FROM signup_gate.allowed_email WHERE email LIKE 'f501c-%'`);
  await p.$disconnect();
});

const correoNuevo = () => `f501c-${randomUUID()}@moneo.test`;
const permitir = (token: string, correo: string) => permitirPorInvitacion(token, correo, p);
const filaDe = async (correo: string) =>
  (
    await dueno.query<{ invitation_id: string | null }>(
      `SELECT invitation_id FROM signup_gate.allowed_email WHERE email = $1`,
      [correo],
    )
  ).rows;

describe("26 · token vigente: el correo entra a la lista con su invitación", () => {
  it("26 · devuelve true y deja la fila con invitation_id", async () => {
    const w = await buildWorld(p);
    const correo = correoNuevo();
    expect(await permitir(w.tokenZ, correo)).toBe(true);
    expect(await filaDe(correo)).toEqual([{ invitation_id: w.invitacionZ }]);
  });

  it("26 · el correo se guarda normalizado (sin espacios, NFC, minúsculas)", async () => {
    const w = await buildWorld(p);
    const correo = correoNuevo();
    expect(await permitir(w.tokenZ, `  ${correo.toUpperCase()} `)).toBe(true);
    expect(await filaDe(correo)).toHaveLength(1);
    // «É» descompuesta (E + acento combinable) y en mayúscula → se guarda «é» compuesta.
    const local = `f501c-jose${"E\u0301"}-${randomUUID()}`;
    const esperado = `${local.normalize("NFC").toLowerCase()}@moneo.test`;
    expect(await permitir(w.tokenZ, ` ${local}@MONEO.test`)).toBe(true);
    expect(await filaDe(esperado)).toHaveLength(1);
  });

  it("26 · una membresía TERMINADA no ocupa cupo (igual que E-17)", async () => {
    const w = await buildWorld(p);
    const ida = await nuevaPersona(p, "Ida");
    // Estado que v1 no produce (salir es v1.1): se inserta a mano como moneo_app.
    await p.membership.create({
      data: {
        spaceId: w.Z,
        profileId: ida.id,
        role: "collaborator",
        createdAt: new Date(Date.now() - 2 * H),
        endedAt: new Date(Date.now() - H),
      },
    });
    expect(await permitir(w.tokenZ, correoNuevo())).toBe(true);
  });
});

describe("27 · token no vigente: false y la lista no cambia", () => {
  async function sinCambio(token: string) {
    const correo = correoNuevo();
    expect(await permitir(token, correo)).toBe(false);
    expect(await filaDe(correo)).toEqual([]);
  }

  it("27 · inventado", async () => {
    await sinCambio(randomUUID() + randomUUID());
  });

  it("27 · vencido según la base (expires_at un segundo antes de now())", async () => {
    const w = await buildWorld(p);
    await dueno.query(
      `UPDATE invitation SET created_at = now() - interval '73 hours', expires_at = now() - interval '1 second' WHERE id = $1`,
      [w.invitacionZ],
    );
    await sinCambio(w.tokenZ);
  });

  it("27 · borde: expires_at en el mismo instante (truncado al ms, como lo guarda la columna) ya no vale", async () => {
    const w = await buildWorld(p);
    await enTransaccion(dueno, async (c) => {
      // La columna es TIMESTAMPTZ(3): guardar now() lo REDONDEA al ms y puede quedar
      // hasta 0,5 ms en el futuro. Se trunca para que nunca supere a now(). created_at se
      // mueve atrás aparte: en una base rápida coincidiría con expires_at y violaría el CHECK.
      await c.query(
        `UPDATE invitation
            SET created_at = now() - interval '1 hour',
                expires_at = date_trunc('milliseconds', now())
          WHERE id = $1`,
        [w.invitacionZ],
      );
      const r = await c.query<{ ok: boolean }>(`SELECT signup_invite.allow_email($1, $2) AS ok`, [
        w.tokenZ,
        correoNuevo(),
      ]);
      expect(r.rows[0]!.ok).toBe(false);
    });
  });

  it("27 · vigente según la base por 30 s más → sí entra (el reloj es el de la base)", async () => {
    const w = await buildWorld(p);
    await dueno.query(
      `UPDATE invitation SET created_at = now() - interval '72 hours', expires_at = now() + interval '30 seconds' WHERE id = $1`,
      [w.invitacionZ],
    );
    expect(await permitir(w.tokenZ, correoNuevo())).toBe(true);
  });

  it("27 · revocado", async () => {
    const w = await buildWorld(p);
    const ahora = new Date();
    const r = await invitacionA(p, w.Y, w.carla, {
      creadaEn: new Date(ahora.getTime() - H),
      venceEn: new Date(ahora.getTime() + 70 * H),
      revocadaEn: ahora,
    });
    await sinCambio(r.token);
  });

  it("27 · ya usado", async () => {
    const w = await buildWorld(p);
    const ahora = new Date();
    const r = await invitacionA(p, w.Y, w.carla, {
      creadaEn: new Date(ahora.getTime() - H),
      venceEn: new Date(ahora.getTime() + 70 * H),
      aceptadaPor: w.dani,
    });
    await sinCambio(r.token);
  });

  it("27 · espacio borrado", async () => {
    const w = await buildWorld(p);
    await dueno.query(`UPDATE space SET deleted_at = now() WHERE id = $1`, [w.Z]);
    await sinCambio(w.tokenZ);
  });

  it("27 · espacio lleno (E-17 respondería space_full)", async () => {
    const w: Mundo = await buildWorld(p);
    await sinCambio(w.tokenX);
  });

  it("27 · el HASH del token no sirve: la función solo acepta el token en claro (F5-01c-D1)", async () => {
    const w = await buildWorld(p);
    await sinCambio(Buffer.from(hashToken(w.tokenZ)).toString("base64url"));
    await sinCambio(Buffer.from(hashToken(w.tokenZ)).toString("hex"));
  });

  it("27 · token vacío, de más de 200 caracteres o correo mal formado → false sin error", async () => {
    const w = await buildWorld(p);
    expect(await permitir("", correoNuevo())).toBe(false);
    expect(await permitir("t".repeat(201), correoNuevo())).toBe(false);
    expect(await permitir(w.tokenZ, "sin-arroba")).toBe(false);
    expect(await permitir(w.tokenZ, "a b@moneo.test")).toBe(false);
    expect(await permitir(w.tokenZ, "")).toBe(false);
  });
});

describe("F5-01c-D2 · tope de 3 correos por invitación", () => {
  it("el 4.º correo distinto no entra; repetir uno de los 3 no gasta cupo", async () => {
    const w = await buildWorld(p);
    const [a, b, c, d] = [correoNuevo(), correoNuevo(), correoNuevo(), correoNuevo()];
    expect(await permitir(w.tokenZ, a)).toBe(true);
    expect(await permitir(w.tokenZ, b)).toBe(true);
    expect(await permitir(w.tokenZ, a)).toBe(true); // repetido: no cuenta dos veces
    expect(await permitir(w.tokenZ, c)).toBe(true);
    expect(await permitir(w.tokenZ, d)).toBe(false);
    expect(await filaDe(d)).toEqual([]);
  });

  it("un correo que ya estaba permitido (cargado a mano) devuelve true, no gasta cupo y no cambia de origen", async () => {
    const w = await buildWorld(p);
    const previo = correoNuevo();
    await dueno.query(`INSERT INTO signup_gate.allowed_email (email) VALUES ($1)`, [previo]);
    expect(await permitir(w.tokenZ, previo)).toBe(true);
    expect(await filaDe(previo)).toEqual([{ invitation_id: null }]);
    const tres = [correoNuevo(), correoNuevo(), correoNuevo()];
    for (const c of tres) expect(await permitir(w.tokenZ, c)).toBe(true);
    expect(await permitir(w.tokenZ, correoNuevo())).toBe(false);
    // Con el cupo lleno, un correo que YA está en la lista sigue respondiendo true.
    expect(await permitir(w.tokenZ, previo)).toBe(true);
    expect(await permitir(w.tokenZ, tres[0]!)).toBe(true);
  });

  it("el tope es por invitación: una invitación nueva del mismo espacio tiene su propio cupo", async () => {
    const w = await buildWorld(p);
    for (let i = 0; i < 3; i++) await permitir(w.tokenZ, correoNuevo());
    await dueno.query(`UPDATE invitation SET revoked_at = now() WHERE id = $1`, [w.invitacionZ]);
    const ahora = new Date();
    const nueva = await invitacionA(p, w.Z, w.eva, {
      creadaEn: new Date(ahora.getTime() - 60_000),
      venceEn: new Date(ahora.getTime() + 70 * H),
    });
    expect(await permitir(nueva.token, correoNuevo())).toBe(true);
  });

  it("carrera por el último cupo: la función bloquea la invitación y solo un correo entra", async () => {
    const w = await buildWorld(p);
    await permitir(w.tokenZ, correoNuevo());
    await permitir(w.tokenZ, correoNuevo());
    const [x, y] = [correoNuevo(), correoNuevo()];

    // El dueño toma la fila de la invitación; las dos llamadas tienen que esperarla.
    const candado = await dueno.connect();
    const clientes = [await app.connect(), await app.connect()];
    let llamadas: Promise<boolean>[] = [];
    try {
      const pids = await Promise.all(
        clientes.map(
          async (c) =>
            (await c.query<{ pid: number }>(`SELECT pg_backend_pid() AS pid`)).rows[0]!.pid,
        ),
      );
      await candado.query("BEGIN");
      await candado.query(`SELECT 1 FROM invitation WHERE id = $1 FOR UPDATE`, [w.invitacionZ]);
      llamadas = [x, y].map((correo, k) =>
        clientes[k]!.query<{ ok: boolean }>(`SELECT signup_invite.allow_email($1, $2) AS ok`, [
          w.tokenZ,
          correo,
        ]).then((r) => r.rows[0]!.ok),
      );
      // Sin FOR UPDATE en la función, ninguna esperaría: las dos verían 2 usados y entrarían.
      const fin = Date.now() + 4_000; // < lock_timeout del rol (5 s)
      let esperando = 0;
      while (Date.now() < fin) {
        const r = await dueno.query<{ n: string }>(
          `SELECT count(*) AS n FROM pg_stat_activity
            WHERE pid = ANY($1::int[]) AND wait_event_type = 'Lock'`,
          [pids],
        );
        esperando = Number(r.rows[0]!.n);
        if (esperando === 2) break;
        await new Promise((res) => setTimeout(res, 50));
      }
      expect(esperando).toBe(2);
      await candado.query("COMMIT");
      const resultados = await Promise.all(llamadas);
      expect(resultados.filter(Boolean)).toHaveLength(1);
    } finally {
      await candado.query("ROLLBACK").catch(() => undefined);
      candado.release();
      await Promise.allSettled(llamadas);
      for (const c of clientes) c.release();
    }
    expect((await filaDe(x)).length + (await filaDe(y)).length).toBe(1);
  });
});

describe("H8 / F5-01c-D4 · release_emails: una invitación cerrada deja de sostener sus correos", () => {
  const llenar = async (token: string, n: number) => {
    const correos = Array.from({ length: n }, correoNuevo);
    for (const c of correos) expect(await permitir(token, c)).toBe(true);
    return correos;
  };

  it("revocada: se borran SUS correos y no los de otra invitación ni los cargados a mano", async () => {
    const w = await buildWorld(p);
    const propios = await llenar(w.tokenZ, 2);
    // Otra invitación (de Y) con su correo, y uno cargado a mano.
    const ahora = new Date();
    const deY = await invitacionA(p, w.Y, w.carla, {
      creadaEn: new Date(ahora.getTime() - 60_000),
      venceEn: new Date(ahora.getTime() + 70 * H),
    });
    const [deLaOtra] = await llenar(deY.token, 1);
    const aMano = correoNuevo();
    await dueno.query(`INSERT INTO signup_gate.allowed_email (email) VALUES ($1)`, [aMano]);

    // La otra también está CERRADA (sin liberar): solo el id pedido debe borrarse (H1).
    await dueno.query(`UPDATE invitation SET revoked_at = now() WHERE id = ANY($1::uuid[])`, [
      [w.invitacionZ, deY.id],
    ]);
    expect(await liberarCorreos(p, [w.invitacionZ])).toBe(2);
    for (const c of propios) expect(await filaDe(c)).toEqual([]);
    expect(await filaDe(deLaOtra!)).toHaveLength(1); // cerrada, pero no se pidió su id
    expect(await filaDe(aMano)).toEqual([{ invitation_id: null }]);
  });

  it("varios ids a la vez: libera los correos de todos (H5)", async () => {
    const w = await buildWorld(p);
    const ahora = new Date();
    const deY = await invitacionA(p, w.Y, w.carla, {
      creadaEn: new Date(ahora.getTime() - 60_000),
      venceEn: new Date(ahora.getTime() + 70 * H),
    });
    const a = await llenar(w.tokenZ, 2);
    const b = await llenar(deY.token, 2);
    await dueno.query(`UPDATE invitation SET revoked_at = now() WHERE id = ANY($1::uuid[])`, [
      [w.invitacionZ, deY.id],
    ]);
    expect(await liberarCorreos(p, [w.invitacionZ, deY.id])).toBe(4);
    for (const c of [...a, ...b]) expect(await filaDe(c)).toEqual([]);
  });

  it("aceptada: también se borran", async () => {
    const w = await buildWorld(p);
    const [c] = await llenar(w.tokenZ, 1);
    await dueno.query(
      `UPDATE invitation SET accepted_at = now(), accepted_by_id = $2 WHERE id = $1`,
      [w.invitacionZ, w.dani.id],
    );
    expect(await liberarCorreos(p, [w.invitacionZ])).toBe(1);
    expect(await filaDe(c!)).toEqual([]);
  });

  it("abierta: no borra nada aunque alguien la nombre (no sirve para vaciar la lista)", async () => {
    const w = await buildWorld(p);
    const [c] = await llenar(w.tokenZ, 1);
    expect(await liberarCorreos(p, [w.invitacionZ])).toBe(0);
    expect(await filaDe(c!)).toHaveLength(1);
  });

  it("un id inexistente o una lista vacía no hacen nada", async () => {
    expect(await liberarCorreos(p, [randomUUID()])).toBe(0);
    expect(await liberarCorreos(p, [])).toBe(0);
  });

  it("tras cerrarse, allow_email ya no agrega (el correo borrado no resucita)", async () => {
    const w = await buildWorld(p);
    const [viejo] = await llenar(w.tokenZ, 1);
    await dueno.query(`UPDATE invitation SET revoked_at = now() WHERE id = $1`, [w.invitacionZ]);
    expect(await liberarCorreos(p, [w.invitacionZ])).toBe(1);
    expect(await filaDe(viejo!)).toEqual([]);
    const c = correoNuevo();
    expect(await permitir(w.tokenZ, c)).toBe(false);
    expect(await filaDe(c)).toEqual([]);
  });
});

describe("permisos de la función (F5-01-D3)", () => {
  it("SECURITY DEFINER, search_path vacío; PUBLIC no la ejecuta y moneo_app sí", async () => {
    const r = await dueno.query<{
      prosecdef: boolean;
      proconfig: string[];
      publico: boolean;
      app: boolean;
    }>(
      `SELECT p.prosecdef, p.proconfig,
              has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
              has_function_privilege('moneo_app', p.oid, 'EXECUTE') AS app
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'signup_invite' AND p.proname = 'allow_email'`,
    );
    expect(r.rows).toEqual([
      { prosecdef: true, proconfig: ['search_path=""'], publico: false, app: true },
    ]);
  });

  it("release_emails: SECURITY DEFINER, search_path vacío; solo moneo_app la ejecuta", async () => {
    const r = await dueno.query<{
      prosecdef: boolean;
      proconfig: string[];
      publico: boolean;
      app: boolean;
    }>(
      `SELECT p.prosecdef, p.proconfig,
              has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
              has_function_privilege('moneo_app', p.oid, 'EXECUTE') AS app
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'signup_invite' AND p.proname = 'release_emails'`,
    );
    expect(r.rows).toEqual([
      { prosecdef: true, proconfig: ['search_path=""'], publico: false, app: true },
    ]);
  });

  it("moneo_app puede llamar la función pero sigue sin llegar a signup_gate", async () => {
    await enTransaccion(app, async (c) => {
      expect((await errorDe(c, `SELECT * FROM signup_gate.allowed_email`)).code).toBe(
        PG.sinPermiso,
      );
      expect((await errorDe(c, `SELECT signup_gate.before_user_created('{}'::jsonb)`)).code).toBe(
        PG.sinPermiso,
      );
      const r = await c.query<{ ok: boolean }>(
        `SELECT signup_invite.allow_email('inventado', 'x@moneo.test') AS ok`,
      );
      expect(r.rows[0]!.ok).toBe(false);
    });
  });

  it("donde existen (Supabase local), ni Auth ni anon/authenticated/service_role la ejecutan", async () => {
    const roles = await dueno.query<{ rolname: string }>(
      `SELECT rolname FROM pg_roles
        WHERE rolname IN ('supabase_auth_admin', 'anon', 'authenticated', 'service_role')`,
    );
    if (roles.rowCount === 0) {
      expect(
        process.env.EXPECT_SUPABASE_ROLES,
        "EXPECT_SUPABASE_ROLES=1 pero faltan los roles de Supabase",
      ).not.toBe("1");
      return;
    }
    for (const { rolname } of roles.rows) {
      const x = await dueno.query<{ ejecuta: boolean; usa: boolean }>(
        `SELECT has_function_privilege($1, 'signup_invite.allow_email(text, text)', 'EXECUTE')
                OR has_function_privilege($1, 'signup_invite.release_emails(uuid[])', 'EXECUTE') AS ejecuta,
                has_schema_privilege($1, 'signup_invite', 'USAGE') AS usa`,
        [rolname],
      );
      expect(x.rows[0], rolname).toEqual({ ejecuta: false, usa: false });
    }
  });
});

describe("26/27 · E-02 de punta a punta con la función real y un Auth falso que aplica el hook", () => {
  // El Auth falso hace lo que hace S-7: acepta el signUp solo si el correo está en la lista.
  const authConHook = () => {
    const creados: string[] = [];
    const g = gotrueFalso(async (l) => {
      const { email } = l.cuerpo as { email: string };
      if ((await filaDe(email)).length === 0) return errorGotrue(403, "signup_not_allowed");
      creados.push(email);
      return Response.json({ id: randomUUID(), aud: "authenticated", role: "", email });
    });
    return { g, creados };
  };
  const registro = async (correo: string, invitationToken: string) => {
    const a = authConHook();
    const peticion = new Request("http://localhost:3000/api/v1/auth/register", {
      method: "POST",
      headers: { origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ email: correo, invitationToken }),
    });
    const r = await registrar(
      { peticion, requestId: randomUUID(), leerJson: () => peticion.json() },
      {
        cfg: () => CONFIG_AUTH,
        fetch: a.g.fetch,
        log: crearLogger(() => {}),
        // F5-07d2: el límite por IP de E-02 no es lo que se prueba aquí.
        ip: () => "203.0.113.9",
        exigirIntento: () => Promise.resolve(),
        permitirPorInvitacion: (t, c) => permitirPorInvitacion(t, c, p),
      },
    );
    return { status: r.status, cuerpo: await r.text(), creados: a.creados };
  };

  it("26 · token vigente: 202, el correo queda permitido y el registro pasa el hook", async () => {
    const w = await buildWorld(p);
    const correo = correoNuevo();
    const r = await registro(correo, w.tokenZ);
    expect(r.status).toBe(202);
    expect(r.creados).toEqual([correo]);
    expect(await filaDe(correo)).toEqual([{ invitation_id: w.invitacionZ }]);
  });

  it("27 · token inventado o revocado: el mismo 202 y cuerpo que el 26, y la lista no cambia", async () => {
    const w = await buildWorld(p);
    const valido = await registro(correoNuevo(), w.tokenZ);
    await dueno.query(`UPDATE invitation SET revoked_at = now() WHERE id = $1`, [w.invitacionZ]);
    for (const token of [w.tokenZ, randomUUID()]) {
      const correo = correoNuevo();
      const r = await registro(correo, token);
      expect({ status: r.status, cuerpo: r.cuerpo }).toEqual({
        status: valido.status,
        cuerpo: valido.cuerpo,
      });
      expect(r.creados).toEqual([]);
      expect(await filaDe(correo)).toEqual([]);
    }
  });
});
