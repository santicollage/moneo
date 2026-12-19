// STUB (rojo)
import type { SalidaCategoria } from "@/contracts/categories";
import type { GrupoDeCategoria } from "./etiquetas";

export function activasDelGrupo(
  categorias: SalidaCategoria[],
  grupo: GrupoDeCategoria,
): SalidaCategoria[] {
  void [categorias, grupo];
  return [];
}
export function archivadas(categorias: SalidaCategoria[]): SalidaCategoria[] {
  void [categorias];
  return [];
}
export function buscarCategoria(
  categorias: SalidaCategoria[],
  id: string,
): SalidaCategoria | undefined {
  void [categorias, id];
  return undefined;
}
/** La categoría archivada (o la subcategoría archivada de `categoriaId`) con ese id. */
export function buscarArchivada(
  categorias: SalidaCategoria[],
  archivedId: string,
  categoriaId?: string,
): { id: string; name: string; version: number } | undefined {
  void [categorias, archivedId, categoriaId];
  return undefined;
}
