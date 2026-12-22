// F6-03a · caso 32 (U): cuándo «volver» puede usar el atrás sin salir de la app.
import { describe, expect, it } from "vitest";
import { alCambiarRuta, alVolverDelNavegador, historialVacio, puedeVolver } from "./historial";

const FORM = "/movimiento/nuevo";
const visitar = (...rutas: string[]) => rutas.reduce(alCambiarRuta, historialVacio());

describe("c32 volver", () => {
  it("c32 abierto directo o recargado: no se puede", () => {
    expect(puedeVolver(historialVacio())).toBe(false);
    expect(puedeVolver(visitar(FORM))).toBe(false);
  });
  it("c32 desde una vista: sí", () => {
    expect(puedeVolver(visitar("/cuentas", FORM))).toBe(true);
  });
  it("c32 la misma ruta otra vez no cuenta como navegar", () => {
    expect(puedeVolver(visitar(FORM, FORM))).toBe(false);
  });
  it("c32 abierto directo, ir a otra vista y volver con el atrás: no se puede (saldría de la app)", () => {
    const h = alVolverDelNavegador(visitar(FORM, "/cuentas/nueva"), FORM);
    expect(puedeVolver(h)).toBe(false);
    // también si por medio hubo un `replace`
    expect(
      puedeVolver(alVolverDelNavegador(visitar(FORM, "/cuentas/nueva", "/cuentas/1"), FORM)),
    ).toBe(false);
  });
  it("c32 desde /cuentas, ir a categorías y volver con el atrás: sí", () => {
    const h = alVolverDelNavegador(visitar("/cuentas", FORM, "/plan/categorias"), FORM);
    expect(puedeVolver(h)).toBe(true);
  });
  it("c32 atrás y adelante", () => {
    const atras = alVolverDelNavegador(visitar("/cuentas", FORM), "/cuentas");
    expect(puedeVolver(atras)).toBe(false);
    expect(puedeVolver(alVolverDelNavegador(atras, FORM))).toBe(true);
    // tras volver, una navegación nueva descarta lo que había adelante
    expect(puedeVolver(alCambiarRuta(atras, "/plan"))).toBe(true);
  });
  it("c32 una ruta que no se había visto llega por el atrás: es el comienzo", () => {
    expect(puedeVolver(alVolverDelNavegador(visitar("/plan"), "/cuentas"))).toBe(false);
  });

  it("c32 el orden no importa: si la app pinta el atrás antes de que se oiga, no se cuenta como una vista nueva", () => {
    // Así pasa en Chrome: Next pinta la ruta dentro de su propio `popstate` y el nuestro llega después.
    let h = alCambiarRuta(alCambiarRuta(historialVacio(), "/movimiento/nuevo"), "/cuentas");
    h = alVolverDelNavegador(alCambiarRuta(h, "/movimiento/nuevo"), "/movimiento/nuevo");
    expect(puedeVolver(h)).toBe(false);

    h = ["/plan", "/cuentas", "/movimiento/nuevo"].reduce(alCambiarRuta, historialVacio());
    h = alVolverDelNavegador(alCambiarRuta(h, "/cuentas"), "/cuentas");
    expect(puedeVolver(h)).toBe(true);
    h = alVolverDelNavegador(alCambiarRuta(h, "/plan"), "/plan");
    expect(puedeVolver(h)).toBe(false);
  });
});
