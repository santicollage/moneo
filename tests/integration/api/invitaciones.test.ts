/**
 * F5-01b · E-13 a E-17 por su route.ts de verdad (manejar + withPolicy + servicio + repositorio)
 * contra Postgres real como `moneo_app`. Casos 6–23 y 25 aprobados por el autor el 2026-11-28
 * (F5-01-D1); viven en `claude/f5-01-casos.md` del Proyecto. El número de cada caso va en el título.
 * La sesión es un doble (`fijarVerificador`) y el reloj de la app se fija con `fijarReloj` donde el
 * caso depende de la hora (EN-27); el bloqueo, los índices y el límite de intentos son reales.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { invitacionVigentePorToken } from "@/server/shared/db/invitaciones";
import { withInvitationLock, withSpaceLock, withSpaceRead } from "@/server/shared/db/locks";
import { CUERPO_404 } from "@/server/shared/http/problem";
import { fijarReloj } from "@/server/shared/reloj";
import {
  buildWorld,
  clientePrueba,
  invitacionA,
  nuevaPersona,
  URL_APP,
  type Mundo,
} from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");
const H = 3_600_000;
const MIN = 60_000;

type Ruta = (
  peticion: Request,
  args?: { params?: Promise<Record<string, string>> },
) => Promise<Response>;
let E12: Ruta, E13: Ruta, E14: Ruta, E15: Ruta, E16: Ruta, E17: Ruta;
let p: PrismaClient;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", URL_APP);
  vi.stubEnv("APP_ORIGIN", ORIGEN);
  vi.stubEnv("RATE_LIMIT_HASH_KEY", LLAVE);
  vi.stubEnv("SUPABASE_URL", "http://supa.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", CLAVE_PUBLICA);
  E12 = (await import("@/app/api/v1/spaces/[spaceId]/route")).GET;
  E13 = (await import("@/app/api/v1/spaces/[spaceId]/invitation/route")).GET;
  E14 = (await import("@/app/api/v1/spaces/[spaceId]/invitations/route")).POST;
  E15 = (await import("@/app/api/v1/spaces/[spaceId]/invitations/[invitationId]/revoke/route"))
    .POST;
  E16 = (await import("@/app/api/v1/invitations/preview/route")).POST;
  E17 = (await import("@/app/api/v1/invitations/accept/route")).POST;
  p = clientePrueba();
}, 60_000);
afterEach(() => fijarReloj(undefined));
afterAll(async () => {
  fijarVerificador(undefined);
  vi.unstubAllEnvs();
  await p.$disconnect();
});

function como(sesion: Sesion | null) {
  fijarVerificador(() => Promise.resolve(sesion));
}
const post = (url: string, cuerpo: unknown) =>
  new Request(`${ORIGEN}${url}`, {
    method: "POST",
    headers: { origin: ORIGEN, "content-type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
const conParams = (params: Record<string, string>) => ({ params: Promise.resolve(params) });

async function leerInvitacion(s: Sesion | null, spaceId: string) {
  como(s);
  return E13(new Request(`${ORIGEN}/api/v1/spaces/${spaceId}/invitation`), conParams({ spaceId }));
}
async function invitar(s: Sesion | null, spaceId: string) {
  como(s);
  return E14(post(`/api/v1/spaces/${spaceId}/invitations`, {}), conParams({ spaceId }));
}
async function invitarCon(s: Sesion | null, spaceId: string, cuerpo: unknown) {
  como(s);
  return E14(post(`/api/v1/spaces/${spaceId}/invitations`, cuerpo), conParams({ spaceId }));
}
async function revocar(s: Sesion | null, spaceId: string, invitationId: string) {
  como(s);
  return E15(
    post(`/api/v1/spaces/${spaceId}/invitations/${invitationId}/revoke`, {}),
    conParams({ spaceId, invitationId }),
  );
}
async function ver(s: Sesion | null, token: string) {
  como(s);
  return E16(post("/api/v1/invitations/preview", { token }));
}
async function aceptar(s: Sesion | null, token: string) {
  como(s);
  return E17(post("/api/v1/invitations/accept", { token }));
}
async function leerEspacio(s: Sesion | null, spaceId: string) {
  como(s);
  return E12(new Request(`${ORIGEN}/api/v1/spaces/${spaceId}`), conParams({ spaceId }));
}

const codigo = async (r: Response) => ((await r.json()) as { code: string }).code;
const abiertas = (spaceId: string) =>
  p.invitation.findMany({ where: { spaceId, acceptedAt: null, revokedAt: null } });
const miembrosActivos = (spaceId: string) =>
  p.membership.count({ where: { spaceId, endedAt: null } });
const membresiasDe = (profileId: string) =>
  p.membership.findMany({ where: { profileId, endedAt: null }, select: { spaceId: true } });
/** Cierra la invitación abierta que trae el mundo en un espacio, para insertar otra a la medida. */
const cerrarLaDelMundo = (invitationId: string) =>
  p.invitation.update({ where: { id: invitationId }, data: { revokedAt: new Date() } });
const tokenInventado = () => randomBytes(32).toString("base64url");

let m: Mundo;

describe("F5-01b E-13 a E-15: invitar", () => {
  it("UC-04 A1 (caso 6): X con 2 miembros, Ana invita → 409 space_full; X sigue con la misma invitación y ninguna nueva", async () => {
    m = await buildWorld(p);
    const res = await invitar(m.ana.sesion, m.X);
    expect(res.status).toBe(409);
    expect(await codigo(res)).toBe("space_full");
    expect((await abiertas(m.X)).map((i) => i.id)).toEqual([m.invitacionX]);
    expect(await p.invitation.count({ where: { spaceId: m.X } })).toBe(1);
  });

  it("UC-04 A4 (caso 7): Beto (Co de X) invita → 403 forbidden y no se crea token", async () => {
    m = await buildWorld(p);
    const res = await invitar(m.beto.sesion, m.X);
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe("forbidden");
    expect(await p.invitation.count({ where: { spaceId: m.X } })).toBe(1);
  });

  it("UC-04 A2 (caso 8): Eva pide otra → 201 con token nuevo; la anterior queda revocada y su token da 404 en la vista previa", async () => {
    m = await buildWorld(p);
    const t = new Date("2026-11-20T10:00:00.000Z");
    fijarReloj(() => t);
    const res = await invitar(m.eva.sesion, m.Z);
    expect(res.status).toBe(201);
    const nueva = (await res.json()) as { id: string; token: string; expiresAt: string };
    expect(nueva.expiresAt).toBe(new Date(t.getTime() + 72 * H).toISOString());
    expect(nueva.token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes en base64url

    const vieja = await p.invitation.findUniqueOrThrow({ where: { id: m.invitacionZ } });
    expect(vieja.revokedAt).toEqual(t);
    expect((await abiertas(m.Z)).map((i) => i.id)).toEqual([nueva.id]);

    // Con el mismo reloj: la nueva vence a t + 72 h, así que vale; la vieja ya no.
    expect((await ver(m.dani.sesion, m.tokenZ)).status).toBe(404);
    expect((await ver(m.dani.sesion, nueva.token)).status).toBe(200);

    const auditoria = await p.auditEvent.findMany({
      where: { spaceId: m.Z, entity: "invitation" },
      select: { entityId: true, action: true, actorId: true },
    });
    expect(auditoria).toEqual(
      expect.arrayContaining([
        { entityId: m.invitacionZ, action: "update", actorId: m.eva.id },
        { entityId: nueva.id, action: "create", actorId: m.eva.id },
      ]),
    );
    expect(auditoria).toHaveLength(2);
  });

  it("UC-04 A2 vencida (caso 9): con una invitación de hace 73 h sin revocar, Eva pide otra → 201; la vencida queda revocada; 1 abierta", async () => {
    m = await buildWorld(p);
    await cerrarLaDelMundo(m.invitacionZ);
    const ahora = Date.now();
    const vencida = await invitacionA(p, m.Z, m.eva, {
      creadaEn: new Date(ahora - 73 * H),
      venceEn: new Date(ahora - 1 * H),
    });
    const res = await invitar(m.eva.sesion, m.Z);
    // Sin revocar la vencida, el INSERT chocaría con `invitation_one_open_per_space` → 500.
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(
      (await p.invitation.findUniqueOrThrow({ where: { id: vencida.id } })).revokedAt,
    ).not.toBeNull();
    expect((await abiertas(m.Z)).map((i) => i.id)).toEqual([id]);
  });

  it("UC-04 A3 (caso 10): Eva revoca → 204; después la vista previa y la aceptación con ese token dan 404", async () => {
    m = await buildWorld(p);
    const t = new Date(Date.now() + 5 * MIN); // después de crearla, antes de que venza
    fijarReloj(() => t);
    const res = await revocar(m.eva.sesion, m.Z, m.invitacionZ);
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    // La hora sale del reloj de la app (EN-27), no del de la base ni de `new Date()`.
    expect(
      (await p.invitation.findUniqueOrThrow({ where: { id: m.invitacionZ } })).revokedAt,
    ).toEqual(t);
    fijarReloj(undefined);
    for (const r of [await ver(m.dani.sesion, m.tokenZ), await aceptar(m.dani.sesion, m.tokenZ)]) {
      expect(r.status).toBe(404);
      expect(await r.text()).toBe(CUERPO_404);
    }
    expect(await membresiasDe(m.dani.id)).toEqual([]);
  });

  it("E-13 (caso 11): Eva consulta → { id, createdAt, expiresAt } sin el token ni su hash; sin invitación abierta → { invitation: null }", async () => {
    m = await buildWorld(p);
    const res = await leerInvitacion(m.eva.sesion, m.Z);
    expect(res.status).toBe(200);
    const texto = await res.text();
    const fila = await p.invitation.findUniqueOrThrow({ where: { id: m.invitacionZ } });
    expect(JSON.parse(texto)).toEqual({
      invitation: {
        id: m.invitacionZ,
        createdAt: fila.createdAt.toISOString(),
        expiresAt: fila.expiresAt.toISOString(),
      },
    });
    const hash = Buffer.from(fila.tokenHash);
    for (const prohibido of [
      m.tokenZ,
      hash.toString("hex"),
      hash.toString("base64"),
      hash.toString("base64url"),
    ]) {
      expect(texto).not.toContain(prohibido);
    }

    await revocar(m.eva.sesion, m.Z, m.invitacionZ);
    expect(await (await leerInvitacion(m.eva.sesion, m.Z)).json()).toEqual({ invitation: null });
  });

  it("E-13: con el reloj de la app pasado el vencimiento → { invitation: null }, aunque por el reloj real siga vigente", async () => {
    m = await buildWorld(p);
    const fila = await p.invitation.findUniqueOrThrow({ where: { id: m.invitacionZ } });
    fijarReloj(() => fila.expiresAt);
    expect(await (await leerInvitacion(m.eva.sesion, m.Z)).json()).toEqual({ invitation: null });
  });

  it("E-14 y E-15 sin cuerpo valen como `{}`; con `null` o un campo desconocido → 400", async () => {
    m = await buildWorld(p);
    const sinCuerpo = (url: string) =>
      new Request(`${ORIGEN}${url}`, { method: "POST", headers: { origin: ORIGEN } });

    como(m.eva.sesion);
    const creada = await E14(
      sinCuerpo(`/api/v1/spaces/${m.Z}/invitations`),
      conParams({ spaceId: m.Z }),
    );
    expect(creada.status).toBe(201);
    const { id } = (await creada.json()) as { id: string };

    for (const cuerpo of [{ motivo: "x" }, null]) {
      expect((await invitarCon(m.eva.sesion, m.Z, cuerpo)).status).toBe(400);
      como(m.eva.sesion);
      const r = await E15(
        post(`/api/v1/spaces/${m.Z}/invitations/${id}/revoke`, cuerpo),
        conParams({ spaceId: m.Z, invitationId: id }),
      );
      expect(r.status).toBe(400);
    }
    expect((await abiertas(m.Z)).map((i) => i.id)).toEqual([id]);

    como(m.eva.sesion);
    const revocada = await E15(
      sinCuerpo(`/api/v1/spaces/${m.Z}/invitations/${id}/revoke`),
      conParams({ spaceId: m.Z, invitationId: id }),
    );
    expect(revocada.status).toBe(204);
    expect((await p.invitation.findUniqueOrThrow({ where: { id } })).revokedAt).not.toBeNull();
  });

  it("E-13: una invitación abierta pero vencida no se muestra como vigente → { invitation: null }", async () => {
    m = await buildWorld(p);
    await cerrarLaDelMundo(m.invitacionZ);
    await invitacionA(p, m.Z, m.eva, {
      creadaEn: new Date(Date.now() - 73 * H),
      venceEn: new Date(Date.now() - H),
    });
    expect(await (await leerInvitacion(m.eva.sesion, m.Z)).json()).toEqual({ invitation: null });
  });

  it("S-6 (caso 12): al crear, la tabla guarda el SHA-256 del token y en ninguna columna (ni en la auditoría) aparece el token en claro", async () => {
    m = await buildWorld(p);
    const { id, token } = (await (await invitar(m.eva.sesion, m.Z)).json()) as {
      id: string;
      token: string;
    };
    const fila = await p.invitation.findUniqueOrThrow({ where: { id } });
    expect(Buffer.from(fila.tokenHash)).toEqual(createHash("sha256").update(token).digest());
    const columnas = Object.values(fila).map((v) =>
      v instanceof Uint8Array ? Buffer.from(v).toString("base64url") : String(v),
    );
    expect(columnas).not.toContain(token);
    expect(JSON.stringify(columnas)).not.toContain(token);
    const eventos = await p.auditEvent.findMany({ where: { entityId: id } });
    expect(eventos).toHaveLength(1);
    expect(JSON.stringify(eventos)).not.toContain(token);
  });

  it("CT-01 capa 2 (caso 25): Ana revoca en X con el id de la invitación de Z → 404 y la de Z sigue abierta", async () => {
    m = await buildWorld(p);
    const res = await revocar(m.ana.sesion, m.X, m.invitacionZ);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(CUERPO_404);
    expect((await abiertas(m.Z)).map((i) => i.id)).toEqual([m.invitacionZ]);
    // Control: con el id de su propia invitación sí revoca (la ruta funciona; lo que frena es el espacio).
    expect((await revocar(m.ana.sesion, m.X, m.invitacionX)).status).toBe(204);
  });

  it("E-15: un id mal formado, inexistente, ya revocado o ya usado → el mismo 404, y la usada no cambia", async () => {
    m = await buildWorld(p);
    await revocar(m.eva.sesion, m.Z, m.invitacionZ);
    const usada = await invitacionA(p, m.Z, m.eva, {
      creadaEn: new Date(Date.now() - H),
      venceEn: new Date(Date.now() + 71 * H),
      aceptadaPor: m.beto,
    });
    for (const id of ["no-es-uuid", randomUUID(), m.invitacionZ, usada.id]) {
      const r = await revocar(m.eva.sesion, m.Z, id);
      expect(r.status).toBe(404);
      expect(await r.text()).toBe(CUERPO_404);
    }
    expect(
      (await p.invitation.findUniqueOrThrow({ where: { id: usada.id } })).revokedAt,
    ).toBeNull();
  });
});

describe("F5-01b E-16 y E-17: ver y aceptar", () => {
  it("UC-05 (caso 13): Dani pide la vista previa del token de Z → 200 con { spaceName, invitedByName, expiresAt } y nada más", async () => {
    m = await buildWorld(p);
    const res = await ver(m.dani.sesion, m.tokenZ);
    expect(res.status).toBe(200);
    const fila = await p.invitation.findUniqueOrThrow({ where: { id: m.invitacionZ } });
    expect(await res.json()).toEqual({
      spaceName: "Casa Z",
      invitedByName: "Eva",
      expiresAt: fila.expiresAt.toISOString(),
    });
    expect(await membresiasDe(m.dani.id)).toEqual([]); // ver no crea nada
  });

  it("UC-05 A1 (caso 14): vencido, usado, revocado o inventado → el mismo 404 en ver y en aceptar, y no se crea membresía", async () => {
    m = await buildWorld(p);
    const ahora = Date.now();
    const vencido = await invitacionA(p, m.Y, m.carla, {
      creadaEn: new Date(ahora - 73 * H),
      venceEn: new Date(ahora - H),
    });
    const usado = await invitacionA(p, m.Y, m.carla, {
      creadaEn: new Date(ahora - H),
      venceEn: new Date(ahora + 71 * H),
      aceptadaPor: m.beto,
    });
    const revocado = await invitacionA(p, m.Y, m.carla, {
      creadaEn: new Date(ahora - H),
      venceEn: new Date(ahora + 71 * H),
      revocadaEn: new Date(ahora - MIN),
    });
    for (const token of [vencido.token, usado.token, revocado.token, tokenInventado()]) {
      for (const r of [await ver(m.dani.sesion, token), await aceptar(m.dani.sesion, token)]) {
        expect(r.status).toBe(404);
        const texto = await r.text();
        expect(texto).toBe(CUERPO_404);
        expect(texto).not.toContain("Casa Y");
      }
    }
    expect(await membresiasDe(m.dani.id)).toEqual([]);
  });

  describe("RNF-SEG-05: el borde de 72 h con el reloj fijo (EN-27)", () => {
    const T = new Date("2026-11-01T12:00:00.000Z");
    async function conInvitacionEnT() {
      m = await buildWorld(p);
      await cerrarLaDelMundo(m.invitacionZ);
      return invitacionA(p, m.Z, m.eva, { creadaEn: T, venceEn: new Date(T.getTime() + 72 * H) });
    }

    it("caso 15: creado hace 71 h 59 min → Dani acepta → 200", async () => {
      const { token } = await conInvitacionEnT();
      fijarReloj(() => new Date(T.getTime() + 72 * H - MIN));
      expect((await ver(m.dani.sesion, token)).status).toBe(200);
      const res = await aceptar(m.dani.sesion, token);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ spaceId: m.Z });
    });

    it("caso 16: creado hace exactamente 72 h 00 min → 404 en ver y en aceptar (el límite ya no vale)", async () => {
      const { token } = await conInvitacionEnT();
      fijarReloj(() => new Date(T.getTime() + 72 * H));
      expect((await ver(m.dani.sesion, token)).status).toBe(404);
      expect((await aceptar(m.dani.sesion, token)).status).toBe(404);
      expect(await membresiasDe(m.dani.id)).toEqual([]);
      // Control del mismo token un milisegundo antes: la diferencia es solo la hora.
      fijarReloj(() => new Date(T.getTime() + 72 * H - 1));
      expect((await aceptar(m.dani.sesion, token)).status).toBe(200);
    });
  });

  it("UC-05 A2 (caso 17): X lleno, Dani acepta → 409 space_full; el token queda invalidado (después 404) y X sigue con 2", async () => {
    m = await buildWorld(p);
    const res = await aceptar(m.dani.sesion, m.tokenX);
    expect(res.status).toBe(409);
    expect(await codigo(res)).toBe("space_full");
    // La revocación se CONFIRMÓ aunque la respuesta fue un error (no la deshizo un rollback).
    expect(
      (await p.invitation.findUniqueOrThrow({ where: { id: m.invitacionX } })).revokedAt,
    ).not.toBeNull();
    expect((await aceptar(m.dani.sesion, m.tokenX)).status).toBe(404);
    expect(await miembrosActivos(m.X)).toBe(2);
    expect(await membresiasDe(m.dani.id)).toEqual([]);
  });

  it("UC-05 A3 (caso 18): Beto (Co de X) acepta el token de X → 409 already_member; X sigue con 2 y el token no se toca", async () => {
    m = await buildWorld(p);
    const res = await aceptar(m.beto.sesion, m.tokenX);
    expect(res.status).toBe(409);
    expect(await codigo(res)).toBe("already_member");
    expect(await p.membership.count({ where: { spaceId: m.X } })).toBe(2);
    expect((await abiertas(m.X)).map((i) => i.id)).toEqual([m.invitacionX]);
  });

  it("UC-05 A4 (caso 19): Eva acepta el token de su propio espacio Z → 409 already_member", async () => {
    m = await buildWorld(p);
    const res = await aceptar(m.eva.sesion, m.tokenZ);
    expect(res.status).toBe(409);
    expect(await codigo(res)).toBe("already_member");
    expect(await miembrosActivos(m.Z)).toBe(1);
    expect((await abiertas(m.Z)).map((i) => i.id)).toEqual([m.invitacionZ]);
  });

  it("UC-05 A5 (caso 20): Carla (Pr de Y) acepta el token de Z → 409 already_in_space sin consumirlo; ve 200; Dani lo acepta después", async () => {
    m = await buildWorld(p);
    const res = await aceptar(m.carla.sesion, m.tokenZ);
    expect(res.status).toBe(409);
    expect(await codigo(res)).toBe("already_in_space");
    expect((await abiertas(m.Z)).map((i) => i.id)).toEqual([m.invitacionZ]);
    expect(await membresiasDe(m.carla.id)).toEqual([{ spaceId: m.Y }]);
    expect((await ver(m.carla.sesion, m.tokenZ)).status).toBe(200);
    expect((await aceptar(m.dani.sesion, m.tokenZ)).status).toBe(200);
  });

  it("UC-05 A5 antes que A2 (caso 20, orden): Carla acepta el token de X (lleno) → 409 already_in_space y el token de X NO se quema", async () => {
    m = await buildWorld(p);
    const res = await aceptar(m.carla.sesion, m.tokenX);
    expect(res.status).toBe(409);
    expect(await codigo(res)).toBe("already_in_space");
    expect((await abiertas(m.X)).map((i) => i.id)).toEqual([m.invitacionX]);
  });

  it("UC-05 A5 por el índice (M-18): si otra membresía de la persona se confirma entre la comprobación y el INSERT → 409 already_in_space, y el token no se consume", async () => {
    m = await buildWorld(p);
    const { aceptarInvitacion } = await import("@/server/invitations/invitations.service");
    // Otro espacio con cupo donde Dani «entra» por otra vía justo antes del INSERT de la membresía.
    const duena = await nuevaPersona(p, "Wanda");
    const { id: W } = await p.space.create({
      data: { kind: "shared", name: "Casa W", createdById: duena.id },
      select: { id: true },
    });
    await p.membership.create({ data: { spaceId: W, profileId: duena.id, role: "owner" } });
    const actor = { profileId: m.dani.id, spaceId: null, rol: null };
    const err = await aceptarInvitacion(
      actor,
      { token: m.tokenZ },
      {
        ahora: () => new Date(),
        withSpaceLock,
        withSpaceRead,
        buscarPorToken: invitacionVigentePorToken,
        exigirIntento: async () => {},
        // La carrera, sin sleeps: el `create` de la membresía confirma antes otra en W por otra conexión.
        withInvitationLock: (hash, ahora, fn) =>
          withInvitationLock(hash, ahora, (tx, inv) => {
            const crearOriginal = tx.membership.create.bind(tx.membership) as (
              ...a: unknown[]
            ) => Promise<unknown>;
            const membresia = new Proxy(tx.membership, {
              get(obj, k) {
                if (k !== "create") return Reflect.get(obj, k) as unknown;
                return async (...args: unknown[]) => {
                  await p.membership.create({
                    data: { spaceId: W, profileId: m.dani.id, role: "collaborator" },
                  });
                  return crearOriginal(...args);
                };
              },
            });
            const txConCarrera = new Proxy(tx, {
              get: (obj, k) => (k === "membership" ? membresia : (Reflect.get(obj, k) as unknown)),
            });
            return fn(txConCarrera, inv);
          }),
      },
    ).catch((e: unknown) => e);
    expect((err as { codigo?: string }).codigo).toBe("already_in_space");
    expect((await abiertas(m.Z)).map((i) => i.id)).toEqual([m.invitacionZ]);
    expect(await membresiasDe(m.dani.id)).toEqual([{ spaceId: W }]);
  });

  it("UC-05 / EN-5 (caso 21): Dani y Fer aceptan el token de Z a la vez → uno 200 y otro 404; Z queda con 2", async () => {
    m = await buildWorld(p);
    const fer = await nuevaPersona(p, "Fer");
    // R83: se abren las conexiones de la ruta ANTES de tomar el bloqueo (dos lecturas inocuas en paralelo), para que
    // los 2 s del plazo midan solo la espera del bloqueo y no el arranque de las conexiones.
    await Promise.all([leerEspacio(m.eva.sesion, m.Z), leerEspacio(m.eva.sesion, m.Z)]);
    // Se retiene el bloqueo de Z para que las DOS aceptaciones queden esperando en la base a la vez:
    // así la segunda pasa sí o sí por la reevaluación del WHERE tras el commit de la primera.
    let soltar!: () => void;
    const retenido = new Promise<void>((r) => (soltar = r));
    let entro!: () => void;
    const dentro = new Promise<void>((r) => (entro = r));
    const bloqueo = withSpaceLock(
      { profileId: m.eva.id },
      m.Z,
      async () => {
        entro();
        await retenido;
      },
      p,
    );
    await dentro;
    // `como()` cambia el verificador global: cada petición captura su sesión con su propio doble.
    fijarVerificador((req) =>
      Promise.resolve(req.headers.get("x-quien") === "fer" ? fer.sesion : m.dani.sesion),
    );
    const pedir = (quien: string) =>
      E17(
        new Request(`${ORIGEN}/api/v1/invitations/accept`, {
          method: "POST",
          headers: { origin: ORIGEN, "content-type": "application/json", "x-quien": quien },
          body: JSON.stringify({ token: m.tokenZ }),
        }),
      );
    const carrera = Promise.all([pedir("dani"), pedir("fer")]);
    try {
      // Plazo menor que el `lock_timeout` del rol (5 s): si no, la espera daría 503 y no 404.
      await hasta(async () => (await esperandoInvitacion()) >= 2, 2_000);
    } finally {
      soltar();
      await bloqueo;
    }
    const [a, b] = await carrera;
    expect([a.status, b.status].sort()).toEqual([200, 404]);
    expect(await miembrosActivos(m.Z)).toBe(2);
  });

  it("UC-05 (caso 22): tras aceptar, Dani lee Z (E-12) → 200 con Eva owner y Dani collaborator; auditoría de la aceptación", async () => {
    m = await buildWorld(p);
    expect((await aceptar(m.dani.sesion, m.tokenZ)).status).toBe(200);
    const res = await leerEspacio(m.dani.sesion, m.Z);
    expect(res.status).toBe(200);
    const cuerpo = (await res.json()) as { members: { profileId: string; role: string }[] };
    expect(cuerpo.members.map((x) => [x.profileId, x.role])).toEqual([
      [m.eva.id, "owner"],
      [m.dani.id, "collaborator"],
    ]);
    const inv = await p.invitation.findUniqueOrThrow({ where: { id: m.invitacionZ } });
    expect(inv.acceptedById).toBe(m.dani.id);
    const eventos = await p.auditEvent.findMany({
      where: { spaceId: m.Z, actorId: m.dani.id },
      select: { entity: true, action: true },
      orderBy: { entity: "asc" },
    });
    expect(eventos).toEqual([
      { entity: "membership", action: "create" },
      { entity: "invitation", action: "update" },
    ]);
  });

  it("Límite (caso 23): 10 intentos de Dani entre ver y aceptar en 15 min → el 11.º es 429 con Retry-After; pasados 15 min vuelve; es por persona", async () => {
    m = await buildWorld(p);
    // 12:01 dentro de la ventana fija 12:00–12:15 (`limite.ts`): faltan 840 s para que abra la siguiente.
    const t0 = new Date("2026-11-01T12:01:00.000Z");
    fijarReloj(() => t0);
    for (let i = 0; i < 5; i++) {
      expect((await ver(m.dani.sesion, tokenInventado())).status).toBe(404);
      expect((await aceptar(m.dani.sesion, tokenInventado())).status).toBe(404);
    }
    const once = await ver(m.dani.sesion, m.tokenZ); // ni siquiera un token bueno pasa
    expect(once.status).toBe(429);
    expect(await codigo(once)).toBe("too_many_attempts");
    expect(once.headers.get("retry-after")).toBe("840");
    expect((await aceptar(m.dani.sesion, m.tokenZ)).status).toBe(429); // compartido con aceptar
    expect(await membresiasDe(m.dani.id)).toEqual([]);
    // Por persona: Carla, en la misma ventana, no está limitada.
    expect((await ver(m.carla.sesion, m.tokenZ)).status).toBe(200);
    fijarReloj(() => new Date(t0.getTime() + 15 * MIN));
    expect((await ver(m.dani.sesion, m.tokenZ)).status).toBe(200);
  });
});

/** T-3 contra la base para las rutas de esta rebanada. «ok» de la política puede ser un 409 de negocio. */
describe("F5-01b matriz T-3 de E-13 a E-17 (5 sujetos)", () => {
  const sujetos = (w: Mundo) => ({
    An: null,
    SE: w.dani.sesion,
    Pr: w.ana.sesion,
    Co: w.beto.sesion,
    Ot: w.carla.sesion,
  });

  it.each([
    ["An", 401],
    ["SE", 404],
    ["Pr", 200],
    ["Co", 403],
    ["Ot", 404],
  ] as const)("E-13 sobre X: %s → %i", async (sujeto, estado) => {
    m = await buildWorld(p);
    expect((await leerInvitacion(sujetos(m)[sujeto], m.X)).status).toBe(estado);
  });

  // Pr pasa la política; X está lleno, así que la regla de negocio responde 409 space_full.
  it.each([
    ["An", 401],
    ["SE", 404],
    ["Pr", 409],
    ["Co", 403],
    ["Ot", 404],
  ] as const)("E-14 sobre X: %s → %i", async (sujeto, estado) => {
    m = await buildWorld(p);
    expect((await invitar(sujetos(m)[sujeto], m.X)).status).toBe(estado);
  });

  it.each([
    ["An", 401],
    ["SE", 404],
    ["Pr", 204],
    ["Co", 403],
    ["Ot", 404],
  ] as const)("E-15 sobre la invitación de X: %s → %i", async (sujeto, estado) => {
    m = await buildWorld(p);
    expect((await revocar(sujetos(m)[sujeto], m.X, m.invitacionX)).status).toBe(estado);
  });

  // Con el token de X: Pr y Co ya son miembros (409); SE y Ot ven el espacio (200).
  it.each([
    ["An", 401],
    ["SE", 200],
    ["Pr", 409],
    ["Co", 409],
    ["Ot", 200],
  ] as const)("E-16 con el token de X: %s → %i", async (sujeto, estado) => {
    m = await buildWorld(p);
    expect((await ver(sujetos(m)[sujeto], m.tokenX)).status).toBe(estado);
  });

  // Con el token de Z (con cupo): SE entra; Ot ya tiene espacio. Pr y Co con el de X: ya miembros.
  it.each([
    ["An", "Z", 401],
    ["SE", "Z", 200],
    ["Pr", "X", 409],
    ["Co", "X", 409],
    ["Ot", "Z", 409],
  ] as const)("E-17 %s con el token de %s → %i", async (sujeto, espacio, estado) => {
    m = await buildWorld(p);
    const token = espacio === "X" ? m.tokenX : m.tokenZ;
    expect((await aceptar(sujetos(m)[sujeto], token)).status).toBe(estado);
  });
});

/** Espera hasta que `cond` sea verdadera (sin sleeps fijos). */
async function hasta(cond: () => Promise<boolean>, plazoMs = 5_000): Promise<void> {
  const fin = Date.now() + plazoMs;
  while (!(await cond())) {
    if (Date.now() > fin) throw new Error("la condición no se cumplió a tiempo");
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** Sesiones de `moneo_app` esperando un bloqueo en la sentencia de `withInvitationLock`. */
async function esperandoInvitacion(): Promise<number> {
  const filas = await p.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM pg_stat_activity
    WHERE usename = current_user AND wait_event_type = 'Lock' AND query LIKE '%FOR UPDATE OF s, i%'`;
  return Number(filas[0]?.n ?? 0n);
}
