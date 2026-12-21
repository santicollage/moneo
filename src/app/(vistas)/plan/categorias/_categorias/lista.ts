// Cómo se reparten las categorías de E-32 (F6-02c, c3, c5, c6, c14 y c18). Siempre en el orden que mandó el servidor.
import type { SalidaCategoria } from "@/contracts/categories";
import type { GrupoDeCategoria } from "./etiquetas";

export const activasDelGrupo = (categorias: SalidaCategoria[], grupo: GrupoDeCategoria) =>
  categorias.filter((c) => !c.archived && c.group === grupo);

export const archivadas = (categorias: SalidaCategoria[]) => categorias.filter((c) => c.archived);

export const buscarCategoria = (categorias: SalidaCategoria[], id: string) =>
  categorias.find((c) => c.id === id);

/**
 * La categoría archivada con ese id o, con `categoriaId`, la subcategoría archivada de esa categoría (c14, c33).
 * Una activa no cuenta: no hay nada que desarchivar.
 */
export function buscarArchivada(
  categorias: SalidaCategoria[],
  archivedId: string,
  categoriaId?: string,
): { id: string; name: string; version: number } | undefined {
  const fuente =
    categoriaId === undefined
      ? categorias
      : (categorias.find((c) => c.id === categoriaId)?.subcategories ?? []);
  const e = fuente.find((x) => x.id === archivedId && x.archived);
  return e ? { id: e.id, name: e.name, version: e.version } : undefined;
}
