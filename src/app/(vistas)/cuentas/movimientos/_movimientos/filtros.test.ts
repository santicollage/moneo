// F6-03b · casos 24, 25, 26, 30, 32, 33 y 34 (U): los filtros de la lista de movimientos.
import { describe, expect, it } from "vitest";
import { ConsultaMovimientos } from "@/contracts/movements";
import {
  chipsDe,
  consultaDe,
  elegirCategoria,
  leerFiltros,
  mesesOfrecidos,
  RUTA_LISTA,
  rutaCon,
  SIN_FILTROS,
  TIPOS_FILTRO,
  type Filtros,
} from "./filtros";

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [PERSONA, CUENTA, CATEGORIA, SUB] = [id(1), id(2), id(3), id(4)] as [
  string,
  string,
  string,
  string,
];
const leer = (busqueda: string) => leerFiltros(new URLSearchParams(busqueda));
const TODO: Filtros = {
  mes: "2026-12",
  tipos: ["gasto", "ajuste"],
  titular: PERSONA,
  cuenta: CUENTA,
  categoria: CATEGORIA,
  subcategoria: SUB,
  sinAnulados: true,
};
const URL_TODO = `mes=2026-12&tipo=gasto&tipo=ajuste&titular=${PERSONA}&cuenta=${CUENTA}&categoria=${CATEGORIA}&subcategoria=${SUB}&anulados=no`;

describe("F6-03b c24 URL ↔ filtros", () => {
  it("c24 cada parámetro, de ida y de vuelta", () => {
    expect(leer(URL_TODO)).toEqual(TODO);
    expect(rutaCon(TODO)).toBe(`${RUTA_LISTA}?${URL_TODO}`);
  });
  it("c24 sin filtros la ruta va sola", () => {
    expect(leer("")).toEqual(SIN_FILTROS);
    expect(rutaCon(SIN_FILTROS)).toBe("/cuentas/movimientos");
  });
  it.each(TIPOS_FILTRO)("c24 ida y vuelta con tipo=%s y la compartida", (tipo) => {
    const f: Filtros = { ...SIN_FILTROS, tipos: [tipo], titular: "compartida" };
    expect(rutaCon(f)).toBe(`${RUTA_LISTA}?tipo=${tipo}&titular=compartida`);
    expect(leer(rutaCon(f).split("?")[1] ?? "")).toEqual(f);
  });
  it("c24 el mismo filtro escrito de otra forma queda igual: orden, repetidos y mayúsculas", () => {
    expect(leer("tipo=ajuste&tipo=gasto&tipo=ajuste").tipos).toEqual(["gasto", "ajuste"]);
    expect(leer(`cuenta=${"A".repeat(8)}-1111-4111-8111-111111111111`).cuenta).toBe(
      "aaaaaaaa-1111-4111-8111-111111111111",
    );
  });
});

describe("F6-03b c25 lo inválido se ignora solo", () => {
  it.each([
    ["mes=2026-13", "mes"],
    ["mes=0000-01", "mes"],
    ["cuenta=abc", "cuenta"],
    ["titular=shared", "titular"],
    ["categoria=1", "categoria"],
    ["subcategoria=x", "subcategoria"],
    ["anulados=si", "sinAnulados"],
  ] as const)("c25 %s: los demás valen", (malo, campo) => {
    const nombre = malo.split("=")[0] ?? "";
    const p = new URLSearchParams(URL_TODO);
    p.set(nombre, malo.split("=")[1] ?? "");
    const esperado: Filtros = { ...TODO, [campo]: SIN_FILTROS[campo] };
    // Sin categoría válida, la subcategoría no tiene de qué colgar.
    if (campo === "categoria") esperado.subcategoria = null;
    expect(leer(p.toString())).toEqual(esperado);
  });
  it("c25 un tipo que no existe no quita los que sí", () => {
    expect(leer(`tipo=x&tipo=gasto&cuenta=${CUENTA}`)).toEqual({
      ...SIN_FILTROS,
      tipos: ["gasto"],
      cuenta: CUENTA,
    });
  });
  it.each(["mes", "titular", "cuenta", "categoria", "subcategoria", "anulados"])(
    "c25 «%s» repetido se ignora, aunque los dos valgan lo mismo",
    (nombre) => {
      const p = new URLSearchParams(URL_TODO);
      p.append(nombre, p.get(nombre) ?? "");
      const campo = nombre === "anulados" ? "sinAnulados" : (nombre as keyof Filtros);
      const esperado: Filtros = { ...TODO, [campo]: SIN_FILTROS[campo] };
      if (nombre === "categoria") esperado.subcategoria = null;
      expect(leer(p.toString())).toEqual(esperado);
    },
  );
  it("c25 subcategoría sin categoría se ignora", () => {
    expect(leer(`subcategoria=${SUB}&mes=2026-12`)).toEqual({ ...SIN_FILTROS, mes: "2026-12" });
  });
});

describe("F6-03b c26 filtros → E-26", () => {
  it("c26 todo junto, y el contrato lo acepta", () => {
    const consulta = consultaDe(TODO);
    expect(consulta).toEqual({
      from: "2026-12",
      to: "2026-12",
      kind: ["expense", "balance_adjustment", "closing_adjustment"],
      holder: PERSONA,
      accountId: CUENTA,
      categoryId: CATEGORIA,
      subcategoryId: SUB,
      includeVoided: "false",
    });
    expect(ConsultaMovimientos.safeParse(consulta).success).toBe(true);
  });
  it("c26 sin filtros no va ningún parámetro (tampoco includeVoided)", () => {
    expect(consultaDe(SIN_FILTROS)).toEqual({});
  });
  it("c26 la compartida y los demás tipos", () => {
    expect(
      consultaDe({
        ...SIN_FILTROS,
        titular: "compartida",
        tipos: ["ingreso", "transferencia", "reembolso"],
      }),
    ).toEqual({ holder: "shared", kind: ["income", "transfer", "refund"] });
    expect(consultaDe({ ...SIN_FILTROS, tipos: ["ajuste"] })).toEqual({
      kind: ["balance_adjustment", "closing_adjustment"],
    });
  });
});

describe("F6-03b c33 los meses de «Otro mes»", () => {
  it("c33 del actual al de la apertura más antigua, sin huecos y cruzando el año", () => {
    expect(mesesOfrecidos("2027-02", ["2026-12-31", "2026-11-05", "2027-01-01"])).toEqual([
      "2027-02",
      "2027-01",
      "2026-12",
      "2026-11",
    ]);
  });
  it("c33 sin cuentas, o con todas abiertas este mes, solo el actual", () => {
    expect(mesesOfrecidos("2026-12", [])).toEqual(["2026-12"]);
    expect(mesesOfrecidos("2026-12", ["2026-12-01"])).toEqual(["2026-12"]);
  });
  it("c33 con el reloj del teléfono atrasado, el actual y nada más", () => {
    expect(mesesOfrecidos("2026-10", ["2026-12-01"])).toEqual(["2026-10"]);
  });
});

describe("F6-03b c30, c32 y c34 los chips", () => {
  const nombres = {
    cuentas: [
      {
        id: CUENTA,
        name: "Nequi",
        holder: { kind: "member" as const, profileId: PERSONA, displayName: "Ana" },
      },
    ],
    titulares: [
      { kind: "member" as const, profileId: PERSONA, displayName: "Ana" },
      { kind: "shared" as const },
    ],
    categorias: [
      {
        id: CATEGORIA,
        name: "Mercado",
        subcategories: [{ id: SUB, name: "Aseo", archived: false, version: 1 }],
      },
    ],
  };
  const textos = (f: Filtros, n = {}) => chipsDe(f, n).map((c) => c.nombre);

  it("c30 cada filtro con su nombre", () => {
    expect(textos(TODO, nombres)).toEqual([
      "Diciembre 2026",
      "Gasto",
      "Ajuste",
      "Ana",
      "Nequi (Ana)",
      "Mercado",
      "Aseo",
      "Sin anulados",
    ]);
    expect(textos({ ...SIN_FILTROS, titular: "compartida" })).toEqual(["Compartida"]);
    expect(textos(SIN_FILTROS, nombres)).toEqual([]);
  });
  it("c30 quitar uno deja los demás; quitar la categoría quita la subcategoría", () => {
    const sin = (nombre: string) => chipsDe(TODO, nombres).find((c) => c.nombre === nombre)?.sin;
    expect(sin("Diciembre 2026")).toEqual({ ...TODO, mes: null });
    expect(sin("Gasto")).toEqual({ ...TODO, tipos: ["ajuste"] });
    expect(sin("Ana")).toEqual({ ...TODO, titular: null });
    expect(sin("Nequi (Ana)")).toEqual({ ...TODO, cuenta: null });
    expect(sin("Aseo")).toEqual({ ...TODO, subcategoria: null });
    expect(sin("Mercado")).toEqual({ ...TODO, categoria: null, subcategoria: null });
    expect(sin("Sin anulados")).toEqual({ ...TODO, sinAnulados: false });
  });
  it("c34 sin nombre conocido: «Titular», «Cuenta», «Categoría»", () => {
    const f: Filtros = { ...TODO, mes: null, tipos: [], sinAnulados: false };
    expect(textos(f)).toEqual(["Titular", "Cuenta", "Categoría", "Subcategoría"]);
    expect(textos(f, { cuentas: [], titulares: [], categorias: [] })).toEqual([
      "Titular",
      "Cuenta",
      "Categoría",
      "Subcategoría",
    ]);
  });
  it("c32 cambiar de categoría borra la subcategoría; elegir la misma, no", () => {
    expect(elegirCategoria(TODO, id(5))).toEqual({
      ...TODO,
      categoria: id(5),
      subcategoria: null,
    });
    expect(elegirCategoria(TODO, null)).toEqual({ ...TODO, categoria: null, subcategoria: null });
    expect(elegirCategoria(TODO, CATEGORIA)).toEqual(TODO);
  });
});
