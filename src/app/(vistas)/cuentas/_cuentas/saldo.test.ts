// F6-02b · casos 14, 15, 16, 33 (frase), 36 (selector) y 37 (U)
import { describe, expect, it } from "vitest";
import { SignedMoney } from "@/contracts/shared/money";
import {
  diferencia,
  modoAlCambiarTipo,
  modoInicialAjuste,
  saldoConSigno,
  textoDiferencia,
  textoEfectoBorrar,
  textoEfectoSaldo,
} from "./saldo";

const NBSP = " ";

describe("c14 saldoConSigno (D5: el signo lo pone el selector)", () => {
  it("c14 «700.000» con «Debo» → -700000.00 y con «Tengo» → 700000.00", () => {
    expect(saldoConSigno("700.000", "debo")).toEqual({ ok: true, monto: "-700000.00" });
    expect(saldoConSigno("700.000", "tengo")).toEqual({ ok: true, monto: "700000.00" });
  });

  it("c14 «0» con «Debo» → 0.00, nunca -0.00", () => {
    expect(saldoConSigno("0", "debo")).toEqual({ ok: true, monto: "0.00" });
    expect(saldoConSigno("0,00", "debo")).toEqual({ ok: true, monto: "0.00" });
    expect(saldoConSigno("0", "tengo")).toEqual({ ok: true, monto: "0.00" });
  });

  it("c14 el resultado siempre lo acepta el contrato SignedMoney", () => {
    for (const modo of ["tengo", "debo"] as const) {
      for (const texto of ["0", "1", "700.000", "1.234.567,5", "999.999.999,99"]) {
        const r = saldoConSigno(texto, modo);
        expect(r.ok, `${texto} ${modo}`).toBe(true);
        if (r.ok) expect(SignedMoney.safeParse(r.monto).success, r.monto).toBe(true);
      }
    }
  });

  it("c14 un signo escrito («-» o «−») es error de formato, en los dos modos", () => {
    for (const modo of ["tengo", "debo"] as const) {
      expect(saldoConSigno("-700.000", modo)).toEqual({ ok: false, error: "formato" });
      expect(saldoConSigno("−700.000", modo)).toEqual({ ok: false, error: "formato" });
      expect(saldoConSigno("- 700.000", modo)).toEqual({ ok: false, error: "formato" });
      expect(saldoConSigno("+700.000", modo)).toEqual({ ok: false, error: "formato" });
      expect(saldoConSigno("-0", modo)).toEqual({ ok: false, error: "formato" });
    }
  });

  it("c14 los formatos que leerMonto rechaza también se rechazan aquí", () => {
    for (const malo of ["12 500", "1234.567", "0.500", "abc", "1,5,5"]) {
      expect(saldoConSigno(malo, "tengo"), malo).toEqual({ ok: false, error: "formato" });
    }
  });

  it("c14 por encima del máximo de A-1 (999.999.999,99) es «muy_grande»", () => {
    expect(saldoConSigno("1.000.000.000", "tengo")).toEqual({ ok: false, error: "muy_grande" });
    expect(saldoConSigno("1.000.000.000", "debo")).toEqual({ ok: false, error: "muy_grande" });
    expect(saldoConSigno("999.999.999,99", "debo")).toEqual({ ok: true, monto: "-999999999.99" });
  });

  it("c14 vacío o solo espacios es «vacio»", () => {
    expect(saldoConSigno("", "tengo")).toEqual({ ok: false, error: "vacio" });
    expect(saldoConSigno("   ", "debo")).toEqual({ ok: false, error: "vacio" });
  });
});

describe("c15 el selector por tipo", () => {
  it("c15 «Tarjeta de crédito» sin tocar el selector → «Debo»", () => {
    expect(modoAlCambiarTipo({ tipo: "credit_card", tocado: false, actual: "tengo" })).toBe("debo");
  });
  it("c15 cambiar a otro tipo sin haberlo tocado → vuelve a «Tengo»", () => {
    expect(modoAlCambiarTipo({ tipo: "savings", tocado: false, actual: "debo" })).toBe("tengo");
    expect(modoAlCambiarTipo({ tipo: "cash", tocado: false, actual: "debo" })).toBe("tengo");
  });
  it("c15 si la persona ya lo tocó, no se mueve en ningún sentido", () => {
    expect(modoAlCambiarTipo({ tipo: "credit_card", tocado: true, actual: "tengo" })).toBe("tengo");
    expect(modoAlCambiarTipo({ tipo: "savings", tocado: true, actual: "debo" })).toBe("debo");
  });
});

describe("c36 el selector de la hoja de ajuste", () => {
  it("c36 saldo negativo → «Debo»", () => {
    expect(modoInicialAjuste("-500.00", "savings")).toBe("debo");
  });
  it("c36 saldo positivo → «Tengo», aunque sea tarjeta", () => {
    expect(modoInicialAjuste("500.00", "credit_card")).toBe("tengo");
  });
  it("c36 saldo 0 → según el tipo (c15)", () => {
    expect(modoInicialAjuste("0.00", "credit_card")).toBe("debo");
    expect(modoInicialAjuste("0.00", "wallet")).toBe("tengo");
  });
});

describe("c16 efecto del saldo inicial sobre Por asignar", () => {
  it("c16 positivo suma; negativo resta; 0 no dice nada", () => {
    expect(textoEfectoSaldo("700000.00")).toBe(`Este saldo suma $${NBSP}700.000 a Por asignar.`);
    expect(textoEfectoSaldo("-700000.00")).toBe(`Este saldo resta $${NBSP}700.000 de Por asignar.`);
    expect(textoEfectoSaldo("0.00")).toBeNull();
  });
  it("c16 con centavos", () => {
    expect(textoEfectoSaldo("1500.50")).toBe(`Este saldo suma $${NBSP}1.500,50 a Por asignar.`);
  });
});

describe("c37 diferencia y su texto", () => {
  it("c37 diferencia = objetivo − saldo visto", () => {
    expect(diferencia("1000.00", "700.00")).toBe("300.00");
    expect(diferencia("500.00", "700.00")).toBe("-200.00");
    expect(diferencia("-500.00", "-700.00")).toBe("200.00");
    expect(diferencia("-700.00", "500.00")).toBe("-1200.00");
    expect(diferencia("0.00", "-0.50")).toBe("0.50");
  });
  it("c37 iguales → 0.00, nunca -0.00", () => {
    expect(diferencia("700.00", "700.00")).toBe("0.00");
    expect(diferencia("-700.00", "-700.00")).toBe("0.00");
  });
  it("c37 sin perder centavos en montos grandes", () => {
    expect(diferencia("999999999.99", "-999999999.99")).toBe("1999999999.98");
  });
  it("c37 positiva: «sube»", () => {
    expect(textoDiferencia("300.00")).toBe(
      `Diferencia $${NBSP}300. Por asignar sube $${NBSP}300 y no toca ninguna categoría.`,
    );
  });
  it("c37 negativa: «baja»", () => {
    expect(textoDiferencia("-200.50")).toBe(
      `Diferencia $${NBSP}200,50. Por asignar baja $${NBSP}200,50 y no toca ninguna categoría.`,
    );
  });
  it("c37 cero: «Coincide con Moneo. No se creará nada.»", () => {
    expect(textoDiferencia("0.00")).toBe("Coincide con Moneo. No se creará nada.");
  });
});

describe("c33 la frase del efecto de borrar", () => {
  it("c33 saldo inicial positivo: al dejar de contar, Por asignar baja", () => {
    expect(textoEfectoBorrar("500000.00")).toBe(
      `Su saldo inicial deja de contar: Por asignar baja $${NBSP}500.000.`,
    );
  });
  it("c33 saldo inicial negativo (deuda): Por asignar sube", () => {
    expect(textoEfectoBorrar("-120000.00")).toBe(
      `Su saldo inicial deja de contar: Por asignar sube $${NBSP}120.000.`,
    );
  });
  it("c33 saldo inicial 0: sin esa frase", () => {
    expect(textoEfectoBorrar("0.00")).toBeNull();
  });
});
