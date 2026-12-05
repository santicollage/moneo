/**
 * F5-05a · el plan de un periodo en el dominio (D-c): `armarGrupos` y la gemela `planDelPeriodo` (casos 5 a 7, 9 a 13 y 19 en su
 * parte pura). Cada número sale de `Claude outputs/F5-05a/casos.md`, en centavos (pesos × 100). La gemela calcula por su cuenta
 * desde asignaciones, movimientos, cuentas y categorías: no llama a nada de `src/server`.
 */
import { describe, expect, it } from "vitest";
import {
  GRUPOS,
  armarGrupos,
  planDelPeriodo,
  type CifrasCategoria,
  type EntradaPlan,
} from "./plan";

const p = (pesos: number): bigint => BigInt(Math.round(pesos * 100));

const OCT = "2026-10-01";
const NOV = "2026-11-01";
const SEP = "2026-09-01";

type Cat = EntradaPlan["categorias"][number];
const cat = (id: string, name: string, group: Cat["group"] = "needs", archived = false): Cat => ({
  id,
  name,
  nameKey: name.toLowerCase(),
  group,
  archived,
});
const asig = (categoryId: string, periodo: string, pesos: number, version = 1) => ({
  categoryId,
  periodo,
  centavos: p(pesos),
  version,
});
const mov = (
  kind: "income" | "expense" | "refund",
  pesos: number,
  occurredOn: string,
  o: Partial<EntradaPlan["movimientos"][number]> = {},
): EntradaPlan["movimientos"][number] => ({
  kind,
  direction: kind === "expense" ? "outflow" : "inflow",
  amountCents: p(pesos),
  accountId: "cta",
  counterAccountId: null,
  categoryId: null,
  occurredOn,
  voided: false,
  ...o,
});
const base = (o: Partial<EntradaPlan>): EntradaPlan => ({
  categorias: [],
  cuentas: [{ id: "cta", openingBalanceCents: 0n, deleted: false }],
  asignaciones: [],
  movimientos: [],
  ...o,
});

describe("armarGrupos (D7c, D7e)", () => {
  const cifra = (o: Partial<CifrasCategoria> & { id: string; name: string }): CifrasCategoria => ({
    nameKey: o.name.toLowerCase(),
    group: "needs",
    archived: false,
    allocated: 0n,
    spent: 0n,
    available: 0n,
    allocationVersion: null,
    ...o,
  });

  it("D7c [c11]: sin categorías salen los 4 grupos, en el orden fijo, con sumas 0", () => {
    const r = armarGrupos([]);
    expect(r.grupos.map((g) => g.group)).toEqual(["needs", "wants", "savings", "investment"]);
    expect([...GRUPOS]).toEqual(["needs", "wants", "savings", "investment"]);
    for (const g of r.grupos) {
      expect(g.categories).toEqual([]);
      expect([g.allocated, g.spent, g.available]).toEqual([0n, 0n, 0n]);
    }
    expect(r.overspentCount).toBe(0);
    expect(r.sumaDisponibles).toBe(0n);
  });

  it("D7c [c11]: las categorías de cada grupo salen en el orden en que llegan y las sumas del grupo son las de sus categorías visibles", () => {
    const r = armarGrupos([
      cifra({ id: "a", name: "Alfa", allocated: p(20), spent: p(5), available: p(15) }),
      cifra({ id: "z", name: "Zeta", allocated: p(10), spent: p(4), available: p(6) }),
      cifra({ id: "w", name: "Ocio", group: "wants", allocated: p(1), available: p(1) }),
    ]);
    const needs = r.grupos[0]!;
    expect(needs.categories.map((c) => c.id)).toEqual(["a", "z"]);
    expect([needs.allocated, needs.spent, needs.available]).toEqual([p(30), p(9), p(21)]);
    expect(r.grupos[1]!.categories.map((c) => c.id)).toEqual(["w"]);
    expect(r.grupos[2]!.categories).toEqual([]);
  });

  it("D-a: carryover = D − A + G y funds = carryover + A, con la identidad de RN-04", () => {
    const [c] = armarGrupos([
      cifra({ id: "m", name: "Mercado", allocated: p(600), spent: p(0), available: p(750) }),
    ]).grupos[0]!.categories;
    expect(c).toMatchObject({ carryover: p(150), funds: p(750), status: "normal" });
    const [g] = armarGrupos([
      cifra({ id: "g", name: "Gatos", allocated: p(100), spent: p(0), available: p(70) }),
    ]).grupos[0]!.categories;
    expect(g).toMatchObject({ carryover: p(-30), funds: p(70), status: "normal" });
  });

  it("EN-12 [c12] y D7e: una archivada solo se muestra con A, G o D distintos de 0; overspentCount cuenta las visibles, archivadas incluidas", () => {
    const r = armarGrupos([
      cifra({ id: "v", name: "Viajes", archived: true }),
      cifra({ id: "c1", name: "Cine1", archived: true, available: p(70) }),
      cifra({ id: "c2", name: "Cine2", archived: true, allocated: p(-70) }),
      cifra({ id: "c3", name: "Cine3", archived: true, spent: p(5), available: p(-5) }),
      cifra({ id: "act", name: "Activa", available: p(-1) }),
    ]);
    expect(r.grupos[0]!.categories.map((c) => c.id)).toEqual(["c1", "c2", "c3", "act"]);
    expect(r.overspentCount).toBe(2);
    // La oculta (todo en 0) no cuenta en lo visible, pero sí en la suma de todas: ΣD = 70 − 5 − 1.
    expect(r.sumaDisponibles).toBe(p(64));
  });

  it("EN-12 [c12]: una archivada con A 0, D 0 y solo G distinto de 0 (G 100 con arrastre 100) SÍ se muestra", () => {
    const r = armarGrupos([
      cifra({ id: "x", name: "Solo gasto", archived: true, spent: p(100), available: 0n }),
    ]);
    expect(r.grupos[0]!.categories.map((c) => c.id)).toEqual(["x"]);
    expect(r.grupos[0]!.categories[0]).toMatchObject({
      carryover: p(100),
      funds: p(100),
      status: "fully_spent",
    });
  });

  // F5-05b (P1, caso 46b): el orden lo decide el SQL de `leerCifrasDelPlan` (`ORDER BY name_key, id` con la colación de la
  // base, el mismo de E-32). Esta prueba reemplaza a la de F5-05a (e98e4dc), que fijaba el orden por unidades de código en JS.
  it("D7c [c46b]: armarGrupos NO reordena: conserva el orden de entrada dentro de cada grupo, aunque no sea el de name_key ni el de id", () => {
    const r = armarGrupos([
      cifra({ id: "a", name: "Zapatos", nameKey: "zapatos" }),
      cifra({ id: "z", name: "Árbol", nameKey: "árbol" }),
      cifra({ id: "m", name: "mesa", nameKey: "mesa" }),
      cifra({ id: "w2", name: "Ocio B", group: "wants", nameKey: "ocio b" }),
      cifra({ id: "w1", name: "Ocio A", group: "wants", nameKey: "ocio a" }),
    ]);
    expect(r.grupos[0]!.categories.map((c) => c.id)).toEqual(["a", "z", "m"]);
    expect(r.grupos[1]!.categories.map((c) => c.id)).toEqual(["w2", "w1"]);
  });

  it("D7a [c13]: una activa sin nada se muestra en todo periodo, con todo en 0 y allocationVersion null", () => {
    const [c] = armarGrupos([cifra({ id: "n", name: "Nueva" })]).grupos[0]!.categories;
    expect(c).toMatchObject({
      archived: false,
      carryover: 0n,
      allocated: 0n,
      spent: 0n,
      available: 0n,
      funds: 0n,
      status: "no_funds",
      allocationVersion: null,
    });
  });
});

describe("planDelPeriodo · la gemela pura", () => {
  const MERCADO = "mercado";
  const GATOS = "gatos";

  it("RN-04 [c5]: Mercado A(oct) 600, G(oct) 450, A(nov) 600; Gatos A(oct) 100, G(oct) 130, A(nov) 100", () => {
    const e = base({
      categorias: [cat(MERCADO, "Mercado"), cat(GATOS, "Gatos")],
      asignaciones: [
        asig(MERCADO, OCT, 600),
        asig(MERCADO, NOV, 600, 3),
        asig(GATOS, OCT, 100),
        asig(GATOS, NOV, 100),
      ],
      movimientos: [
        mov("expense", 450, "2026-10-12", { categoryId: MERCADO }),
        mov("expense", 130, "2026-10-20", { categoryId: GATOS }),
      ],
    });
    const nov = planDelPeriodo(e, NOV).grupos[0]!.categories;
    expect(nov.find((c) => c.id === MERCADO)).toMatchObject({
      carryover: p(150),
      allocated: p(600),
      spent: 0n,
      available: p(750),
      funds: p(750),
      status: "normal",
      allocationVersion: 3,
    });
    expect(nov.find((c) => c.id === GATOS)).toMatchObject({ carryover: p(-30), available: p(70) });
    const oct = planDelPeriodo(e, OCT).grupos[0]!.categories;
    expect(oct.find((c) => c.id === MERCADO)).toMatchObject({
      carryover: 0n,
      available: p(150),
    });
    expect(oct.find((c) => c.id === GATOS)).toMatchObject({
      available: p(-30),
      status: "overspent",
    });
    expect(planDelPeriodo(e, OCT).overspentCount).toBe(1);
    expect(planDelPeriodo(e, NOV).overspentCount).toBe(0);
  });

  it("RN-03 [c7]: ingresos 1.000 + 1.000 y asignado 600 (oct) + 1.200 (nov) → PA 200: E − Σ de TODAS las asignaciones, el mismo en cualquier periodo", () => {
    const e = base({
      categorias: [cat(MERCADO, "Mercado")],
      asignaciones: [asig(MERCADO, OCT, 600), asig(MERCADO, NOV, 1200)],
      movimientos: [mov("income", 1000, "2026-10-01"), mov("income", 1000, "2026-11-01")],
    });
    expect(planDelPeriodo(e, OCT).porAsignar).toBe(p(200));
    expect(planDelPeriodo(e, NOV).porAsignar).toBe(p(200));
    // Una celda de un periodo posterior al consultado también resta (PA es el acumulado del espacio).
    expect(planDelPeriodo(e, SEP).porAsignar).toBe(p(200));
  });

  it("E: aperturas de cuentas no borradas + ingresos + ajustes con signo; sin anulados; un ingreso anulado no suma", () => {
    const e = base({
      categorias: [],
      cuentas: [
        { id: "cta", openingBalanceCents: p(100), deleted: false },
        { id: "borrada", openingBalanceCents: p(999), deleted: true },
      ],
      movimientos: [
        mov("income", 50, "2026-10-01"),
        mov("income", 70, "2026-10-02", { voided: true }),
        { ...mov("income", 30, "2026-10-03"), kind: "balance_adjustment", direction: "outflow" },
        { ...mov("income", 5, "2026-10-04"), kind: "closing_adjustment", direction: "inflow" },
      ],
    });
    // 100 + 50 − 30 + 5
    expect(planDelPeriodo(e, OCT).porAsignar).toBe(p(125));
  });

  it("ADR-006 [c19]: anulados, cuentas borradas y contracuentas borradas no cuentan; el reembolso resta; el límite es el último día del mes", () => {
    const e = base({
      categorias: [cat(MERCADO, "Mercado")],
      cuentas: [
        { id: "cta", openingBalanceCents: 0n, deleted: false },
        { id: "borrada", openingBalanceCents: 0n, deleted: true },
      ],
      asignaciones: [asig(MERCADO, OCT, 1000)],
      movimientos: [
        mov("expense", 100, "2026-10-31", { categoryId: MERCADO }),
        mov("expense", 40, "2026-10-05", { categoryId: MERCADO, voided: true }),
        mov("expense", 60, "2026-10-06", { categoryId: MERCADO, accountId: "borrada" }),
        mov("expense", 70, "2026-10-07", { categoryId: MERCADO, counterAccountId: "borrada" }),
        mov("refund", 25, "2026-10-08", { categoryId: MERCADO }),
        mov("expense", 999, "2026-11-01", { categoryId: MERCADO }),
      ],
    });
    const oct = planDelPeriodo(e, OCT).grupos[0]!.categories[0]!;
    expect([oct.spent, oct.available]).toEqual([p(75), p(925)]);
    const nov = planDelPeriodo(e, NOV).grupos[0]!.categories[0]!;
    expect([nov.carryover, nov.spent, nov.available]).toEqual([p(925), p(999), p(-74)]);
    expect(nov.status).toBe("overspent");
  });

  it("EN-12 [c12]: Viajes (A 100, G 100 en sep) y Cine (A 100, G 30 en sep; −70 en nov), archivadas: sep las dos, oct solo Cine, nov Cine", () => {
    const VIAJES = "viajes";
    const CINE = "cine";
    const e = base({
      categorias: [
        cat(VIAJES, "Viajes", "wants", true),
        cat(CINE, "Cine", "wants", true),
        cat(MERCADO, "Mercado"),
      ],
      asignaciones: [
        asig(VIAJES, SEP, 100),
        asig(CINE, SEP, 100),
        asig(CINE, NOV, -70, 2),
        asig(MERCADO, OCT, 10),
      ],
      movimientos: [
        mov("expense", 100, "2026-09-10", { categoryId: VIAJES }),
        mov("expense", 30, "2026-09-11", { categoryId: CINE }),
      ],
    });
    const visibles = (periodo: string) =>
      planDelPeriodo(e, periodo)
        .grupos[1]!.categories.map((c) => c.id)
        .sort();
    expect(visibles(SEP)).toEqual([CINE, VIAJES]);
    expect(visibles(OCT)).toEqual([CINE]);
    expect(visibles(NOV)).toEqual([CINE]);
    const oct = planDelPeriodo(e, OCT).grupos[1]!;
    expect(oct.categories[0]).toMatchObject({
      carryover: p(70),
      allocated: 0n,
      spent: 0n,
      available: p(70),
    });
    expect([oct.allocated, oct.spent, oct.available]).toEqual([0n, 0n, p(70)]);
    const nov = planDelPeriodo(e, NOV).grupos[1]!;
    expect(nov.categories[0]).toMatchObject({
      allocated: p(-70),
      available: 0n,
      allocationVersion: 2,
    });
    expect([nov.allocated, nov.spent, nov.available]).toEqual([p(-70), 0n, 0n]);
    expect(planDelPeriodo(e, OCT).sumaDisponibles).toBe(p(80));
  });

  it("EN-12 [c12]: la gemela muestra una archivada con A 0 y D 0 en el periodo solo porque G ≠ 0 (arrastre 100, gasto 100)", () => {
    const e = base({
      categorias: [cat("x", "Solo gasto", "wants", true)],
      asignaciones: [asig("x", SEP, 100)],
      movimientos: [mov("expense", 100, "2026-10-10", { categoryId: "x" })],
    });
    const c = planDelPeriodo(e, OCT).grupos[1]!.categories;
    expect(c.map((x) => [x.id, x.carryover, x.allocated, x.spent, x.available])).toEqual([
      ["x", p(100), 0n, p(100), 0n],
    ]);
    // En noviembre ya no hay nada que mostrar: A 0, G 0, D 0.
    expect(planDelPeriodo(e, NOV).grupos[1]!.categories).toEqual([]);
  });

  it("D7a [c13]: una categoría activa aparece en un periodo anterior a todo, con ceros", () => {
    const e = base({ categorias: [cat("nueva", "Nueva")] });
    const c = planDelPeriodo(e, "2026-01-01").grupos[0]!.categories[0]!;
    expect(c).toMatchObject({ available: 0n, allocationVersion: null, archived: false });
  });
});
