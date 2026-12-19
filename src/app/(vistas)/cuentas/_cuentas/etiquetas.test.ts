// F6-02b · caso 6 (U): etiquetas de tipo y de titular
import { describe, expect, it } from "vitest";
import { TipoCuenta } from "@/contracts/accounts";
import { ETIQUETA_TIPO, etiquetaTitular } from "./etiquetas";

describe("c6 etiquetas de tipo", () => {
  it.each([
    ["savings", "Ahorros"],
    ["checking", "Corriente"],
    ["wallet", "Billetera"],
    ["cash", "Efectivo"],
    ["credit_card", "Tarjeta de crédito"],
  ] as const)("c6 %s → «%s»", (clave, texto) => {
    expect(ETIQUETA_TIPO[clave]).toBe(texto);
  });

  it("c6 una clave nueva de TipoCuenta sin etiqueta hace fallar la prueba", () => {
    expect(TipoCuenta.options.length).toBeGreaterThan(0);
    expect(Object.keys(ETIQUETA_TIPO).sort()).toEqual([...TipoCuenta.options].sort());
    for (const clave of TipoCuenta.options) expect(ETIQUETA_TIPO[clave]?.length).toBeGreaterThan(0);
  });
});

describe("c7 etiqueta del titular", () => {
  it("c7 un miembro es su nombre; la compartida, «Compartida»", () => {
    expect(etiquetaTitular({ kind: "member", profileId: "x", displayName: "Ana" })).toBe("Ana");
    expect(etiquetaTitular({ kind: "shared" })).toBe("Compartida");
  });
});
