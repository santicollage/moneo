// F6-03a · casos 12, 14 y 15 (U): buscar y agrupar categorías.
import { describe, expect, it } from "vitest";
import type { SalidaEntryContext } from "@/contracts/movements";
import { buscarCategorias, etiquetaCategoria, gruposConCategorias } from "./buscar";

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const CATEGORIAS: SalidaEntryContext["categories"] = [
  { id: id(1), name: "Mercado", group: "needs", subcategories: [{ id: id(2), name: "Aseo" }] },
  { id: id(3), name: "Educación", group: "needs", subcategories: [] },
  {
    id: id(4),
    name: "Salidas",
    group: "wants",
    subcategories: [
      { id: id(5), name: "Café" },
      { id: id(6), name: "Mercado de pulgas" },
    ],
  },
];
const etiquetas = (texto: string) => buscarCategorias(CATEGORIAS, texto).map((r) => r.etiqueta);

describe("c15 la búsqueda", () => {
  it("c15 no distingue mayúsculas ni tildes, en los dos sentidos", () => {
    expect(etiquetas("educacion")).toEqual(["Educación"]);
    expect(etiquetas("EDUCACIÓN")).toEqual(["Educación"]);
    expect(etiquetas("cafe")).toEqual(["Salidas › Café"]);
    expect(etiquetas("aséo")).toEqual(["Mercado › Aseo"]);
  });
  it("c15 encuentra por categoría o subcategoría, en el orden de E-28", () => {
    expect(etiquetas(" mercado ")).toEqual(["Mercado", "Salidas › Mercado de pulgas"]);
    expect(buscarCategorias(CATEGORIAS, "aseo")).toEqual([
      { categoryId: id(1), subcategoryId: id(2), etiqueta: "Mercado › Aseo" },
    ]);
    expect(buscarCategorias(CATEGORIAS, "educ")[0]?.subcategoryId).toBeNull();
  });
  it("c15 sin resultados, vacío", () => {
    expect(etiquetas("zzz")).toEqual([]);
  });
});

describe("c12 y c14 etiquetas y grupos", () => {
  it("c12 «Mercado › Aseo», «Mercado», y nada si ya no está", () => {
    expect(etiquetaCategoria(CATEGORIAS, id(1), id(2))).toBe("Mercado › Aseo");
    expect(etiquetaCategoria(CATEGORIAS, id(1), null)).toBe("Mercado");
    expect(etiquetaCategoria(CATEGORIAS, id(9), null)).toBeNull();
    expect(etiquetaCategoria(CATEGORIAS, id(1), id(9))).toBeNull();
  });
  it("c14 los grupos en su orden, sin los vacíos", () => {
    expect(gruposConCategorias(CATEGORIAS).map((g) => [g.nombre, g.categorias.length])).toEqual([
      ["Necesidades", 2],
      ["Deseos", 1],
    ]);
  });
});
