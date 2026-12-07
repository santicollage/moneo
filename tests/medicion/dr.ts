/** Plan del dataset de referencia (F5-05d, c61). STUB del commit de pruebas en rojo. */
import type { EstadoEspacio, OperacionEspacio } from "@/domain/espacio";

export const HOY_DR = "2026-11-20";
export const PRIMER_PERIODO_DR = "2022-12";
export const ULTIMO_PERIODO_DR = "2026-11";
export const APERTURA_DR = "2022-12-01";
export const VOLUMENES_DR = {
  periodos: 60,
  cuentas: 8,
  categorias: 40,
  archivadas: 2,
  movimientos: 18_000,
  celdas: 2_398,
} as const;
/** Cuentas del plan que el cargador marca como tarjeta (E-21): `OperacionEspacio` no representa el tipo. */
export const CUENTAS_TARJETA_DR: readonly string[] = ["cuenta-8"];

export function estadoInicialDR(): EstadoEspacio {
  throw new Error("estadoInicialDR: sin implementar");
}
export function planDR(semilla: number): OperacionEspacio[] {
  void semilla;
  throw new Error("planDR: sin implementar");
}
export function huellaPlan(ops: readonly OperacionEspacio[]): string {
  void ops;
  throw new Error("huellaPlan: sin implementar");
}
