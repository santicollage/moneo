// Buscar y agrupar las categorías de E-28 (F6-03a, c12, c14 y c15). Siempre en el orden que mandó el servidor.
import type { SalidaEntryContext } from "@/contracts/movements";
import { ETIQUETA_GRUPO, GRUPOS_EN_ORDEN } from "../../plan/categorias/_categorias/etiquetas";

export type Categorias = SalidaEntryContext["categories"];
export type Opcion = { categoryId: string; subcategoryId: string | null; etiqueta: string };

/** «Mercado» o «Mercado › Aseo». */
export const unirCategoria = (categoria: string, sub?: string): string =>
  sub === undefined ? categoria : `${categoria} › ${sub}`;

/** «Mercado» o «Mercado › Aseo»; `null` si alguna ya no está. */
export function etiquetaCategoria(
  categorias: Categorias,
  id: string,
  sub: string | null,
): string | null {
  const c = categorias.find((x) => x.id === id);
  if (!c) return null;
  if (sub === null) return c.name;
  const s = c.subcategories.find((x) => x.id === sub);
  return s ? unirCategoria(c.name, s.name) : null;
}

/** Sin tildes ni mayúsculas. */
const llano = (t: string) =>
  t
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

export function buscarCategorias(categorias: Categorias, texto: string): Opcion[] {
  const t = llano(texto);
  return categorias.flatMap((c) => [
    ...(llano(c.name).includes(t)
      ? [{ categoryId: c.id, subcategoryId: null, etiqueta: c.name }]
      : []),
    ...c.subcategories
      .filter((s) => llano(s.name).includes(t))
      .map((s) => ({
        categoryId: c.id,
        subcategoryId: s.id,
        etiqueta: unirCategoria(c.name, s.name),
      })),
  ]);
}

export const gruposConCategorias = (categorias: Categorias) =>
  GRUPOS_EN_ORDEN.map((g) => ({
    nombre: ETIQUETA_GRUPO[g],
    categorias: categorias.filter((c) => c.group === g),
  })).filter((g) => g.categorias.length > 0);
