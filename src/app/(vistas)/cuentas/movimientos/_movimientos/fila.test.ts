// F6-03b · casos 17 y 37 (U): el texto y el signo de cada movimiento.
import { describe, expect, it } from "vitest";
import type { SalidaMovimiento } from "@/contracts/movements";
import { idDe, LEO, movimientoDePrueba } from "./_movimiento-de-prueba";
import { textoDeFila } from "./fila";

const plano = (t: string) => t.replaceAll("\u00a0", " ");
function ver(parcial: Partial<SalidaMovimiento>, cuenta?: string) {
  const t = textoDeFila(movimientoDePrueba(parcial), cuenta);
  return [t.titulo, t.segunda, plano(t.monto)];
}
const MERCADO = { id: idDe(21), name: "Mercado", group: "needs" as const };
const ASEO = { id: idDe(22), name: "Aseo" };
const NEQUI_ANA = idDe(11);
const NEQUI_LEO = idDe(12);
const HACIA_LEO = {
  kind: "transfer" as const,
  toAccount: { id: NEQUI_LEO, name: "Nequi" },
  toHolder: LEO,
};

describe("F6-03b c17 en la lista", () => {
  it.each<[string, Partial<SalidaMovimiento>, string[]]>([
    [
      "gasto con subcategoría",
      { kind: "expense", category: MERCADO, subcategory: ASEO },
      ["Mercado › Aseo", "Nequi (Ana)", "\u2212$ 45.000"],
    ],
    [
      "gasto sin subcategoría",
      { kind: "expense", category: MERCADO },
      ["Mercado", "Nequi (Ana)", "\u2212$ 45.000"],
    ],
    [
      "reembolso",
      { kind: "refund", category: MERCADO, subcategory: ASEO },
      ["Reembolso · Mercado › Aseo", "Nequi (Ana)", "+$ 45.000"],
    ],
    ["ingreso", { kind: "income" }, ["Ingreso", "Nequi (Ana)", "+$ 45.000"]],
    ["transferencia", HACIA_LEO, ["Transferencia", "Nequi (Ana) → Nequi (Leo)", "$ 45.000"]],
    [
      "ajuste que entra",
      { kind: "balance_adjustment", direction: "inflow" },
      ["Ajuste de saldo", "Nequi (Ana)", "+$ 45.000"],
    ],
    [
      "ajuste que sale",
      { kind: "balance_adjustment", direction: "outflow" },
      ["Ajuste de saldo", "Nequi (Ana)", "\u2212$ 45.000"],
    ],
    [
      "ajuste de cierre",
      { kind: "closing_adjustment", direction: "outflow" },
      ["Ajuste de saldo", "Nequi (Ana)", "\u2212$ 45.000"],
    ],
  ])("c17 %s", (_, parcial, esperado) => {
    expect(ver(parcial)).toEqual(esperado);
  });
  it("c17 la nota va al final de la segunda línea", () => {
    expect(ver({ note: "Quincena" })[1]).toBe("Nequi (Ana) · Quincena");
    expect(ver({ ...HACIA_LEO, note: "Arriendo" })[1]).toBe("Nequi (Ana) → Nequi (Leo) · Arriendo");
  });
  it("c17 una compartida, en los dos lados", () => {
    const compartida = { kind: "shared" as const };
    expect(ver({ account: { id: idDe(13), name: "Conjunta" }, holder: compartida })[1]).toBe(
      "Conjunta (Compartida)",
    );
    expect(
      ver({ ...HACIA_LEO, toAccount: { id: idDe(13), name: "Conjunta" }, toHolder: compartida })[1],
    ).toBe("Nequi (Ana) → Conjunta (Compartida)");
  });
});

describe("F6-03b c36 y c37 dentro de una cuenta", () => {
  it("c37 la transferencia que sale y la que entra", () => {
    expect(ver(HACIA_LEO, NEQUI_ANA)).toEqual([
      "Transferencia a Nequi (Leo)",
      "20/12/2026",
      "\u2212$ 45.000",
    ]);
    const desdeLeo = {
      kind: "transfer" as const,
      account: { id: NEQUI_LEO, name: "Nequi" },
      holder: LEO,
      toAccount: { id: NEQUI_ANA, name: "Nequi" },
      toHolder: movimientoDePrueba().holder,
    };
    expect(ver(desdeLeo, NEQUI_ANA)).toEqual([
      "Transferencia desde Nequi (Leo)",
      "20/12/2026",
      "+$ 45.000",
    ]);
  });
  it("c36 los demás: igual, con la fecha en vez de la cuenta y la nota al final", () => {
    expect(ver({ kind: "expense", category: MERCADO, note: "Pan" }, NEQUI_ANA)).toEqual([
      "Mercado",
      "20/12/2026 · Pan",
      "\u2212$ 45.000",
    ]);
  });
});
