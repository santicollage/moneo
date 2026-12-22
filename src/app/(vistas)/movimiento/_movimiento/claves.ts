// Claves de consulta de Movimientos (F6-03a, c51): toda clave empieza por el `spaceId`.
import type { Filtros } from "../../cuentas/movimientos/_movimientos/filtros";

export const claves = {
  /** El prefijo de TODO lo del espacio: guardar un movimiento mueve saldos, plan, recientes y listas. */
  espacio: (spaceId: string) => [spaceId] as const,
  /** Todo lo de Movimientos: la lista, el bloque de cada cuenta y los detalles. */
  todos: (spaceId: string) => [spaceId, "movimientos"] as const,
  contexto: (spaceId: string) => [spaceId, "movimientos", "registro"] as const,
  /** Los prefijos de todas las listas y de todos los bloques de cuenta (F6-03b, c49). */
  listas: (spaceId: string) => [spaceId, "movimientos", "lista"] as const,
  cuentas: (spaceId: string) => [spaceId, "movimientos", "cuenta"] as const,
  lista: (spaceId: string, filtros: Filtros) => [spaceId, "movimientos", "lista", filtros] as const,
  deCuenta: (spaceId: string, id: string) => [spaceId, "movimientos", "cuenta", id] as const,
  detalle: (spaceId: string, id: string) => [spaceId, "movimientos", "detalle", id] as const,
};
