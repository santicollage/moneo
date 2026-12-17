// F6-01b · casos 35, 43 y 44: decidirAcceso (tabla de comportamiento, evaluada en orden)
import { describe, expect, it } from "vitest";
import { decidirAcceso, type Zona } from "./acceso";

const CON_ESPACIO = { memberships: [{ spaceId: "s1" }] };
const SIN_ESPACIO = { memberships: [] };
const ZONAS: Zona[] = ["vista", "empezar"];
const OTROS_ERRORES = [
  "busy",
  "network",
  "internal",
  "respuesta_inesperada",
  "sin_respuesta",
  "unavailable",
];

describe("fila 1 · hay datos, con espacio", () => {
  it("c35 en una vista se muestra", () => {
    expect(decidirAcceso({ datos: CON_ESPACIO, zona: "vista" })).toEqual({ accion: "mostrar" });
  });
  it("c35 en /empezar se va a /plan", () => {
    expect(decidirAcceso({ datos: CON_ESPACIO, zona: "empezar" })).toEqual({
      accion: "ir",
      destino: "/plan",
    });
  });
  it.each(["busy", "network", "internal", "unauthenticated"])(
    "c44 aunque la última recarga fallara (%s) con datos se sigue mostrando",
    (code) => {
      expect(decidirAcceso({ datos: CON_ESPACIO, error: { code }, zona: "vista" })).toEqual({
        accion: "mostrar",
      });
      expect(decidirAcceso({ datos: CON_ESPACIO, error: { code }, zona: "empezar" })).toEqual({
        accion: "ir",
        destino: "/plan",
      });
    },
  );
});

describe("fila 2 · hay datos, sin espacio", () => {
  it("c35 en una vista se va a /empezar", () => {
    expect(decidirAcceso({ datos: SIN_ESPACIO, zona: "vista" })).toEqual({
      accion: "ir",
      destino: "/empezar",
    });
  });
  it("c35 en /empezar se muestra", () => {
    expect(decidirAcceso({ datos: SIN_ESPACIO, zona: "empezar" })).toEqual({ accion: "mostrar" });
  });
  it("c44 con datos manda la fila 2 aunque haya error", () => {
    expect(decidirAcceso({ datos: SIN_ESPACIO, error: { code: "busy" }, zona: "empezar" })).toEqual(
      { accion: "mostrar" },
    );
  });
});

describe("fila 3 · unauthenticated sin datos", () => {
  it.each(ZONAS)("c35 en %s se espera: consultas.ts ya vacía y va a /entrar", (zona) => {
    expect(decidirAcceso({ error: { code: "unauthenticated" }, zona })).toEqual({
      accion: "esperar",
    });
  });
});

describe("fila 4 · cualquier otro error sin datos", () => {
  it.each(ZONAS.flatMap((z) => OTROS_ERRORES.map((c) => [z, c] as const)))(
    "c43 en %s, un error %s muestra el error con «Reintentar» y nunca navega",
    (zona, code) => {
      expect(decidirAcceso({ error: { code }, zona })).toEqual({ accion: "error" });
    },
  );
});

describe("fila 5 · sin datos ni error", () => {
  it.each(ZONAS)("c35 en %s se espera", (zona) => {
    expect(decidirAcceso({ zona })).toEqual({ accion: "esperar" });
  });
});
