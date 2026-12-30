// Claves de consulta del Plan (F6-04a): empiezan por el `spaceId` y cada mes tiene la suya.
export const claves = {
  plan: (spaceId: string, periodo: string) => [spaceId, "plan", periodo] as const,
};
