// F6-02c · casos 3, 5, 6 y 14 (cómo se reparten las categorías de E-32)
import { describe, expect, it } from "vitest";
import type { SalidaCategoria } from "@/contracts/categories";
import { activasDelGrupo, archivadas, buscarArchivada, buscarCategoria } from "./lista";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cat = (
  n: number,
  name: string,
  group: SalidaCategoria["group"],
  archived = false,
  subs = [],
) => ({ id: id(n), name, group, archived, version: n, subcategories: subs }) as SalidaCategoria;
const sub = (n: number, name: string, archived = false) => ({
  id: id(n),
  name,
  archived,
  version: n,
});

const lista = [
  cat(1, "Mercado", "needs"),
  cat(2, "Arriendo", "needs"),
  cat(3, "Cine", "wants"),
  cat(4, "Vieja", "needs", true),
  cat(5, "Vacaciones", "wants", true),
  cat(6, "Casa", "savings", false, [sub(61, "Seguro"), sub(62, "Antigua", true)] as never),
];

describe("c3 y c5 las activas de cada grupo, en el orden del servidor", () => {
  it("c5 respeta el orden de E-32 (no reordena) y deja fuera las archivadas", () => {
    expect(activasDelGrupo(lista, "needs").map((c) => c.name)).toEqual(["Mercado", "Arriendo"]);
    expect(activasDelGrupo(lista, "wants").map((c) => c.name)).toEqual(["Cine"]);
  });
  it("c3 un grupo sin activas queda vacío", () => {
    expect(activasDelGrupo(lista, "investment")).toEqual([]);
    expect(activasDelGrupo([cat(4, "Vieja", "needs", true)], "needs")).toEqual([]);
  });
});

describe("c6 las archivadas", () => {
  it("c6 son las de archived: true, en el orden del servidor", () => {
    expect(archivadas(lista).map((c) => c.name)).toEqual(["Vieja", "Vacaciones"]);
  });
});

describe("c18 y c14 búsquedas", () => {
  it("c18 una categoría por id; un id que no está → undefined", () => {
    expect(buscarCategoria(lista, id(3))?.name).toBe("Cine");
    expect(buscarCategoria(lista, id(99))).toBeUndefined();
    expect(buscarCategoria(lista, "no-es-un-uuid")).toBeUndefined();
  });
  it("c14 la archivada por id de categoría: su nombre y su versión", () => {
    expect(buscarArchivada(lista, id(4))).toEqual({ id: id(4), name: "Vieja", version: 4 });
  });
  it("c14 una categoría activa no cuenta como archivada", () => {
    expect(buscarArchivada(lista, id(1))).toBeUndefined();
  });
  it("c33 la subcategoría archivada, dentro de su categoría", () => {
    expect(buscarArchivada(lista, id(62), id(6))).toEqual({
      id: id(62),
      name: "Antigua",
      version: 62,
    });
    expect(buscarArchivada(lista, id(62), id(1))).toBeUndefined();
    expect(buscarArchivada(lista, id(61), id(6))).toBeUndefined();
  });
});
