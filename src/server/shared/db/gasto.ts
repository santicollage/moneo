/**
 * «Gasto que cuenta» (R40, ADR-006, RN-24, RN-09): UNA sola definición en SQL de qué movimientos entran en una suma y con
 * qué signo. La usan el plan (`plan.repo.ts`: G y D por categoría) y las estadísticas (`stats.repo.ts`: gastos, ingresos y
 * ajustes por rango). Quien necesite la misma pregunta usa estos fragmentos; no escribe otra copia (lo vigila
 * `tests/politicas/categorias.test.ts`). El invariante de saldos (`invariante.ts`) NO los usa a propósito: es el control CT-08
 * y debe seguir siendo independiente.
 *
 *   - vigente: sin anular (`voided_at IS NULL`) y con la cuenta y la contracuenta (si hay) NO borradas. `EXISTS` por cada
 *     cuenta, nunca `IN (account_id, counter_account_id)` ni un JOIN que multiplique filas.
 *   - gasto que cuenta: `expense` o `refund` vigente. Su monto firmado es + el gasto y − el reembolso (RN-09: la suma puede ser
 *     negativa).
 *
 * `alias` es el de la tabla `movement` en la consulta (texto fijo del código, nunca de la petición). Las sumas llegan como
 * `numeric`: quien las usa las lleva a `bigint` con `::bigint`.
 */
import { raw, sql, type Sql } from "./fragmentos";

function tabla(alias: string): Sql {
  if (!/^[a-z]{1,3}$/.test(alias)) throw new Error("alias de tabla inválido");
  return raw(alias);
}

/** Movimiento no anulado y de cuentas no borradas (cualquier tipo: gasto, ingreso, ajuste…). */
export function sqlMovimientoVigente(alias: string): Sql {
  const t = tabla(alias);
  return sql`${t}.voided_at IS NULL
        AND EXISTS (SELECT 1 FROM account c1
                     WHERE c1.id = ${t}.account_id AND c1.space_id = ${t}.space_id AND c1.deleted_at IS NULL)
        AND (${t}.counter_account_id IS NULL
             OR EXISTS (SELECT 1 FROM account c2
                         WHERE c2.id = ${t}.counter_account_id AND c2.space_id = ${t}.space_id
                           AND c2.deleted_at IS NULL))`;
}

/** Gasto o reembolso vigente: lo que entra en G(c, p) y en las estadísticas de gasto. */
export function sqlGastoQueCuenta(alias: string): Sql {
  const t = tabla(alias);
  return sql`${t}.kind IN ('expense', 'refund') AND ${sqlMovimientoVigente(alias)}`;
}

/** El monto de un gasto que cuenta, con signo: + el gasto, − el reembolso (RN-09). Va dentro de un `SUM(...)`. */
export function sqlMontoGasto(alias: string): Sql {
  const t = tabla(alias);
  return sql`CASE WHEN ${t}.kind = 'expense' THEN ${t}.amount_cents ELSE -${t}.amount_cents END`;
}
