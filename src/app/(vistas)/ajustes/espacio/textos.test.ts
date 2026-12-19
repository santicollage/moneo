// F6-02b · casos 1 y 2 (U)
import { describe, expect, it } from "vitest";
import { ETIQUETA_ROL, textoEnlaceActivo } from "./textos";

describe("c1 el vencimiento no lleva un punto doble", () => {
  it("c1 termina en «p. m.» sin otro punto", () => {
    // 2026-12-21T02:30:00Z = 20/12/2026 9:30 p. m. en Bogotá
    expect(textoEnlaceActivo("2026-12-21T02:30:00Z")).toBe(
      "Hay un enlace activo hasta 20/12/2026 a las 9:30 p. m.",
    );
  });
  it("c1 y en «a. m.» también", () => {
    expect(textoEnlaceActivo("2026-12-21T14:05:00Z")).toBe(
      "Hay un enlace activo hasta 21/12/2026 a las 9:05 a. m.",
    );
  });
  it("c1 no queda «..» en ninguno", () => {
    expect(textoEnlaceActivo("2026-12-21T02:30:00Z")).not.toMatch(/\.\./);
  });
});

describe("c2 glosario de roles", () => {
  it("c2 owner es «Propietario» y collaborator «Colaborador»", () => {
    expect(ETIQUETA_ROL.owner).toBe("Propietario");
    expect(ETIQUETA_ROL.collaborator).toBe("Colaborador");
  });
});
