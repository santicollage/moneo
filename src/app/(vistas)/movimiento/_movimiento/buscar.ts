import type { SalidaEntryContext } from "@/contracts/movements";

type Categorias = SalidaEntryContext["categories"];
export type Opcion = { categoryId: string; subcategoryId: string | null; etiqueta: string };
export const etiquetaCategoria: (
  arg: Categorias,
  brg: string,
  crg: string | null,
) => string | null = () => null;
export const buscarCategorias: (arg: Categorias, brg: string) => Opcion[] = () => [];
export const gruposConCategorias: (
  arg: Categorias,
) => { nombre: string; categorias: Categorias }[] = () => [];
