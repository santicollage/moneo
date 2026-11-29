/**
 * Única puerta a una transacción en `src/server` (M-4, EN-5, ARQ-06, F5-01).
 *
 * Tres funciones y ninguna más (F5-01-D2):
 *   - `withSpaceLock`: toda ESCRITURA sobre un espacio que ya existe. Su primera sentencia bloquea la
 *     fila del espacio y a la vez revalida la membresía del actor (M-4). 0 filas → 404, igual que
 *     `withPolicy`: si entre la política y el bloqueo te sacaron del espacio, la escritura no pasa.
 *   - `withNewSpace`: la creación de un espacio (E-11). No hay fila que bloquear; la carrera del
 *     doble toque la resuelve el índice `membership_one_active_per_profile` (M-18).
 *   - `withSpaceRead`: lecturas de varias sentencias que deben ver una sola foto (H4 de F3-02):
 *     REPEATABLE READ y READ ONLY. No bloquea ni revalida: la autorización ya la hizo `withPolicy`.
 * `withInvitationLock` (EN-5, E-17) llega en F5-01b.
 *
 * Los tiempos (`maxWait`, `timeout`) son los de `tiempos.ts`. No se asume que el `timeout` de
 * Prisma suelte el bloqueo en la base: eso lo garantizan los tiempos del rol (`idle_in_transaction`
 * a 10 s, R44) y se prueba en Vercel real en F5-01c.
 */
import { randomUUID } from "node:crypto";
import { ErrorApi } from "../http/errores";
import { db } from "./client";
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
    return fn(tx);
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
