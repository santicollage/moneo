// F6-02a · caso 10 («Ajustes» activo también en /ajustes/*)
import { describe, expect, it } from "vitest";
import { rutaActiva } from "./activa";

describe("c10 pestaña activa", () => {
  it("c10 /ajustes y /ajustes/espacio marcan Ajustes", () => {
    expect(rutaActiva("/ajustes", "/ajustes")).toBe(true);
    expect(rutaActiva("/ajustes/espacio", "/ajustes")).toBe(true);
  });
  it("c10 una ruta que solo empieza igual no cuenta", () => {
    expect(rutaActiva("/ajustesx", "/ajustes")).toBe(false);
    expect(rutaActiva("/plan", "/ajustes")).toBe(false);
  });
  it("c10 las demás siguen iguales", () => {
    expect(rutaActiva("/plan", "/plan")).toBe(true);
    expect(rutaActiva("/cuentas", "/plan")).toBe(false);
  });
});
