/**
 * Repositorio del plan (F5-03, D1, RN-04, RN-21, EN-8, ADR-006).
 *
 * Aquí vive, UNA sola vez, la definición de D(c, p) en SQL (`disponibleCategoria`); su gemela pura es
 * `src/domain/plan/disponible.ts`. F5-05 la reutiliza: nadie más escribe esta consulta (lo vigila
 * `tests/politicas/categorias.test.ts`). También la única escritura de la celda de asignación que
 * necesita archivar una categoría (E-42 llega en F5-05).
 *
 * Firma `(tx, spaceId, …)` sin excepciones. Solo se escriben columnas con permiso de `moneo_app`:
 * INSERT en `allocation`; UPDATE de `amount_cents`, `updated_at`, `updated_by_id` y `version`.
 */
import { auditar } from "../shared/db/auditoria";
import type { Tx } from "../shared/db/locks";

/**
 * D(c, p) en centavos: Σ asignaciones de c con periodo ≤ p − Σ (gastos − reembolsos) de c con
 * `occurred_on` < primer día de p + 1, sin movimientos anulados ni de cuentas borradas (la cuenta y, si
 * hay, la contracuenta: `EXISTS`, nunca `JOIN … IN (…)`). Asignaciones y movimientos van en subconsultas
 * SEPARADAS (un `JOIN` + `SUM` contaría doble); `SUM(...)::bigint` llega como `bigint`, no como string.
 * `periodo` es el primer día del mes, `YYYY-MM-01`.
 */
export async function disponibleCategoria(
  tx: Tx,
  spaceId: string,
  categoryId: string,
  periodo: string,
): Promise<bigint> {
  const filas = await tx.$queryRaw<{ disponible: bigint }[]>`
    SELECT (
      (SELECT COALESCE(SUM(a.amount_cents), 0) FROM allocation a
        WHERE a.space_id = ${spaceId}::uuid AND a.category_id = ${categoryId}::uuid
          AND a.period <= ${periodo}::date)
      -
      (SELECT COALESCE(SUM(CASE WHEN m.kind = 'expense' THEN m.amount_cents ELSE -m.amount_cents END), 0)
         FROM movement m
        WHERE m.space_id = ${spaceId}::uuid AND m.category_id = ${categoryId}::uuid
          AND m.kind IN ('expense', 'refund') AND m.voided_at IS NULL
          AND m.occurred_on < (${periodo}::date + INTERVAL '1 month')::date
          AND EXISTS (SELECT 1 FROM account c1
                       WHERE c1.id = m.account_id AND c1.space_id = m.space_id AND c1.deleted_at IS NULL)
          AND (m.counter_account_id IS NULL
               OR EXISTS (SELECT 1 FROM account c2
                           WHERE c2.id = m.counter_account_id AND c2.space_id = m.space_id
                             AND c2.deleted_at IS NULL)))
    )::bigint AS disponible`;
  const f = filas[0];
  if (!f) throw new Error("disponibleCategoria sin fila");
  return f.disponible;
}

/**
 * RN-21 (EN-8): suma `delta` (negativo al archivar) a la celda (categoría, periodo). Nunca `upsert`:
 * si la celda existe, `UPDATE … WHERE version` (con `version + 1`); si no, `INSERT` con `delta`. Bajo el
 * bloqueo del espacio no puede haber choque; si lo hay (0 filas o violación de unicidad) es un error
 * inesperado (500), no un 409. La auditoría es `allocation/create` o `allocation/update` con
 * `amount_cents: [antes | null, después]` en centavos como texto.
 */
export async function sumarACeldaDeAsignacion(
  tx: Tx,
  spaceId: string,
  categoryId: string,
  periodo: string,
  delta: bigint,
  actorId: string,
): Promise<void> {
  const period = new Date(`${periodo}T00:00:00.000Z`);
  const celda = await tx.allocation.findFirst({
    where: { spaceId, categoryId, period },
    select: { id: true, amountCents: true, version: true },
  });
  if (!celda) {
    const { id } = await tx.allocation.create({
      data: {
        spaceId,
        categoryId,
        period,
        amountCents: delta,
        createdById: actorId,
        updatedById: actorId,
      },
      select: { id: true },
    });
    await auditar(tx, spaceId, actorId, "allocation", id, "create", {
      amount_cents: [null, delta.toString()],
    });
    return;
  }
  const { count } = await tx.allocation.updateMany({
    where: { id: celda.id, spaceId, version: celda.version },
    data: { amountCents: { increment: delta }, updatedById: actorId, version: { increment: 1 } },
  });
  if (count !== 1) throw new Error("celda de asignación cambió bajo el bloqueo del espacio");
  await auditar(tx, spaceId, actorId, "allocation", celda.id, "update", {
    amount_cents: [celda.amountCents.toString(), (celda.amountCents + delta).toString()],
  });
}
