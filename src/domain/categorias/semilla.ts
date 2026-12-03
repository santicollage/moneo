/** STUB del commit de pruebas (rojo) de F5-03: lo implementa el commit siguiente. */
export type GrupoCategoria = "needs" | "wants" | "savings" | "investment";
export type CategoriaSemilla = {
  readonly clave: string;
  readonly grupo: GrupoCategoria;
  readonly nombre: string;
  readonly subcategorias: readonly string[];
};
export const SEMILLA: readonly CategoriaSemilla[] = [];
