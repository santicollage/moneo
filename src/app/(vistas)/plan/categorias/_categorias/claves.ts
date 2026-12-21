// Claves de consulta de Categorías (F6-02c, c37): toda clave empieza por el `spaceId`; lista y detalle comparten E-32.
export const claves = {
  lista: (spaceId: string) => [spaceId, "categorias"] as const,
  /** El aviso que sobrevive a una navegación (p. ej. «$ X volvieron a Por asignar.»); vive en memoria, nunca en el navegador. */
  aviso: (spaceId: string) => [spaceId, "categorias-aviso"] as const,
};
