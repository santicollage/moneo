/**
 * Estado de una categoría en un periodo (RN-19 con D4 de F5-05). TypeScript puro; todo en `bigint` (ADR-004).
 *
 * Con F = arrastre + asignado, G = gastado (netos de reembolsos) y D = F − G, gana el primero que se cumple:
 *   1. D < 0                      → `overspent`   (tiene prioridad sobre todo)
 *   2. F ≤ 0                      → `no_funds`    (nunca umbral ni «usado completo»)
 *   3. D = 0                      → `fully_spent`
 *   4. G > 0 y 100·G ≥ 80·F       → `threshold`   (80 % o más de F)
 *   5. si no                      → `normal`
 * Solo comparaciones enteras: ninguna división ni redondeo. Caso raro aceptado: F −50 y G −60 (reembolsos) da D 10 y `no_funds`.
 */
export const ESTADOS = ["normal", "threshold", "fully_spent", "overspent", "no_funds"] as const;
export type EstadoCategoria = (typeof ESTADOS)[number];

export type CifrasEstado = {
  /** D(c, p − 1): lo que llega del mes anterior (puede ser negativo). */
  readonly carryover: bigint;
  /** A(c, p). */
  readonly allocated: bigint;
  /** G(c, p): gastos − reembolsos del mes. */
  readonly spent: bigint;
};

export function estadoCategoria({ carryover, allocated, spent }: CifrasEstado): EstadoCategoria {
  const fondos = carryover + allocated;
  const disponible = fondos - spent;
  if (disponible < 0n) return "overspent";
  if (fondos <= 0n) return "no_funds";
  if (disponible === 0n) return "fully_spent";
  if (spent > 0n && 100n * spent >= 80n * fondos) return "threshold";
  return "normal";
}
