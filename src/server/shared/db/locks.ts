/**
 * Única puerta a una transacción en `src/server` (M-4, EN-5, ARQ-06, F5-01).
 *
 * Cuatro funciones y ninguna más (F5-01-D7):
 *   - `withSpaceLock`: toda ESCRITURA sobre un espacio que ya existe. Su primera sentencia bloquea la
 *     fila del espacio y a la vez revalida la membresía del actor (M-4). 0 filas → 404, igual que
 *     `withPolicy`: si entre la política y el bloqueo te sacaron del espacio, la escritura no pasa.
 *     Al final de `fn` corre, si `MONEO_INVARIANTE_TX=1`, la comprobación de saldos (F5-02, D2).
 *   - `withNewSpace`: la creación de un espacio (E-11). No hay fila que bloquear; la carrera del
 *     doble toque la resuelve el índice `membership_one_active_per_profile` (M-18).
 *   - `withSpaceRead`: lecturas de varias sentencias que deben ver una sola foto (H4 de F3-02):
 *     REPEATABLE READ y READ ONLY. No bloquea ni revalida: la autorización ya la hizo `withPolicy`.
 *   - `withInvitationLock`: solo E-17 (EN-5 con EN-27). Bloquea a la vez el espacio invitante y la
 *     invitación, y la sentencia ES la validación del token: si dos personas aceptan a la vez, la
 *     segunda espera y Postgres vuelve a evaluar el WHERE sobre la fila ya aceptada → 0 filas → 404.
 * EN-5: estas son las DOS únicas sentencias de bloqueo de la app (M-4 y la de la invitación).
 *
 * Los tiempos (`maxWait`, `timeout`) son los de `tiempos.ts`. No se asume que el `timeout` de
 * Prisma suelte el bloqueo en la base: eso lo garantizan los tiempos del rol (`idle_in_transaction`
 * a 10 s, R44) y se prueba en Vercel real en F5-01c.
 */
import { randomUUID } from "node:crypto";
import { ErrorApi } from "../http/errores";
import { db } from "./client";
import { invarianteActivo, verificarInvariante } from "./invariante";
import type { Prisma, PrismaClient } from "./generated/client";
import { OPCIONES_TRANSACCION } from "./tiempos";

/** Cliente de transacción que reciben los repositorios. Los servicios solo lo pasan de mano. */
export type Tx = Prisma.TransactionClient;

/** Lo mínimo del cliente que se usa; las pruebas pasan uno propio. */
export type ClienteTransacciones = Pick<PrismaClient, "$transaction">;

/** Quién escribe. Es un subconjunto de `Actor` para no depender de la capa de auth. */
export type QuienEscribe = { readonly profileId: string };

export async function withSpaceLock<T>(
  actor: QuienEscribe,
  spaceId: string,
  fn: (tx: Tx) => Promise<T>,
  cliente: ClienteTransacciones = db(),
): Promise<T> {
  return cliente.$transaction(async (tx) => {
    const filas = await tx.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM space s
      JOIN membership m ON m.space_id = s.id AND m.profile_id = ${actor.profileId}::uuid
                       AND m.ended_at IS NULL
      WHERE s.id = ${spaceId}::uuid AND s.deleted_at IS NULL
      FOR UPDATE OF s`;
    if (filas.length === 0) throw new ErrorApi("not_found");
    const resultado = await fn(tx);
    // D2 de F5-02 (CT-08): antes del commit, y solo con `MONEO_INVARIANTE_TX=1` (pruebas y staging).
    if (invarianteActivo()) await verificarInvariante(tx, spaceId);
    return resultado;
  }, OPCIONES_TRANSACCION);
}

/** E-11. El `spaceId` lo genera el servidor (UUID v4, ADR-005) para que el repositorio lo reciba. */
export async function withNewSpace<T>(
  fn: (tx: Tx, spaceId: string) => Promise<T>,
  cliente: ClienteTransacciones = db(),
): Promise<T> {
  const spaceId = randomUUID();
  return cliente.$transaction((tx) => fn(tx, spaceId), OPCIONES_TRANSACCION);
}

export async function withSpaceRead<T>(
  spaceId: string,
  fn: (tx: Tx, spaceId: string) => Promise<T>,
  cliente: ClienteTransacciones = db(),
): Promise<T> {
  return cliente.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return fn(tx, spaceId);
    },
    { ...OPCIONES_TRANSACCION, isolationLevel: "RepeatableRead" },
  );
}

/** Lo que `withInvitationLock` entrega a `fn`: el espacio invitante y la invitación, ya bloqueados. */
export type InvitacionBloqueada = { readonly spaceId: string; readonly invitationId: string };

/**
 * E-17 (EN-5 con EN-27). `ahora` viene del reloj de la app, calculado ANTES de abrir la transacción
 * (EN-6): con `now()` de la base el borde de 72 h no se podría probar exacto. 0 filas (token
 * inventado, vencido, usado, revocado o espacio borrado) → 404 genérico, sin correr `fn`.
 */
export async function withInvitationLock<T>(
  tokenHash: Uint8Array<ArrayBuffer>,
  ahora: Date,
  fn: (tx: Tx, invitacion: InvitacionBloqueada) => Promise<T>,
  cliente: ClienteTransacciones = db(),
): Promise<T> {
  return cliente.$transaction(async (tx) => {
    const filas = await tx.$queryRaw<{ space_id: string; invitation_id: string }[]>`
      SELECT s.id AS space_id, i.id AS invitation_id FROM space s
      JOIN invitation i ON i.space_id = s.id AND i.token_hash = ${tokenHash}
                       AND i.accepted_at IS NULL AND i.revoked_at IS NULL
                       AND i.expires_at > ${ahora}
      WHERE s.deleted_at IS NULL
      FOR UPDATE OF s, i`;
    const fila = filas[0];
    if (!fila) throw new ErrorApi("not_found");
    return fn(tx, { spaceId: fila.space_id, invitationId: fila.invitation_id });
  }, OPCIONES_TRANSACCION);
}
