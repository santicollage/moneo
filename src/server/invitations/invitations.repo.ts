/**
 * Repositorio de invitaciones (F5-01b, UC-04, UC-05, S-6, ADR-006, EN-14).
 *
 * Firma `(tx, spaceId, …)` sin excepciones: cada consulta filtra por el `spaceId` que recibe. Es la
 * segunda capa contra el acceso entre espacios (caso 25: revocar con el id de una invitación de
 * otro espacio no encuentra nada). Solo se escriben columnas con permiso de `moneo_app`
 * (`seguridad.md` §6.3): INSERT en `invitation`, `membership` y `audit_event`; UPDATE de
 * `accepted_at`, `accepted_by_id` y `revoked_at` en `invitation`. En `invitation` nunca hay token en
 * claro: solo su SHA-256 (S-6); la auditoría tampoco lo guarda.
 * `ahora` siempre llega del reloj de la app (EN-6, EN-27), nunca `now()` de la base.
 * Toda función que CIERRA una invitación (reemplazar, revocar, aceptar) libera después, en la misma
 * transacción, los correos que entraron al registro con ella (H8, F5-01c-D4).
 */
import type { SalidaEstadoInvitacion, SalidaVistaPrevia } from "@/contracts/invitations";
import { liberarCorreos } from "../shared/db/lista-permitida";
import type { Tx } from "../shared/db/locks";

/** Una invitación que todavía sirve: sin usar, sin revocar y sin vencer. */
const vigente = (ahora: Date) => ({
  acceptedAt: null,
  revokedAt: null,
  expiresAt: { gt: ahora },
});

/** E-13: la invitación vigente del espacio, o `null`. Nunca el token ni su hash. */
export async function leerInvitacionVigente(
  tx: Tx,
  spaceId: string,
  ahora: Date,
): Promise<SalidaEstadoInvitacion["invitation"]> {
  const fila = await tx.invitation.findFirst({
    where: { spaceId, ...vigente(ahora) },
    select: { id: true, createdAt: true, expiresAt: true },
  });
  return fila
    ? {
        id: fila.id,
        createdAt: fila.createdAt.toISOString(),
        expiresAt: fila.expiresAt.toISOString(),
      }
    : null;
}

export async function contarMiembrosActivos(tx: Tx, spaceId: string): Promise<number> {
  return tx.membership.count({ where: { spaceId, endedAt: null } });
}

/** Rol activo de `profileId` en ESTE espacio (A3/A4 de UC-05), o `null`. */
export async function rolEnEsteEspacio(
  tx: Tx,
  spaceId: string,
  profileId: string,
): Promise<"owner" | "collaborator" | null> {
  const fila = await tx.membership.findFirst({
    where: { spaceId, profileId, endedAt: null },
    select: { role: true },
  });
  return fila?.role ?? null;
}

/** ¿Tiene `profileId` una membresía activa en OTRO espacio (S6, UC-05 A5)? */
export async function tieneOtroEspacio(
  tx: Tx,
  spaceId: string,
  profileId: string,
): Promise<boolean> {
  const fila = await tx.membership.findFirst({
    where: { profileId, endedAt: null, spaceId: { not: spaceId }, space: { deletedAt: null } },
    select: { id: true },
  });
  return fila !== null;
}

/**
 * UC-04 A2: revoca TODA invitación abierta del espacio, vencida o no. El índice
 * `invitation_one_open_per_space` no conoce la hora: una vencida sin revocar bloquearía la nueva.
 */
export async function revocarAbiertas(
  tx: Tx,
  spaceId: string,
  actorId: string,
  ahora: Date,
): Promise<void> {
  const abiertas = await tx.invitation.findMany({
    where: { spaceId, acceptedAt: null, revokedAt: null },
    select: { id: true },
  });
  if (abiertas.length === 0) return;
  await tx.invitation.updateMany({
    where: { spaceId, id: { in: abiertas.map((a) => a.id) } },
    data: { revokedAt: ahora },
  });
  await tx.auditEvent.createMany({
    data: abiertas.map((a) => eventoRevocada(spaceId, actorId, a.id, ahora)),
  });
  await liberarCorreos(
    tx,
    abiertas.map((a) => a.id),
  );
}

export type DatosInvitacionNueva = {
  readonly id: string;
  readonly tokenHash: Uint8Array<ArrayBuffer>;
  readonly creadorId: string;
  readonly creadaEn: Date;
  readonly venceEn: Date;
};

export async function insertarInvitacion(
  tx: Tx,
  spaceId: string,
  d: DatosInvitacionNueva,
): Promise<void> {
  await tx.invitation.create({
    data: {
      id: d.id,
      spaceId,
      tokenHash: d.tokenHash,
      createdById: d.creadorId,
      createdAt: d.creadaEn,
      expiresAt: d.venceEn,
    },
    select: { id: true },
  });
  await tx.auditEvent.create({
    data: {
      spaceId,
      actorId: d.creadorId,
      entity: "invitation",
      entityId: d.id,
      action: "create",
      changes: { expiresAt: [null, d.venceEn.toISOString()] },
    },
    select: { id: true },
  });
}

/**
 * E-15 y A2 de UC-05: revoca UNA invitación abierta de ESTE espacio. Devuelve `false` si no hay
 * ninguna con ese id aquí (de otro espacio, inexistente, ya usada o ya revocada).
 */
export async function revocarInvitacion(
  tx: Tx,
  spaceId: string,
  invitationId: string,
  actorId: string,
  ahora: Date,
): Promise<boolean> {
  const { count } = await tx.invitation.updateMany({
    where: { spaceId, id: invitationId, acceptedAt: null, revokedAt: null },
    data: { revokedAt: ahora },
  });
  if (count === 0) return false;
  await tx.auditEvent.create({
    data: eventoRevocada(spaceId, actorId, invitationId, ahora),
    select: { id: true },
  });
  await liberarCorreos(tx, [invitationId]);
  return true;
}

/** E-16: lo que ve quien abre el enlace. `null` si la invitación ya no vale (o no es de aquí). */
export async function leerVistaPrevia(
  tx: Tx,
  spaceId: string,
  invitationId: string,
  ahora: Date,
): Promise<SalidaVistaPrevia | null> {
  const fila = await tx.invitation.findFirst({
    where: { spaceId, id: invitationId, ...vigente(ahora), space: { deletedAt: null } },
    select: {
      expiresAt: true,
      space: { select: { name: true } },
      createdBy: { select: { displayName: true } },
    },
  });
  return fila
    ? {
        spaceName: fila.space.name,
        invitedByName: fila.createdBy.displayName,
        expiresAt: fila.expiresAt.toISOString(),
      }
    : null;
}

/**
 * UC-05 p4: la persona entra como colaboradora y la invitación queda usada. Si ya tiene una
 * membresía activa (una carrera con E-11 que la política no vio), el INSERT viola
 * `membership_one_active_per_profile` (M-18) y se deshace todo, invitación incluida.
 */
export async function aceptarInvitacion(
  tx: Tx,
  spaceId: string,
  invitationId: string,
  profileId: string,
  ahora: Date,
): Promise<void> {
  const { id: membershipId } = await tx.membership.create({
    data: { spaceId, profileId, role: "collaborator" },
    select: { id: true },
  });
  const { count } = await tx.invitation.updateMany({
    where: { spaceId, id: invitationId, acceptedAt: null, revokedAt: null },
    data: { acceptedAt: ahora, acceptedById: profileId },
  });
  // Bajo `withInvitationLock` la fila está bloqueada y vigente: 0 aquí es un bug, no un caso.
  if (count !== 1) throw new Error("aceptarInvitacion: la invitación bloqueada no se actualizó");
  await tx.auditEvent.createMany({
    data: [
      {
        spaceId,
        actorId: profileId,
        entity: "invitation",
        entityId: invitationId,
        action: "update",
        changes: { acceptedAt: [null, ahora.toISOString()], acceptedById: [null, profileId] },
      },
      {
        spaceId,
        actorId: profileId,
        entity: "membership",
        entityId: membershipId,
        action: "create",
        changes: { profileId: [null, profileId], role: [null, "collaborator"] },
      },
    ],
  });
  await liberarCorreos(tx, [invitationId]);
}

function eventoRevocada(spaceId: string, actorId: string, invitationId: string, ahora: Date) {
  return {
    spaceId,
    actorId,
    entity: "invitation" as const,
    entityId: invitationId,
    action: "update" as const,
    changes: { revokedAt: [null, ahora.toISOString()] },
  };
}
