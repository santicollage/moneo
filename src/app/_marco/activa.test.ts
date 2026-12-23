// F6-02a · caso 10 («Ajustes» activo también en /ajustes/*)
import { describe, expect, it } from "vitest";
import { esPantallaCompleta, rutaActiva } from "./activa";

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

describe("F6-03c c24 pantalla completa", () => {
  it("c24 registrar y editar un movimiento", () => {
    expect(esPantallaCompleta("/movimiento/nuevo")).toBe(true);
    expect(
      esPantallaCompleta("/cuentas/movimientos/0b9f6b0e-1111-4111-8111-111111111111/editar"),
    ).toBe(true);
  });
  it.each([
    "/cuentas/movimientos",
    "/cuentas/movimientos/abc",
    "/cuentas/movimientos/editar",
    "/cuentas/movimientos/abc/editar/x",
    "/cuentas/abc/editar",
    "/movimiento/nuevo/x",
    "/plan",
  ])("c24 %s no", (ruta) => {
    expect(esPantallaCompleta(ruta)).toBe(false);
  });
});
