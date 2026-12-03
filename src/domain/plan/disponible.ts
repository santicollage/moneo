/**
 * Disponible de una categoría (D1 de F5-03, RN-04, ADR-006). Gemela PURA de `disponibleCategoria`
 * (`src/server/plan/plan.repo.ts`): las dos deben dar lo mismo en cualquier historial (caso 19).
 *
 *   D(c, p) = Σ asignaciones de c con periodo ≤ p  −  Σ (gastos − reembolsos) de c con fecha < primer día de p + 1
 *
 * Solo cuentan los movimientos NO anulados y cuya cuenta (y la contracuenta, si hay) no está borrada.
 * Todo es `bigint` en centavos: el dinero nunca es `float` (ADR-004). Las fechas son `YYYY-MM-DD` y se
 * comparan como texto (el formato ISO ordena igual que el calendario).
 */

export type AsignacionDominio = {
  /** Primer día del mes, `YYYY-MM-01`. */
  readonly periodo: string;
  readonly centavos: bigint;
};

export type MovimientoDominio = {
  readonly kind: string;
  readonly amountCents: bigint;
  /** `YYYY-MM-DD`. */
  readonly occurredOn: string;
  readonly voided: boolean;
  readonly cuentaBorrada: boolean;
  /** `false` si no hay contracuenta. */
  readonly contraCuentaBorrada: boolean;
};

/** `2026-12-01` → `2027-01-01`. */
export function primerDiaDelMesSiguiente(periodo: string): string {
  const [anio = 0, mes = 1] = periodo.split("-").map(Number);
  return mes === 12 ? `${anio + 1}-01-01` : `${anio}-${String(mes + 1).padStart(2, "0")}-01`;
}

export function disponible(
  asignaciones: readonly AsignacionDominio[],
  movimientos: readonly MovimientoDominio[],
  periodo: string,
): bigint {
  const limite = primerDiaDelMesSiguiente(periodo);
  let asignado = 0n;
  for (const a of asignaciones) if (a.periodo <= periodo) asignado += a.centavos;
  let gastado = 0n;
  for (const m of movimientos) {
    if (m.voided || m.cuentaBorrada || m.contraCuentaBorrada || m.occurredOn >= limite) continue;
    if (m.kind === "expense") gastado += m.amountCents;
    else if (m.kind === "refund") gastado -= m.amountCents;
  }
  return asignado - gastado;
}
