// F6-02c · casos 10 y 19 (validación del nombre y cuerpos de editar)
import { describe, expect, it } from "vitest";
import { cuerpoEditarCategoria, cuerpoRenombrar, validarNombre } from "./validacion";

describe("c10 el nombre se valida con NombreCategoria", () => {
  it("c10 vacío o solo espacios → error junto al campo", () => {
    for (const t of ["", "   ", "\t "]) {
      const r = validarNombre(t);
      expect(r.ok, JSON.stringify(t)).toBe(false);
      expect(!r.ok && r.mensaje).toMatch(/nombre/i);
    }
  });
  it("c10 40 caracteres pasan y 41 no", () => {
    expect(validarNombre("a".repeat(40))).toEqual({ ok: true, nombre: "a".repeat(40) });
    const r = validarNombre("a".repeat(41));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.mensaje).toMatch(/40/);
  });
  it("c10 «  Gatos  » se envía como «Gatos»", () => {
    expect(validarNombre("  Gatos  ")).toEqual({ ok: true, nombre: "Gatos" });
  });
  it("c10 un carácter de control no pasa", () => {
    expect(validarNombre("Ga\u0000tos").ok).toBe(false);
  });
  it("c10 40 caracteres con espacios alrededor pasan (se recorta antes de contar)", () => {
    expect(validarNombre(` ${"b".repeat(40)} `)).toEqual({ ok: true, nombre: "b".repeat(40) });
  });
});

describe("c19 el cuerpo de E-34 lleva solo lo que cambió, más la versión vista", () => {
  const original = { name: "Mercado", group: "needs", version: 3 } as const;
  it("c19 sin cambios → null: no se envía nada", () => {
    expect(cuerpoEditarCategoria({ name: "Mercado", group: "needs" }, original)).toBeNull();
  });
  it("c19 un nombre con espacios alrededor pero igual tampoco cuenta como cambio", () => {
    expect(cuerpoEditarCategoria({ name: "  Mercado ", group: "needs" }, original)).toBeNull();
  });
  it("c19 solo el nombre", () => {
    expect(cuerpoEditarCategoria({ name: "Plaza", group: "needs" }, original)).toEqual({
      name: "Plaza",
      version: 3,
    });
  });
  it("c19 solo el grupo (no manda el nombre)", () => {
    expect(cuerpoEditarCategoria({ name: "Mercado", group: "wants" }, original)).toEqual({
      group: "wants",
      version: 3,
    });
  });
  it("c19 los dos", () => {
    expect(cuerpoEditarCategoria({ name: "Plaza", group: "savings" }, original)).toEqual({
      name: "Plaza",
      group: "savings",
      version: 3,
    });
  });
  it("c19 cambiar solo mayúsculas («Mercado» → «MERCADO») sí se envía", () => {
    expect(cuerpoEditarCategoria({ name: "MERCADO", group: "needs" }, original)).toEqual({
      name: "MERCADO",
      version: 3,
    });
  });
});

describe("c34 el cuerpo de E-38", () => {
  it("c34 sin cambios → null", () => {
    expect(cuerpoRenombrar(" Frutas ", { name: "Frutas", version: 2 })).toBeNull();
  });
  it("c34 con cambio → el nombre recortado y la versión vista", () => {
    expect(cuerpoRenombrar(" Verduras ", { name: "Frutas", version: 2 })).toEqual({
      name: "Verduras",
      version: 2,
    });
  });
});
