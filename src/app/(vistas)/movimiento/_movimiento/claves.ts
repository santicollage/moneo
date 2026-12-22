// Claves de consulta de Movimientos (F6-03a, c51): toda clave empieza por el `spaceId`.
export const claves = {
  /** El prefijo de TODO lo del espacio: guardar un movimiento mueve saldos, plan, recientes y listas. */
  espacio: (spaceId: string) => [spaceId] as const,
  contexto: (spaceId: string) => [spaceId, "movimientos", "registro"] as const,
  detalle: (spaceId: string, id: string) => [spaceId, "movimientos", "detalle", id] as const,
};
