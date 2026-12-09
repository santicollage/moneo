/**
 * F5-06a · La gemela pura de E-46 (`estadisticas`) y sus reglas de rango (D1). Casos 19 (los ejemplos de los casos 5, 7, 12 y
 * 14) y la parte pura del 3. Títulos con su origen: `RN-24 [c19] …`.
 */
import { describe, expect, it } from "vitest";
import type { EstadoEspacio, MovimientoEspacio } from "../espacio/estado";
import {
  armarPorTitular,
  estadisticas,
  periodosDelRango,
  primerDiaDelMesSiguiente,
  resolverRango,
  type CatalogoEstadisticas,
  type FiltrosEstadisticas,
} from "./index";

const ANA = { kind: "member", profileId: "ana" } as const;
const BETO = { kind: "member", profileId: "beto" } as const;
const COMPARTIDA = { kind: "shared" } as const;

const cuenta = (id: string, holder: EstadoEspacio["cuentas"][number]["holder"]) => ({
  id,
  holder,
  openedOn: "2026-01-01",
  openingBalanceCents: 0n,
  archived: false,
  deleted: false,
});

let n = 0;
const mov = (
  m: Partial<MovimientoEspacio> & Pick<MovimientoEspacio, "kind" | "amountCents">,
): MovimientoEspacio => ({
  id: `m${++n}`,
  direction:
    m.kind === "income"
      ? "inflow"
      : m.kind === "expense" || m.kind === "refund"
        ? m.kind === "refund"
          ? "inflow"
          : "outflow"
        : null,
  accountId: "nequi",
  counterAccountId: null,
  categoryId: null,
  subcategoryId: null,
  occurredOn: "2026-10-15",
  voided: false,
  version: 1,
  ...m,
});

const estado = (
  movimientos: MovimientoEspacio[],
  extra: Partial<EstadoEspacio> = {},
): EstadoEspacio => ({
  hoy: "2026-11-20",
  miembros: ["ana", "beto"],
  cuentas: [
    cuenta("nequi", ANA),
    cuenta("banco", BETO),
    cuenta("conjunta", COMPARTIDA),
    cuenta("nueva", ANA),
  ],
  categorias: [
    { id: "mercado", archived: false, subcategorias: [{ id: "proteina", archived: false }] },
    { id: "gatos", archived: false, subcategorias: [] },
    { id: "ropa", archived: false, subcategorias: [] },
    { id: "sinmov", archived: false, subcategorias: [] },
  ],
  movimientos,
  asignaciones: [],
  ...extra,
});

const catalogo: CatalogoEstadisticas = {
  categorias: [
    { id: "mercado", name: "Mercado", nameKey: "mercado", group: "needs" },
    { id: "gatos", name: "Gatos", nameKey: "gatos", group: "needs" },
    { id: "ropa", name: "Ropa", nameKey: "ropa", group: "wants" },
    { id: "sinmov", name: "Sin movimientos", nameKey: "sin movimientos", group: "savings" },
  ],
  nombres: { ana: "Ana", beto: "Beto", ex: "Ex" },
};
const OCT = { from: "2026-10", to: "2026-10" };
const pesos = (p: number) => BigInt(p) * 100n;
const gasto = (p: number, categoryId: string, extra: Partial<MovimientoEspacio> = {}) =>
  mov({ kind: "expense", amountCents: pesos(p), categoryId, ...extra });
const calcular = (
  movs: MovimientoEspacio[],
  filtros: FiltrosEstadisticas = {},
  rango = OCT,
  e?: Partial<EstadoEspacio>,
) => estadisticas(estado(movs, e), filtros, rango, catalogo);

describe("RN-24 [c19] el ejemplo completo del caso 5, por la gemela", () => {
  const historia = [
    mov({ kind: "income", amountCents: pesos(1000), direction: "inflow" }),
    gasto(300, "mercado"),
    gasto(200, "gatos", { accountId: "banco" }),
    mov({ kind: "refund", amountCents: pesos(50), categoryId: "mercado", direction: "inflow" }),
    mov({
      kind: "transfer",
      amountCents: pesos(400),
      accountId: "nequi",
      counterAccountId: "conjunta",
      direction: null,
    }),
    mov({ kind: "balance_adjustment", amountCents: pesos(20), direction: "inflow" }),
    mov({ kind: "balance_adjustment", amountCents: pesos(30), direction: "outflow" }),
  ];
  it("income 1000, expenses 450, discrepancy −10; Mercado 250 y Gatos 200 (en ese orden); el saldo inicial no cuenta", () => {
    const r = calcular(historia, {}, OCT, {
      cuentas: [
        { ...cuenta("nueva", ANA), openingBalanceCents: pesos(800) },
        cuenta("nequi", ANA),
        cuenta("banco", BETO),
        cuenta("conjunta", COMPARTIDA),
      ],
    });
    expect(r.totals).toEqual({
      incomeCents: pesos(1000),
      expensesCents: pesos(450),
      discrepancyCents: -pesos(10),
    });
    expect(r.byCategory.map((c) => [c.categoryId, c.expensesCents])).toEqual([
      ["mercado", pesos(250)],
      ["gatos", pesos(200)],
    ]);
    expect(r.range).toEqual(OCT);
  });
  it("un movimiento anulado, o de una cuenta borrada, no cuenta; una cuenta archivada sí (ADR-006, UC-21 A2)", () => {
    const r = calcular(
      [
        gasto(100, "mercado", { voided: true }),
        gasto(70, "mercado", { accountId: "vieja" }),
        gasto(30, "mercado", { accountId: "archivada" }),
      ],
      {},
      OCT,
      {
        cuentas: [
          cuenta("nequi", ANA),
          { ...cuenta("vieja", ANA), deleted: true },
          { ...cuenta("archivada", ANA), archived: true },
        ],
      },
    );
    expect(r.totals.expensesCents).toBe(pesos(30));
  });
});

describe("RN-09 [c19] un reembolso mayor que los gastos deja la categoría en negativo, en su grupo y en su titular", () => {
  it("Ropa sin gastos y un reembolso de 100 → −100 en la categoría, en wants, en Ana y en el total", () => {
    const r = calcular([
      mov({ kind: "refund", amountCents: pesos(100), categoryId: "ropa", direction: "inflow" }),
    ]);
    expect(r.totals.expensesCents).toBe(-pesos(100));
    expect(r.byCategory).toEqual([
      {
        categoryId: "ropa",
        name: "Ropa",
        group: "wants",
        archived: false,
        expensesCents: -pesos(100),
      },
    ]);
    expect(r.byGroup.find((g) => g.group === "wants")?.expensesCents).toBe(-pesos(100));
    expect(
      r.byHolder.find((h) => h.holder.kind === "member" && h.holder.profileId === "ana")
        ?.expensesCents,
    ).toBe(-pesos(100));
  });
});

describe("D4 [c19] los titulares: el gasto va al titular de la cuenta, la compartida entera a «compartida»", () => {
  it("100 en Nequi (de Ana) y 90 en Conjunta → Ana 100, Beto 0, compartida 90, en ese orden", () => {
    const r = calcular([gasto(100, "mercado"), gasto(90, "mercado", { accountId: "conjunta" })]);
    expect(r.byHolder).toEqual([
      {
        holder: { kind: "member", profileId: "ana", displayName: "Ana" },
        expensesCents: pesos(100),
      },
      { holder: { kind: "member", profileId: "beto", displayName: "Beto" }, expensesCents: 0n },
      { holder: { kind: "shared" }, expensesCents: pesos(90) },
    ]);
  });
  it("un titular con la membresía terminada que tiene gastos sale después de los activos; sin gastos no sale", () => {
    const e: Partial<EstadoEspacio> = {
      miembros: ["ana"],
      cuentas: [
        cuenta("nequi", ANA),
        cuenta("deex", { kind: "member", profileId: "ex" }),
        cuenta("conjunta", COMPARTIDA),
      ],
    };
    const con = calcular([gasto(40, "mercado", { accountId: "deex" })], {}, OCT, e);
    expect(
      con.byHolder.map((h) => (h.holder.kind === "member" ? h.holder.profileId : "shared")),
    ).toEqual(["ana", "shared", "ex"]);
    expect(con.byHolder.reduce((s, h) => s + h.expensesCents, 0n)).toBe(con.totals.expensesCents);
    const sin = calcular([gasto(40, "mercado")], {}, OCT, e);
    expect(sin.byHolder).toHaveLength(2);
  });
  it("armarPorTitular: miembros por nombre, compartida al final, inactivos por nombre", () => {
    const r = armarPorTitular(
      [
        { profileId: "b", displayName: "Zoe" },
        { profileId: "a", displayName: "Ana" },
      ],
      { a: "Ana", b: "Zoe", x: "Yeni", y: "Ximena" },
      [
        { holder: { kind: "member", profileId: "x" }, expensesCents: 1n },
        { holder: { kind: "member", profileId: "y" }, expensesCents: 2n },
      ],
    );
    expect(r.map((e) => (e.holder.kind === "member" ? e.holder.displayName : "shared"))).toEqual([
      "Ana",
      "Zoe",
      "shared",
      "Ximena",
      "Yeni",
    ]);
  });
});

describe("D2 [c19] las categorías: las que netean 0 aparecen, las sin movimientos no; orden por gasto, nombre e id", () => {
  it("un gasto de 50 y un reembolso de 50 → «0.00»; Sin movimientos no aparece; empate por name_key", () => {
    const r = calcular([
      gasto(50, "ropa"),
      mov({ kind: "refund", amountCents: pesos(50), categoryId: "ropa", direction: "inflow" }),
      gasto(80, "mercado"),
      gasto(80, "gatos"),
    ]);
    expect(r.byCategory.map((c) => [c.categoryId, c.expensesCents])).toEqual([
      ["gatos", pesos(80)],
      ["mercado", pesos(80)],
      ["ropa", 0n],
    ]);
  });
});

describe("D3 / RN-22 [c19] los 4 grupos siempre, en orden fijo, con el grupo ACTUAL", () => {
  it("solo gastos en needs → 4 entradas en el orden fijo", () => {
    const r = calcular([gasto(10, "mercado")]);
    expect(r.byGroup).toEqual([
      { group: "needs", expensesCents: pesos(10) },
      { group: "wants", expensesCents: 0n },
      { group: "savings", expensesCents: 0n },
      { group: "investment", expensesCents: 0n },
    ]);
  });
});

describe("D5 / D6 / D7 [c19] filtros, EN-30 y tendencia", () => {
  const historia = [
    mov({ kind: "income", amountCents: pesos(500), direction: "inflow" }),
    gasto(100, "mercado", { subcategoryId: "proteina" }),
    gasto(60, "gatos", { accountId: "banco" }),
    mov({ kind: "balance_adjustment", amountCents: pesos(5), direction: "inflow" }),
  ];
  it("con group, categoryId o subcategoryId, income y discrepancy son null; con accountId u holder se calculan", () => {
    for (const f of [
      { group: "needs" },
      { categoryId: "mercado" },
      { subcategoryId: "proteina" },
    ] as const) {
      const t = calcular(historia, f).totals;
      expect([t.incomeCents, t.discrepancyCents]).toEqual([null, null]);
    }
    expect(calcular(historia, { accountId: "nequi" }).totals).toEqual({
      incomeCents: pesos(500),
      expensesCents: pesos(100),
      discrepancyCents: pesos(5),
    });
    expect(calcular(historia, { holder: "beto" }).totals).toEqual({
      incomeCents: 0n,
      expensesCents: pesos(60),
      discrepancyCents: 0n,
    });
  });
  it("un id ajeno o inventado da todo en 0 y sin error; una subcategoría de otra categoría, vacío", () => {
    for (const f of [
      { accountId: "zzz" },
      { categoryId: "zzz" },
      { subcategoryId: "zzz" },
      { holder: "zzz" },
    ] as const) {
      const r = calcular(historia, f);
      expect(r.totals.expensesCents).toBe(0n);
      expect(r.byCategory).toEqual([]);
    }
    expect(
      calcular(historia, { categoryId: "gatos", subcategoryId: "proteina" }).byCategory,
    ).toEqual([]);
  });
  it("trend: sin trendCategoryId es null; con él, un periodo del rango, ascendente, con 0 donde no hay datos, y respeta los demás filtros", () => {
    expect(calcular(historia).trend).toBeNull();
    const gastos = [
      gasto(10, "mercado", { occurredOn: "2026-07-03" }),
      gasto(20, "mercado", { occurredOn: "2026-10-30", accountId: "banco" }),
    ];
    const rango = { from: "2026-06", to: "2026-11" };
    const r = calcular(gastos, { trendCategoryId: "mercado" }, rango);
    expect(r.trend?.series.map((s) => [s.period, s.expensesCents])).toEqual([
      ["2026-06", 0n],
      ["2026-07", pesos(10)],
      ["2026-08", 0n],
      ["2026-09", 0n],
      ["2026-10", pesos(20)],
      ["2026-11", 0n],
    ]);
    const deBeto = calcular(gastos, { trendCategoryId: "mercado", holder: "beto" }, rango);
    expect(deBeto.trend?.series.map((s) => s.expensesCents)).toEqual([
      0n,
      0n,
      0n,
      0n,
      pesos(20),
      0n,
    ]);
    const otra = calcular(gastos, { trendCategoryId: "mercado", categoryId: "gatos" }, rango);
    expect(otra.trend?.series).toHaveLength(6);
    expect(otra.trend?.series.every((s) => s.expensesCents === 0n)).toBe(true);
    expect(calcular(gastos, { trendCategoryId: "inventada" }, rango).trend?.series).toHaveLength(6);
  });
  it("bordes del mes: el 31 de octubre y el 1 de noviembre", () => {
    const g = [
      gasto(1, "mercado", { occurredOn: "2026-10-31" }),
      gasto(2, "mercado", { occurredOn: "2026-11-01" }),
    ];
    expect(calcular(g, {}, OCT).totals.expensesCents).toBe(pesos(1));
    expect(calcular(g, {}, { from: "2026-10", to: "2026-11" }).totals.expensesCents).toBe(pesos(3));
  });
  it("una transferencia que toca la cuenta del filtro no cuenta", () => {
    const t = mov({
      kind: "transfer",
      amountCents: pesos(400),
      accountId: "nequi",
      counterAccountId: "conjunta",
      direction: null,
    });
    expect(calcular([t], { accountId: "conjunta" }).totals).toEqual({
      incomeCents: 0n,
      expensesCents: 0n,
      discrepancyCents: 0n,
    });
  });
});

describe("D1 [c3] el rango efectivo, los 422 y los periodos (parte pura)", () => {
  const HOY = "2026-11-20";
  const ok = (from: string | undefined, to: string | undefined) => {
    const r = resolverRango(from, to, HOY);
    if (!r.ok) throw new Error(`se esperaba un rango, llegó ${r.error}`);
    return r.rango;
  };
  const error = (from: string | undefined, to: string | undefined) => {
    const r = resolverRango(from, to, HOY);
    return r.ok ? null : r.error;
  };
  it("sin from ni to es el periodo actual; solo from, hasta el actual; solo to, from = to", () => {
    expect(ok(undefined, undefined)).toEqual({ from: "2026-11", to: "2026-11" });
    expect(ok("2026-01", undefined)).toEqual({ from: "2026-01", to: "2026-11" });
    expect(ok(undefined, "2026-10")).toEqual({ from: "2026-10", to: "2026-10" });
  });
  it("24 periodos pasan y 25 son range_too_large; el futuro y antes de 2000-01 son period_out_of_range, que gana al tamaño", () => {
    expect(ok("2024-12", "2026-11")).toEqual({ from: "2024-12", to: "2026-11" });
    expect(error("2024-11", "2026-11")).toBe("range_too_large");
    expect(error(undefined, "2026-12")).toBe("period_out_of_range");
    expect(error("1999-12", "2000-03")).toBe("period_out_of_range");
    expect(error("2000-01", "2000-01")).toBeNull();
    expect(error("1999-01", "2026-11")).toBe("period_out_of_range");
  });
  it("periodosDelRango cruza el año y es inclusivo", () => {
    expect(periodosDelRango({ from: "2026-11", to: "2027-02" })).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
    expect(periodosDelRango({ from: "2026-05", to: "2026-05" })).toEqual(["2026-05"]);
    expect(periodosDelRango({ from: "2024-12", to: "2026-11" })).toHaveLength(24);
  });
});

describe("D2 [c19] el orden de las categorías y las defensas de la gemela", () => {
  it("empate de gasto y de name_key → por id; el nombre y el grupo salen del catálogo, archived del estado", () => {
    const cat = (id: string) => ({
      id,
      name: id.toUpperCase(),
      nameKey: "igual",
      group: "wants" as const,
    });
    const e = estado([gasto(10, "b"), gasto(10, "a"), gasto(10, "c")], {
      categorias: [
        { id: "a", archived: false, subcategorias: [] },
        { id: "b", archived: true, subcategorias: [] },
      ],
    });
    const r = estadisticas(e, {}, OCT, { ...catalogo, categorias: [cat("a"), cat("b"), cat("c")] });
    expect(r.byCategory.map((c) => [c.categoryId, c.archived])).toEqual([
      ["a", false],
      ["b", true],
      ["c", false],
    ]);
  });

  it("una categoría que el catálogo no conoce es un error de uso; un gasto sin categoría cuenta en el total y en el titular, no en categorías ni grupos", () => {
    expect(() => calcular([gasto(1, "desconocida")])).toThrow(/catálogo/);
    const sinCategoria = mov({ kind: "expense", amountCents: pesos(5), categoryId: null });
    const r = calcular([sinCategoria]);
    expect(r.totals.expensesCents).toBe(pesos(5));
    expect(r.byCategory).toEqual([]);
    expect(r.byGroup.every((g) => g.expensesCents === 0n)).toBe(true);
  });

  it("un movimiento de una cuenta que no existe, o con una contracuenta borrada o desconocida, no cuenta; un titular sin nombre sale con nombre vacío", () => {
    const e: Partial<EstadoEspacio> = {
      cuentas: [cuenta("nequi", ANA), { ...cuenta("vieja", ANA), deleted: true }],
      miembros: ["ana", "sinnombre"],
    };
    const conContra = (contra: string) => gasto(7, "mercado", { counterAccountId: contra });
    const r = calcular(
      [
        gasto(1, "mercado", { accountId: "fantasma" }),
        conContra("vieja"),
        conContra("fantasma"),
        gasto(3, "mercado"),
      ],
      {},
      OCT,
      e,
    );
    expect(r.totals.expensesCents).toBe(pesos(3));
    expect(
      r.byHolder.map((h) => (h.holder.kind === "member" ? h.holder.displayName : "shared")),
    ).toEqual(["", "Ana", "shared"]);
  });

  it("un movimiento fuera del rango por años distintos y un filtro de grupo sobre un gasto sin categoría no cuentan", () => {
    const r = calcular(
      [
        gasto(9, "mercado", { occurredOn: "2025-10-15" }),
        mov({ kind: "expense", amountCents: pesos(5), categoryId: null }),
      ],
      { group: "needs" },
    );
    expect(r.totals.expensesCents).toBe(0n);
  });
});

describe("D1 [c3] primerDiaDelMesSiguiente", () => {
  it("el mes que sigue, con el cambio de año en diciembre", () => {
    expect(primerDiaDelMesSiguiente("2026-10")).toBe("2026-11-01");
    expect(primerDiaDelMesSiguiente("2026-12")).toBe("2027-01-01");
    expect(primerDiaDelMesSiguiente("2026-01")).toBe("2026-02-01");
  });
});
