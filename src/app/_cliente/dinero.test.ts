// F6-01a · casos 1 a 12 (RNF-IDI-02, RNF-IDI-03, RN-25, ADR-004, A-2)
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  MAX_AMOUNT_CENTS,
  PositiveMoney,
  SignedMoney,
  formatCents,
} from "@/contracts/shared/money";
import { leerMonto, montoParaEscribir, mostrarMonto } from "./dinero";

const NBSP = "\u00A0";
const MENOS = "\u2212";

describe("c1 mostrar montos", () => {
  it.each([
    ["0.00", `$${NBSP}0`],
    ["0.01", `$${NBSP}0,01`],
    ["1234567.00", `$${NBSP}1.234.567`],
    ["1234567.50", `$${NBSP}1.234.567,50`],
  ])("c1 %s → %s", (entrada, esperado) => {
    expect(mostrarMonto(entrada)).toBe(esperado);
  });
});

describe("mostrarMonto con entrada rara", () => {
  it("lanza si no es el string canónico", () => {
    for (const malo of ["10", "1,5", "abc", "", "1.5"]) expect(() => mostrarMonto(malo)).toThrow();
  });
  it("-0.00 no lleva signo", () => {
    expect(mostrarMonto("-0.00")).toBe(`$${NBSP}0`);
  });
});

describe("c2 negativos", () => {
  it("c2 el signo menos tipográfico va antes del $", () => {
    expect(mostrarMonto("-30000.00")).toBe(`${MENOS}$${NBSP}30.000`);
  });
});

describe("c3 sin Number", () => {
  it("c3 no se pierde el último centavo", () => {
    expect(mostrarMonto("90071992547409.93")).toBe(`$${NBSP}90.071.992.547.409,93`);
  });
});

describe("c4 válidos", () => {
  it.each([
    ["1234567", "1234567.00"],
    ["1.234.567", "1234567.00"],
    ["1.234.567,5", "1234567.50"],
    ["12350.5", "12350.50"],
    ["12350.50", "12350.50"],
    ["1.5", "1.50"],
    ["1.50", "1.50"],
  ])("c4 %s → %s", (texto, esperado) => {
    expect(leerMonto(texto, {})).toEqual({ ok: true, monto: esperado });
  });
});

describe("c5 1.500 son mil quinientos", () => {
  it("c5 nunca 1,5", () => {
    expect(leerMonto("1.500", {})).toEqual({ ok: true, monto: "1500.00" });
  });
});

describe("c6 rechazados", () => {
  it.each(["12.350.50", "1,234,567", "1.23.456", "10,123", "1e5", "12a", "", ",5", "5,"])(
    "c6 «%s»",
    (texto) => {
      expect(leerMonto(texto, {})).toEqual({ ok: false, error: "formato" });
    },
  );
});

describe("c7 y c8 ambiguos", () => {
  it.each(["1.234.5", "1234.567", "0.500"])("c7/c8 «%s» se rechaza", (texto) => {
    expect(leerMonto(texto, {})).toEqual({ ok: false, error: "formato" });
  });
});

describe("c9 pegado desde el banco", () => {
  it("c9 espacios a los lados y $", () => {
    expect(leerMonto("  $ 23.500  ", {})).toEqual({ ok: true, monto: "23500.00" });
    expect(leerMonto(`$${NBSP}23.500`, {})).toEqual({ ok: true, monto: "23500.00" });
  });
  it("c9 ceros a la izquierda", () => {
    expect(leerMonto("0500", {})).toEqual({ ok: true, monto: "500.00" });
  });
});

describe("c10 monto positivo", () => {
  it.each(["0", "0,00"])("c10 «%s» no es positivo", (texto) => {
    expect(leerMonto(texto, {})).toEqual({ ok: false, error: "no_positivo" });
  });
  it("c10 el signo es de formato", () => {
    expect(leerMonto("-500", {})).toEqual({ ok: false, error: "formato" });
    expect(leerMonto(`${MENOS}500`, {})).toEqual({ ok: false, error: "formato" });
  });
});

describe("c11 monto con signo", () => {
  it("c11 - y − valen igual", () => {
    expect(leerMonto("-500.000", { signo: true })).toEqual({ ok: true, monto: "-500000.00" });
    expect(leerMonto(`${MENOS}500.000`, { signo: true })).toEqual({
      ok: true,
      monto: "-500000.00",
    });
    expect(leerMonto(`${MENOS}$${NBSP}30.000`, { signo: true })).toEqual({
      ok: true,
      monto: "-30000.00",
    });
  });
  it("c11 -0 es 0.00 (la API rechaza -0)", () => {
    expect(leerMonto("-0", { signo: true })).toEqual({ ok: true, monto: "0.00" });
    expect(leerMonto("-0,00", { signo: true })).toEqual({ ok: true, monto: "0.00" });
  });
  it("c11 con signo el cero es válido", () => {
    expect(leerMonto("0", { signo: true })).toEqual({ ok: true, monto: "0.00" });
  });
});

describe("c12 tope y ida y vuelta", () => {
  it("c12 999.999.999,99 pasa y 1.000.000.000 no", () => {
    expect(leerMonto("999.999.999,99", {})).toEqual({ ok: true, monto: "999999999.99" });
    expect(leerMonto("1.000.000.000", {})).toEqual({ ok: false, error: "muy_grande" });
    expect(leerMonto("-1.000.000.000", { signo: true })).toEqual({
      ok: false,
      error: "muy_grande",
    });
  });

  it("c12 leer lo que se muestra devuelve el mismo monto y la API lo acepta", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: MAX_AMOUNT_CENTS }), (c) => {
        const canonico = formatCents(c);
        const r = leerMonto(mostrarMonto(canonico), {});
        expect(r).toEqual({ ok: true, monto: canonico });
        return r.ok && PositiveMoney.safeParse(r.monto).success;
      }),
    );
  });

  it("c12 lo mismo con signo, incluidos los negativos", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -MAX_AMOUNT_CENTS, max: MAX_AMOUNT_CENTS }), (c) => {
        const canonico = formatCents(c);
        const r = leerMonto(mostrarMonto(canonico), { signo: true });
        expect(r).toEqual({ ok: true, monto: canonico });
        return r.ok && SignedMoney.safeParse(r.monto).success;
      }),
    );
  });
});

describe("K4 los espacios dentro de un monto lo rechazan", () => {
  it.each(["15 20", "1.5 00", "12 500", `1${NBSP}500`, "1 .500", "1. 500", "1,5 0"])(
    "K4 «%s» es formato",
    (texto) => {
      expect(leerMonto(texto, {})).toEqual({ ok: false, error: "formato" });
      expect(leerMonto(texto, { signo: true })).toEqual({ ok: false, error: "formato" });
    },
  );
  it("K4 los de los extremos y los de alrededor del signo y del $ siguen valiendo", () => {
    expect(leerMonto(" $ 23.500 ", {})).toEqual({ ok: true, monto: "23500.00" });
    expect(leerMonto(`${NBSP}$${NBSP}23.500${NBSP}`, {})).toEqual({ ok: true, monto: "23500.00" });
    expect(leerMonto(`${MENOS}$${NBSP}30.000`, { signo: true })).toEqual({
      ok: true,
      monto: "-30000.00",
    });
    expect(leerMonto(" - $ 30.000 ", { signo: true })).toEqual({ ok: true, monto: "-30000.00" });
    expect(leerMonto(`  ${MENOS} ${NBSP}500`, { signo: true })).toEqual({
      ok: true,
      monto: "-500.00",
    });
  });
  it("K4 con signo, un espacio dentro de la cifra también es formato", () => {
    expect(leerMonto(`${MENOS}1 500`, { signo: true })).toEqual({ ok: false, error: "formato" });
    expect(leerMonto(`${MENOS}$${NBSP}1${NBSP}500`, { signo: true })).toEqual({
      ok: false,
      error: "formato",
    });
  });
  it("K4 solo espacios o un signo suelto no es un monto", () => {
    for (const t of ["   ", "$", "$ ", "- $", MENOS]) {
      expect(leerMonto(t, { signo: true })).toEqual({ ok: false, error: "formato" });
    }
  });
});

describe("F6-03c c25 el monto como se escribe", () => {
  it.each([
    ["45000.00", "45.000"],
    ["12350.50", "12.350,50"],
    ["0.01", "0,01"],
    ["7.00", "7"],
    ["999999999.99", "999.999.999,99"],
  ])("c25 %s → %s", (monto, esperado) => {
    expect(montoParaEscribir(monto)).toBe(esperado);
  });
  it("c25 leerlo da exactamente el guardado, de 1 a 99.999.999.999 centavos", () => {
    expect(MAX_AMOUNT_CENTS).toBe(99_999_999_999n);
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: MAX_AMOUNT_CENTS }), (c) => {
        const monto = formatCents(c);
        expect(leerMonto(montoParaEscribir(monto))).toEqual({ ok: true, monto });
      }),
    );
  });
  it("c25 lanza si no es canónico", () => {
    for (const malo of ["45000", "-1.00", "", "1,5"]) {
      expect(() => montoParaEscribir(malo)).toThrow();
    }
  });
});
