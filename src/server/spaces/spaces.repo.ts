/**
 * Repositorio de espacios y membresías (F5-01, ADR-013, EN-14).
 *
 * Firma `(tx, spaceId, …)` sin excepciones (`tests/politicas/repositorios.test.ts`): cada consulta
 * filtra por el `spaceId` que recibe. Es la segunda capa contra el acceso entre espacios: la
 * primera es `withPolicy` (membresía del actor en el `spaceId` de la ruta).
 * Solo se escriben columnas con permiso de `moneo_app` (`seguridad.md` §6.3): INSERT en `space`,
 * `membership` y `audit_event`.
 */
import { randomUUID } from "node:crypto";
import type { SalidaEspacio } from "@/contracts/spaces";
import type { Tx } from "../shared/db/locks";

export type DatosEspacioNuevo = { readonly creadorId: string; readonly nombre: string };

/**
 * UC-03: espacio compartido + membresía de propietaria + 2 eventos de auditoría (ADR-006), en la
 * misma transacción. Si la persona ya tiene una membresía activa, el INSERT de la membresía viola
 * `membership_one_active_per_profile` (M-18) y se deshace todo.
 */
export async function insertarEspacio(
  tx: Tx,
  spaceId: string,
  datos: DatosEspacioNuevo,
): Promise<void> {
  const membershipId = randomUUID();
  await tx.space.create({
    data: { id: spaceId, kind: "shared", name: datos.nombre, createdById: datos.creadorId },
    select: { id: true },
  });
  await tx.membership.create({
    data: { id: membershipId, spaceId, profileId: datos.creadorId, role: "owner" },
    select: { id: true },
  });
  await tx.auditEvent.createMany({
    data: [
      {
        spaceId,
        actorId: datos.creadorId,
        entity: "space",
        entityId: spaceId,
        action: "create",
        changes: { name: [null, datos.nombre], kind: [null, "shared"] },
      },
      {
        spaceId,
        actorId: datos.creadorId,
        entity: "membership",
        entityId: membershipId,
        action: "create",
        changes: { profileId: [null, datos.creadorId], role: [null, "owner"] },
      },
    ],
  });
}

/** E-12: el espacio con sus miembros ACTIVOS, del más antiguo al más nuevo. `null` si no existe. */
export async function leerEspacio(tx: Tx, spaceId: string): Promise<SalidaEspacio | null> {
  const fila = await tx.space.findFirst({
    where: { id: spaceId, deletedAt: null },
    select: {
      id: true,
      name: true,
      kind: true,
      memberships: {
        where: { endedAt: null },
        orderBy: { createdAt: "asc" },
        select: { role: true, profile: { select: { id: true, displayName: true } } },
      },
    },
  });
  if (!fila) return null;
  return {
    id: fila.id,
    name: fila.name,
    kind: fila.kind,
    members: fila.memberships.map((m) => ({
      profileId: m.profile.id,
      displayName: m.profile.displayName,
      role: m.role,
    })),
  };
}
