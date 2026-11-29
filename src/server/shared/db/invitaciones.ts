/**
 * ¿A qué espacio apunta este token? (E-16, F5-01b).
 *
 * Vive aquí y no en un `*.repo.ts` por la misma razón que `membresias.ts`: se pregunta ANTES de
 * saber el espacio, y los repositorios exigen `(tx, spaceId, …)` sin excepciones. Devuelve solo los
 * dos ids; los datos de la vista previa los lee el repositorio ya con el `spaceId`, filtrando otra
 * vez por vigencia (entre esta lectura y aquella el token pudo usarse o revocarse).
 * El predicado de vigencia es el mismo de `withInvitationLock` (EN-5 con EN-27).
 */
import { db } from "./client";
import type { PrismaClient } from "./generated/client";

export type LectorInvitaciones = Pick<PrismaClient, "invitation">;

export async function invitacionVigentePorToken(
  tokenHash: Uint8Array<ArrayBuffer>,
  ahora: Date,
  lector: LectorInvitaciones = db(),
): Promise<{ spaceId: string; invitationId: string } | null> {
  const fila = await lector.invitation.findFirst({
    where: {
      tokenHash,
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: ahora },
      space: { deletedAt: null },
    },
    select: { id: true, spaceId: true },
  });
  return fila ? { spaceId: fila.spaceId, invitationId: fila.id } : null;
}
