/**
 * Evento de auditoría en la misma transacción que la escritura (ADR-006, CT-07). Solo inserta: `moneo_app`
 * no tiene UPDATE ni DELETE sobre `audit_event`. `changes` es `{ campo: [antes, después] }` solo de lo que
 * cambió; los montos van como texto de centavos. Nada de esto sale a logs (RNF-PRI-01).
 */
import type { Tx } from "./locks";

export type EntidadAuditada = "category" | "subcategory" | "allocation" | "movement";
export type AccionAuditada = "create" | "update" | "void" | "archive" | "unarchive";

export async function auditar(
  tx: Tx,
  spaceId: string,
  actorId: string,
  entity: EntidadAuditada,
  entityId: string,
  action: AccionAuditada,
  changes: Record<string, unknown>,
): Promise<void> {
  await tx.auditEvent.create({
    data: { spaceId, actorId, entity, entityId, action, changes: changes as object },
    select: { id: true },
  });
}
