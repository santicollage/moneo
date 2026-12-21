import type { SalidaCategoria } from "@/contracts/categories";

export type GrupoDeCategoria = SalidaCategoria["group"];

/** Etiqueta de cada grupo (c4). Un `Record` completo: una clave nueva de `Grupo` sin etiqueta no compila. */
export const ETIQUETA_GRUPO: Record<GrupoDeCategoria, string> = {
  needs: "Necesidades",
  wants: "Deseos",
  savings: "Ahorro",
  investment: "Inversión",
};

/** El orden fijo de las tarjetas y de los radios (c3, c17). */
export const GRUPOS_EN_ORDEN = ["needs", "wants", "savings", "investment"] as const;
