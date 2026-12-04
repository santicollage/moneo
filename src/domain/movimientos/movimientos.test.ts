/**
 * F5-04a · dominio puro de los movimientos (casos U de `Claude outputs/F5-04a/casos.md`). Cada título
 * empieza por su origen y lleva el número de caso: `RN-08 [c10] …`.
 */
import { describe, expect, it } from "vitest";
import {
  fechaEnRango,
  mismoCuerpo,
  normalizarNota,
  periodoDe,
  primeraReferenciaInvalida,
  sentidoDe,
  titularDeCuenta,
  type CuerpoMovimiento,
  type EntradaReferencias,
  type FotoReferencias,
} from "./index";

describe("CT-06 / RN-07 / RN-09 [c3] el sentido lo da el kind, nunca el signo", () => {
  it.each([
    ["income", "inflow"],
    ["refund", "inflow"],
    ["expense", "outflow"],
    ["transfer", null],
  ] as const)("%s → %s", (kind, sentido) => {
    expect(sentidoDe(kind)).toBe(sentido);
  });
});

describe("[c4] nota: se recorta y lo vacío es null", () => {
  it.each([
    ["  mercado  ", "mercado"],
    ["mercado", "mercado"],
    ["", null],
    ["   ", null],
    ["\t\n ", null],
    ["  a b  ", "a b"],
  ])("%j → %j", (entrada, esperado) => {
    expect(normalizarNota(entrada)).toBe(esperado);
  });
});

describe("RN-15 [c23] el periodo sale de la fecha de Bogotá", () => {
  it("2026-10-31 es octubre y su primer día es 2026-10-01", () => {
    expect(periodoDe("2026-10-31")).toEqual({ mes: "2026-10", primerDia: "2026-10-01" });
  });
  it("2026-11-01 es noviembre", () => {
    expect(periodoDe("2026-11-01")).toEqual({ mes: "2026-11", primerDia: "2026-11-01" });
  });
  it("2027-01-15 cruza de año", () => {
    expect(periodoDe("2027-01-15")).toEqual({ mes: "2027-01", primerDia: "2027-01-01" });
  });
});

describe("RN-06 / RN-15 / M-20 [c17, c22, c23] fecha ≤ hoy y ≥ apertura de cada cuenta tocada", () => {
  const hoy = "2026-11-20";
  it("hoy mismo vale; mañana no", () => {
    expect(fechaEnRango("2026-11-20", hoy, ["2026-01-01"])).toBe(true);
    expect(fechaEnRango("2026-11-21", hoy, ["2026-01-01"])).toBe(false);
  });
  it("el día de la apertura vale; el anterior no", () => {
    expect(fechaEnRango("2026-10-15", hoy, ["2026-10-15"])).toBe(true);
    expect(fechaEnRango("2026-10-14", hoy, ["2026-10-15"])).toBe(false);
  });
  it("con dos aperturas manda la MÁS TARDÍA, esté en la primera o en la segunda posición", () => {
    expect(fechaEnRango("2026-11-05", hoy, ["2026-01-01", "2026-11-10"])).toBe(false);
    expect(fechaEnRango("2026-11-05", hoy, ["2026-11-10", "2026-01-01"])).toBe(false);
    expect(fechaEnRango("2026-11-10", hoy, ["2026-11-10", "2026-01-01"])).toBe(true);
  });
  it("sin aperturas solo cuenta el tope de hoy", () => {
    expect(fechaEnRango("2026-11-20", hoy, [])).toBe(true);
    expect(fechaEnRango("2026-11-21", hoy, [])).toBe(false);
  });
});

describe("A-4 [c24, c25, c28] mismo cuerpo contra la fila guardada", () => {
  const base: CuerpoMovimiento = {
    kind: "expense",
    amountCents: 20000n,
    accountId: "a1",
    counterAccountId: null,
    categoryId: "c1",
    subcategoryId: "s1",
    occurredOn: "2026-11-20",
    note: "mercado",
  };
  it("idéntico → igual", () => {
    expect(mismoCuerpo(base, { ...base })).toBe(true);
  });
  it.each([
    ["kind", { kind: "refund" }],
    ["monto", { amountCents: 20001n }],
    ["cuenta", { accountId: "a2" }],
    ["contracuenta", { counterAccountId: "a2" }],
    ["categoría", { categoryId: "c2" }],
    ["subcategoría", { subcategoryId: "s2" }],
    ["subcategoría ausente (null)", { subcategoryId: null }],
    ["fecha", { occurredOn: "2026-11-19" }],
    ["nota", { note: "otra" }],
    ["nota ausente (null)", { note: null }],
  ] as const)("cambia %s → distinto", (_campo, cambio) => {
    expect(mismoCuerpo(base, { ...base, ...cambio })).toBe(false);
    expect(mismoCuerpo({ ...base, ...cambio }, base)).toBe(false);
  });
  it("ausente = null: dos subcategorías null son iguales", () => {
    const sin = { ...base, subcategoryId: null, note: null };
    expect(mismoCuerpo(sin, { ...sin })).toBe(true);
  });
  it("compara los ids sin distinguir mayúsculas", () => {
    expect(mismoCuerpo(base, { ...base, accountId: "A1", categoryId: "C1" })).toBe(true);
  });
});

describe("A-10 / RN-08 / UC-18 [c10, c18, c20, c21] primera referencia inválida, en orden", () => {
  const cuentas = new Map([
    ["a1", { archived: false, openedOn: "2026-01-01" }],
    ["a2", { archived: false, openedOn: "2026-01-01" }],
    ["arch", { archived: true, openedOn: "2026-01-01" }],
  ]);
  const foto = (categoria: FotoReferencias["categoria"]): FotoReferencias => ({
    cuentas,
    categoria,
  });
  const mercado: FotoReferencias["categoria"] = {
    archived: false,
    subcategorias: new Map([
      ["s1", { archived: false }],
      ["sarch", { archived: true }],
    ]),
  };
  const gasto: EntradaReferencias = {
    kind: "expense",
    accountId: "a1",
    counterAccountId: null,
    categoryId: "c1",
    subcategoryId: null,
  };

  it("todo válido → null", () => {
    expect(primeraReferenciaInvalida(gasto, foto(mercado))).toBeNull();
    expect(primeraReferenciaInvalida({ ...gasto, subcategoryId: "s1" }, foto(mercado))).toBeNull();
  });
  it("ingreso: solo mira la cuenta", () => {
    const ingreso: EntradaReferencias = { ...gasto, kind: "income", categoryId: null };
    expect(primeraReferenciaInvalida(ingreso, foto(null))).toBeNull();
    expect(primeraReferenciaInvalida({ ...ingreso, accountId: "x" }, foto(null))).toBe("accountId");
  });
  it.each([
    ["inexistente", "x"],
    ["archivada", "arch"],
  ])("cuenta %s → accountId", (_n, id) => {
    expect(primeraReferenciaInvalida({ ...gasto, accountId: id }, foto(mercado))).toBe("accountId");
  });
  it("gasto y reembolso sin categoría en la foto → categoryId", () => {
    expect(primeraReferenciaInvalida(gasto, foto(null))).toBe("categoryId");
    expect(primeraReferenciaInvalida({ ...gasto, kind: "refund" }, foto(null))).toBe("categoryId");
  });
  it("categoría archivada → categoryId", () => {
    expect(primeraReferenciaInvalida(gasto, foto({ ...mercado!, archived: true }))).toBe(
      "categoryId",
    );
  });
  it("subcategoría archivada, de otra categoría o inexistente → subcategoryId", () => {
    for (const id of ["sarch", "de-otra", "x"]) {
      expect(primeraReferenciaInvalida({ ...gasto, subcategoryId: id }, foto(mercado))).toBe(
        "subcategoryId",
      );
    }
  });
  it("orden: cuenta, contracuenta, categoría, subcategoría", () => {
    const todo: EntradaReferencias = {
      kind: "expense",
      accountId: "x",
      counterAccountId: null,
      categoryId: "c1",
      subcategoryId: "x",
    };
    expect(primeraReferenciaInvalida(todo, foto(null))).toBe("accountId");
    expect(primeraReferenciaInvalida({ ...todo, accountId: "a1" }, foto(null))).toBe("categoryId");
    expect(primeraReferenciaInvalida({ ...todo, accountId: "a1" }, foto(mercado))).toBe(
      "subcategoryId",
    );
  });
  describe("transferencia (A-10 en las dos patas)", () => {
    const tr: EntradaReferencias = {
      kind: "transfer",
      accountId: "a1",
      counterAccountId: "a2",
      categoryId: null,
      subcategoryId: null,
    };
    it("válida → null", () => {
      expect(primeraReferenciaInvalida(tr, foto(null))).toBeNull();
    });
    it("el origen se llama fromAccountId y manda sobre el destino", () => {
      expect(primeraReferenciaInvalida({ ...tr, accountId: "x" }, foto(null))).toBe(
        "fromAccountId",
      );
      expect(
        primeraReferenciaInvalida({ ...tr, accountId: "x", counterAccountId: "y" }, foto(null)),
      ).toBe("fromAccountId");
    });
    it.each([
      ["inexistente", "x"],
      ["archivada", "arch"],
    ])("destino %s → toAccountId", (_n, id) => {
      expect(primeraReferenciaInvalida({ ...tr, counterAccountId: id }, foto(null))).toBe(
        "toAccountId",
      );
    });
  });
});

describe("UC-11 A8 / UC-13 [c8, c15] holder = titular de la cuenta, no de quien registra", () => {
  it("cuenta de un miembro → member con su nombre", () => {
    expect(
      titularDeCuenta({ holderKind: "member", holderProfileId: "p1", holderDisplayName: "Ana" }),
    ).toEqual({ kind: "member", profileId: "p1", displayName: "Ana" });
  });
  it("cuenta compartida → shared, sin más campos", () => {
    expect(
      titularDeCuenta({ holderKind: "shared", holderProfileId: null, holderDisplayName: null }),
    ).toEqual({ kind: "shared" });
  });
  it("miembro sin nombre cargado → nombre vacío (nunca revienta)", () => {
    expect(
      titularDeCuenta({ holderKind: "member", holderProfileId: "p1", holderDisplayName: null }),
    ).toEqual({ kind: "member", profileId: "p1", displayName: "" });
  });
});
