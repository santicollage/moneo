// F6-03b · casos 28 y 29 (U): abrir y cerrar una hoja no toca los demás parámetros de la URL.
import { describe, expect, it } from "vitest";
import { conParametro } from "./url";

describe("F6-03b c28 conParametro", () => {
  it("c28 abrir conserva los demás, también los repetidos", () => {
    expect(conParametro("?mes=2026-12&tipo=gasto&tipo=ajuste", "filtrar", "1")).toBe(
      "?mes=2026-12&tipo=gasto&tipo=ajuste&filtrar=1",
    );
  });
  it("c28 sin otros parámetros, y uno que ya estaba se reemplaza", () => {
    expect(conParametro("", "nueva", "needs")).toBe("?nueva=needs");
    expect(conParametro("?nueva=needs", "nueva", "a b&c")).toBe("?nueva=a+b%26c");
  });
  it("c29 cerrar quita solo el suyo", () => {
    expect(conParametro("?mes=2026-12&filtrar=1&tipo=gasto", "filtrar", null)).toBe(
      "?mes=2026-12&tipo=gasto",
    );
    expect(conParametro("?nueva=needs", "nueva", null)).toBe("");
  });
});
