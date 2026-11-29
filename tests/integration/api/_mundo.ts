/**
 * `buildWorld()` (F5-01, `13-estrategia-de-testing.md` §2.2): el mundo de las pruebas de API, con
 * los 5 sujetos (T-3). Se inserta COMO `moneo_app` y QUEDA escrito: las rutas usan su propio pool y
 * no ven una transacción de la prueba. Cada llamada crea personas y espacios nuevos (UUID al azar),
 * así que las pruebas no se pisan y solo miran sus propias filas (regla 2 de F4-05c).
 *
 *   X (lleno):     Ana (Pr) y Beto (Co); una invitación abierta insertada por SQL (con 2 miembros
 *                  la API no deja crearla, pero E-13, E-15 y el caso Co del token la necesitan).
 *   Y:             Carla (Pr), para «mismo id, otro espacio» (Ot).
 *   Z (con cupo):  Eva (Pr) y su invitación abierta, para E-16/E-17 con SE y Ot.
 *   Dani:          con sesión y sin espacio (SE).
 *
 * Cuentas, categorías, asignaciones y movimientos de X llegan con su rebanada (F5-02 a F5-05).
 * Un estado que la API de v1 no produce (membresía terminada) se inserta con este mismo cliente: el
 * INSERT de `moneo_app` lo permite; la fábrica lo marca en un comentario donde lo use.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { crearPrisma } from "@/server/shared/db/client";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import type { Sesion } from "@/server/shared/auth/sesion";
import { crearLogger } from "@/server/shared/log";

export const URL_APP = (() => {
  const url = process.env.TEST_APP_DATABASE_URL;
  if (!url)
    throw new Error("TEST_APP_DATABASE_URL no está definida (README, «Pruebas de la base»).");
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(url).hostname)) {
    throw new Error("Estas pruebas solo corren contra un Postgres local.");
  }
  return url;
})();

export function clientePrueba(): PrismaClient {
  return crearPrisma(
    { url: URL_APP, local: true, ca: undefined },
    crearLogger(() => {}),
  );
}

export type Persona = { id: string; sesion: Sesion };

export type Mundo = {
  ana: Persona;
  beto: Persona;
  carla: Persona;
  eva: Persona;
  dani: Persona;
  X: string;
  Y: string;
  Z: string;
  /** Token en claro de la invitación abierta de cada espacio (en la base solo está su hash). */
  tokenX: string;
  tokenZ: string;
  invitacionX: string;
  invitacionZ: string;
};

/** SHA-256 del token (S-6): lo mismo que guardará E-14. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest();

export async function buildWorld(p: PrismaClient): Promise<Mundo> {
  const persona = async (nombre: string): Promise<Persona> => {
    const id = randomUUID();
    await p.profile.create({ data: { id, displayName: nombre } });
    return { id, sesion: { profileId: id, amr: [], correo: `${id}@moneo.test` } };
  };
  const [ana, beto, carla, eva, dani] = [
    await persona("Ana"),
    await persona("Beto"),
    await persona("Carla"),
    await persona("Eva"),
    await persona("Dani"),
  ];

  const hace = (min: number) => new Date(Date.now() - min * 60_000);
  const espacio = async (nombre: string, duena: Persona) => {
    const { id } = await p.space.create({
      data: { kind: "shared", name: nombre, createdById: duena.id },
      select: { id: true },
    });
    await p.membership.create({
      data: { spaceId: id, profileId: duena.id, role: "owner", createdAt: hace(60) },
    });
    return id;
  };
  const X = await espacio("Casa X", ana);
  const Y = await espacio("Casa Y", carla);
  const Z = await espacio("Casa Z", eva);
  await p.membership.create({
    data: { spaceId: X, profileId: beto.id, role: "collaborator", createdAt: hace(30) },
  });

  const invitacion = async (spaceId: string, por: Persona) => {
    const token = randomBytes(32).toString("base64url");
    const { id } = await p.invitation.create({
      data: {
        spaceId,
        tokenHash: hashToken(token),
        createdById: por.id,
        expiresAt: new Date(Date.now() + 72 * 3_600_000),
      },
      select: { id: true },
    });
    return { id, token };
  };
  const ix = await invitacion(X, ana);
  const iz = await invitacion(Z, eva);

  return {
    ana,
    beto,
    carla,
    eva,
    dani,
    X,
    Y,
    Z,
    tokenX: ix.token,
    tokenZ: iz.token,
    invitacionX: ix.id,
    invitacionZ: iz.id,
  };
}

/** Persona nueva con sesión y sin espacio (p. ej. la «otra persona» de la carrera del caso 21). */
export async function nuevaPersona(p: PrismaClient, nombre: string): Promise<Persona> {
  const id = randomUUID();
  await p.profile.create({ data: { id, displayName: nombre } });
  return { id, sesion: { profileId: id, amr: [], correo: `${id}@moneo.test` } };
}

/**
 * Invitación insertada por SQL con fechas a la medida (F5-01b): vencida, en el borde de 72 h, usada
 * o revocada. `moneo_app` puede insertarla con esas columnas (INSERT de toda la fila); una
 * invitación ABIERTA choca con `invitation_one_open_per_space` si el espacio ya tiene otra.
 */
export async function invitacionA(
  p: PrismaClient,
  spaceId: string,
  por: Persona,
  f: { creadaEn: Date; venceEn: Date; revocadaEn?: Date; aceptadaPor?: Persona },
): Promise<{ id: string; token: string }> {
  const token = randomBytes(32).toString("base64url");
  const { id } = await p.invitation.create({
    data: {
      spaceId,
      tokenHash: hashToken(token),
      createdById: por.id,
      createdAt: f.creadaEn,
      expiresAt: f.venceEn,
      revokedAt: f.revocadaEn ?? null,
      acceptedAt: f.aceptadaPor ? f.creadaEn : null,
      acceptedById: f.aceptadaPor?.id ?? null,
    },
    select: { id: true },
  });
  return { id, token };
}
