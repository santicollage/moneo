/**
 * E: lo que entró al espacio (`11-…` §4, RN-06, D-b de F5-05a). UNA sola definición, en SQL:
 *
 *   E = Σ saldo inicial de las cuentas NO borradas + Σ ingresos + Σ ajustes de saldo con signo   (sin movimientos anulados)
 *
 * La usan el invariante de saldos (`invariante.ts`: E − ΣG es lo que deben sumar las cuentas) y el plan (`plan.repo.ts`:
 * PA = E − Σ asignaciones). Es una expresión escalar: se compone dentro de otra consulta con `${sqlEntrada(spaceId)}` y
 * llega como `numeric`; quien la usa la lleva a `bigint` con `::bigint`. Nada de montos ni ids sale en un log.
 */
import { sql, type Sql } from "./fragmentos";

export function sqlEntrada(spaceId: string): Sql {
  return sql`(
    COALESCE((SELECT SUM(opening_balance_cents) FROM account
               WHERE space_id = ${spaceId}::uuid AND deleted_at IS NULL), 0)
    + COALESCE((SELECT SUM(amount_cents) FROM movement
                 WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL AND kind = 'income'), 0)
    + COALESCE((SELECT SUM(CASE WHEN direction = 'outflow' THEN -amount_cents ELSE amount_cents END) FROM movement
                 WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL
                   AND kind IN ('balance_adjustment', 'closing_adjustment')), 0)
  )`;
}
