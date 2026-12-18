// F6-02a · casos 2, 3, 4 y 33 (formulario de /empezar: claves, nombre y grupos)
import { describe, expect, it } from "vitest";
import { NombreEspacio } from "@/contracts/spaces";
import { SEMILLA } from "@/domain/categorias/semilla";
import { CLAVES_DE_LA_SEMILLA, gruposDeLaSemilla, validarNombre, clavesAEnviar } from "./datos";

describe("c3 claves que se envían", () => {
  it("c3 con food y debts desmarcadas se envían las otras 18", () => {
    const marcadas = new Set(CLAVES_DE_LA_SEMILLA);
    marcadas.delete("food");
    marcadas.delete("debts");
    const claves = clavesAEnviar(marcadas);
    expect(claves).toHaveLength(18);
    expect(claves).not.toContain("food");
    expect(claves).not.toContain("debts");
    expect(new Set(claves).size).toBe(18);
  });
  it("c3 con todas desmarcadas se envía [] y el contrato lo acepta", () => {
    expect(clavesAEnviar(new Set())).toEqual([]);
  });
  it("c3 con todas marcadas se envían las 20, en el orden de la semilla", () => {
    expect(clavesAEnviar(new Set(CLAVES_DE_LA_SEMILLA))).toEqual(SEMILLA.map((c) => c.clave));
    expect(SEMILLA).toHaveLength(20);
  });
});

describe("c4 nombre del espacio", () => {
  it.each(["", "   ", "\t\n"])("c4 %j → error, sin petición", (texto) => {
    expect(validarNombre(texto)).toEqual({ ok: false, error: expect.any(String) });
  });
  it("c4 60 caracteres pasan y 61 no", () => {
    expect(validarNombre("a".repeat(60))).toEqual({ ok: true, nombre: "a".repeat(60) });
    expect(validarNombre("a".repeat(61)).ok).toBe(false);
  });
  it("c4 «  Casa  » se envía como «Casa»", () => {
    expect(validarNombre("  Casa  ")).toEqual({ ok: true, nombre: "Casa" });
  });
  it("c4 coincide con NombreEspacio del contrato", () => {
    for (const t of ["Casa", "  ", "", "a".repeat(61), "con\u0007control", " x "]) {
      expect(validarNombre(t).ok, JSON.stringify(t)).toBe(NombreEspacio.safeParse(t).success);
    }
  });
  it("c4 los caracteres de control no pasan", () => {
    expect(validarNombre("Ca\u0000sa").ok).toBe(false);
  });
});

describe("c2 y c33 los grupos salen de SEMILLA", () => {
  const grupos = gruposDeLaSemilla();
  it("c2 Necesidades 8, Deseos 5, Ahorro 3, Inversión 4, en ese orden", () => {
    expect(grupos.map((g) => [g.titulo, g.categorias.length])).toEqual([
      ["Necesidades", 8],
      ["Deseos", 5],
      ["Ahorro", 3],
      ["Inversión", 4],
    ]);
  });
  it("c33 cada categoría de SEMILLA aparece una vez, en su grupo, con su nombre", () => {
    const aplanadas = grupos.flatMap((g) => g.categorias.map((c) => ({ ...c, grupo: g.grupo })));
    expect(aplanadas).toHaveLength(SEMILLA.length);
    for (const c of SEMILLA) {
      expect(aplanadas.find((a) => a.clave === c.clave)).toMatchObject({
        grupo: c.grupo,
        nombre: c.nombre,
      });
    }
  });
});
