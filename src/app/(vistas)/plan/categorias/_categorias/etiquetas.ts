import type { SalidaCategoria } from "@/contracts/categories";

export type GrupoDeCategoria = SalidaCategoria["group"];

// STUB (rojo)
export const ETIQUETA_GRUPO = {} as Record<GrupoDeCategoria, string>;
export const GRUPOS_EN_ORDEN: readonly GrupoDeCategoria[] = [];
