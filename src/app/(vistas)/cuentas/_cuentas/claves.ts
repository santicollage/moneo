// Claves de consulta de Cuentas (F6-01b: toda clave empieza por el `spaceId`; así nada se mezcla entre espacios).
// STUB (commit de pruebas en rojo)
export const claves = {
  lista: (spaceId: string) => [spaceId, "cuentas", "lista"] as const,
  detalle: (spaceId: string, id: string) => [spaceId, "cuentas", "detalle", id] as const,
  espacio: (spaceId: string) => [spaceId, "cuentas", "espacio"] as const,
};
