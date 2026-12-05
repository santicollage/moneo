/** RN-19 (D4 de F5-05): el estado de una categoría en un periodo. STUB del commit de pruebas en rojo. */
export const ESTADOS = ["normal", "threshold", "fully_spent", "overspent", "no_funds"] as const;
export type EstadoCategoria = (typeof ESTADOS)[number];

export type CifrasEstado = {
  readonly carryover: bigint;
  readonly allocated: bigint;
  readonly spent: bigint;
};

export function estadoCategoria(c: CifrasEstado): EstadoCategoria {
  void c;
  throw new Error("F5-05a: estadoCategoria pendiente");
}
