/**
 * F5-01c · H8 / F5-01c-D4 por las rutas de verdad: cerrar una invitación (reemplazarla con E-14,
 * revocarla con E-15, aceptarla con E-17, o quemarla por `space_full`) saca de la lista permitida los
 * correos que entraron con ella; un intento que NO la cierra (A5 de UC-05) los deja.
 * Los correos entran por `permitirPorInvitacion` (la función real); la lista la lee el dueño.
 * Cada prueba crea su mundo y solo mira sus propias filas (regla 2 de F4-05c).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { permitirPorInvitacion } from "@/server/shared/db/lista-permitida";
import { fijarReloj } from "@/server/shared/reloj";
import { conexiones } from "../db/_conexion";
import { buildWorld, clientePrueba, nuevaPersona, URL_APP, type Mundo } from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");

type Ruta = (
  peticion: Request,
  args?: { params?: Promise<Record<string, string>> },
) => Promise<Response>;
let E14: Ruta, E15: Ruta, E17: Ruta;
let p: PrismaClient;
const { dueno } = conexiones();

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", URL_APP);
  vi.stubEnv("APP_ORIGIN", ORIGEN);
  vi.stubEnv("RATE_LIMIT_HASH_KEY", LLAVE);
  vi.stubEnv("SUPABASE_URL", "http://supa.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", CLAVE_PUBLICA);
  E14 = (await import("@/app/api/v1/spaces/[spaceId]/invitations/route")).POST;
  E15 = (await import("@/app/api/v1/spaces/[spaceId]/invitations/[invitationId]/revoke/route"))
    .POST;
  E17 = (await import("@/app/api/v1/invitations/accept/route")).POST;
  p = clientePrueba();
}, 60_000);
afterEach(() => fijarReloj(undefined));
afterAll(async () => {
  fijarVerificador(undefined);
  vi.unstubAllEnvs();
  await dueno.query(`DELETE FROM signup_gate.allowed_email WHERE email LIKE 'f501c-lista-%'`);
  await p.$disconnect();
});

const como = (s: Sesion | null) => fijarVerificador(() => Promise.resolve(s));
const post = (url: string, cuerpo: unknown) =>
  new Request(`${ORIGEN}${url}`, {
    method: "POST",
    headers: { origin: ORIGEN, "content-type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
const conParams = (params: Record<string, string>) => ({ params: Promise.resolve(params) });
const invitar = (s: Sesion, spaceId: string) => {
  como(s);
  return E14(post(`/api/v1/spaces/${spaceId}/invitations`, {}), conParams({ spaceId }));
};
const revocar = (s: Sesion, spaceId: string, invitationId: string) => {
  como(s);
  return E15(
    post(`/api/v1/spaces/${spaceId}/invitations/${invitationId}/revoke`, {}),
    conParams({ spaceId, invitationId }),
  );
};
const aceptar = (s: Sesion, token: string) => {
  como(s);
  return E17(post("/api/v1/invitations/accept", { token }));
};

const correoNuevo = () => `f501c-lista-${randomUUID()}@moneo.test`;
const enLista = async (correo: string) =>
  (await dueno.query(`SELECT 1 FROM signup_gate.allowed_email WHERE email = $1`, [correo]))
    .rowCount === 1;
/** Deja `n` correos permitidos con el token (la función real) y los devuelve. */
async function permitirN(token: string, n: number): Promise<string[]> {
  const correos = Array.from({ length: n }, correoNuevo);
  for (const c of correos) expect(await permitirPorInvitacion(token, c, p)).toBe(true);
  for (const c of correos) expect(await enLista(c), "precondición: el correo entró").toBe(true);
  return correos;
}

let m: Mundo;

describe("H8 · cerrar una invitación libera sus correos", () => {
  it("E-14 reemplaza la invitación abierta: los correos de la vieja salen; el token viejo ya no agrega", async () => {
    m = await buildWorld(p);
    const viejos = await permitirN(m.tokenZ, 2);
    const res = await invitar(m.eva.sesion, m.Z);
    expect(res.status).toBe(201);
    for (const c of viejos) expect(await enLista(c)).toBe(false);
    const tarde = correoNuevo();
    expect(await permitirPorInvitacion(m.tokenZ, tarde, p)).toBe(false);
    // Y el token NUEVO sí agrega, con su propio cupo.
    const { token } = (await res.json()) as { token: string };
    expect(await permitirPorInvitacion(token, tarde, p)).toBe(true);
  });

  it("E-15 revoca: sus correos salen y los de OTRA invitación abierta se quedan", async () => {
    m = await buildWorld(p);
    const propios = await permitirN(m.tokenZ, 2);
    // La invitación de X sigue abierta en el mundo (X llena: se inserta su fila a mano como el dueño).
    const deX = correoNuevo();
    await dueno.query(
      `INSERT INTO signup_gate.allowed_email (email, invitation_id) VALUES ($1, $2)`,
      [deX, m.invitacionX],
    );
    const res = await revocar(m.eva.sesion, m.Z, m.invitacionZ);
    expect(res.status).toBe(204);
    for (const c of propios) expect(await enLista(c)).toBe(false);
    expect(await enLista(deX)).toBe(true);
  });

  it("E-15 que da 404 (invitación de otro espacio) no libera nada", async () => {
    m = await buildWorld(p);
    const propios = await permitirN(m.tokenZ, 1);
    const res = await revocar(m.ana.sesion, m.X, m.invitacionZ); // capa 2: no es de X
    expect(res.status).toBe(404);
    expect(await enLista(propios[0]!)).toBe(true);
  });

  it("E-17 acepta: los correos de esa invitación salen de la lista", async () => {
    m = await buildWorld(p);
    const propios = await permitirN(m.tokenZ, 2);
    const res = await aceptar(m.dani.sesion, m.tokenZ);
    expect(res.status).toBe(200);
    for (const c of propios) expect(await enLista(c)).toBe(false);
  });

  it("E-17 con el espacio ya lleno (space_full): el token se quema y sus correos salen", async () => {
    m = await buildWorld(p);
    const propios = await permitirN(m.tokenZ, 1);
    // Z se llena DESPUÉS de que el correo entró (estado que la API no produce: se inserta a mano).
    const ida = await nuevaPersona(p, "Ida");
    await p.membership.create({
      data: { spaceId: m.Z, profileId: ida.id, role: "collaborator" },
    });
    const res = await aceptar(m.dani.sesion, m.tokenZ);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("space_full");
    expect(await enLista(propios[0]!)).toBe(false);
  });

  it("A5 de UC-05 (ya está en otro espacio): el token sigue vivo y los correos se quedan", async () => {
    m = await buildWorld(p);
    const propios = await permitirN(m.tokenZ, 1);
    const res = await aceptar(m.carla.sesion, m.tokenZ);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("already_in_space");
    expect(await enLista(propios[0]!)).toBe(true);
  });
});
