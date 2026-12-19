// F6-02c · caso 4 (etiquetas de grupo)
import { describe, expect, it } from "vitest";
import { Grupo } from "@/contracts/categories";
import { ETIQUETA_GRUPO, GRUPOS_EN_ORDEN } from "./etiquetas";

describe("c4 etiquetas de grupo", () => {
  it("c4 cada grupo tiene su etiqueta", () => {
    expect(ETIQUETA_GRUPO).toEqual({
      needs: "Necesidades",
      wants: "Deseos",
      savings: "Ahorro",
      investment: "Inversión",
    });
  });
  it("c4 toda clave de Grupo tiene etiqueta (una clave nueva sin etiqueta falla aquí)", () => {
    expect(Grupo.options.length).toBeGreaterThan(0);
    for (const g of Grupo.options) expect(ETIQUETA_GRUPO[g], g).toBeTruthy();
  });
  it("c3 el orden de las tarjetas es el fijo y cubre todos los grupos", () => {
    expect([...GRUPOS_EN_ORDEN]).toEqual(["needs", "wants", "savings", "investment"]);
    expect([...GRUPOS_EN_ORDEN].sort()).toEqual([...Grupo.options].sort());
  });
});
