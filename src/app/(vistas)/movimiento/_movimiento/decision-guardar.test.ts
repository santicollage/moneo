// F6-03a · la tabla de decisión tras E-29 (casos 37 a 48): una prueba por fila; las filas 6 a 8, con y sin duda.
import { describe, expect, it } from "vitest";
import type { Problema } from "../../../_cliente/api";
import { decidirGuardar, esDuda } from "./decision-guardar";

const falla = (code: string, status: number, extra: Partial<Problema> = {}) =>
  ({ ok: false, problema: { code, status, ...extra } }) as const;
const bien = (status: 200 | 201, voided: boolean) =>
  ({ ok: true, status, datos: { movement: { voided } } }) as const;

describe("filas 1 y 2: el servidor respondió con el movimiento", () => {
  it.each([false, true])(
    "fila 1 · c40 un 201 o un 200 sin anular es guardado (duda %s)",
    (duda) => {
      expect(decidirGuardar(bien(201, false), duda)).toEqual({ tipo: "guardado" });
      expect(decidirGuardar(bien(200, false), duda)).toEqual({ tipo: "guardado" });
    },
  );
  it("fila 2 · c45 un 200 con voided: true es anulado", () => {
    expect(decidirGuardar(bien(200, true), true)).toEqual({ tipo: "anulado" });
    expect(decidirGuardar(bien(200, true), false)).toEqual({ tipo: "anulado" });
  });
});

describe("fila 3 · c46 guardado sin detalle", () => {
  it.each([false, true])("respuesta_inesperada con `guardado` nunca es duda (duda %s)", (duda) => {
    // También si el estado fuera ≥ 500: se mira ANTES que la fila 5.
    for (const status of [201, 200, 500]) {
      expect(
        decidirGuardar(falla("respuesta_inesperada", status, { guardado: true }), duda),
      ).toEqual({ tipo: "guardado_sin_detalle" });
    }
  });
});

describe("fila 4 · c44 la clave ya se usó con otros datos", () => {
  it("lleva el movementId", () => {
    expect(
      decidirGuardar(falla("idempotency_key_reused", 422, { movementId: "m-1" }), true),
    ).toEqual({ tipo: "reusada", movementId: "m-1" });
  });
});

describe("fila 5 · c39 no se sabe si se guardó", () => {
  it.each([
    ["sin_respuesta", 0],
    ["sin_respuesta", 502],
    ["busy", 503],
    ["internal", 500],
    ["unavailable", 503],
    ["cualquiera", 504],
  ])("%s (%i) es duda, con y sin duda previa", (code, status) => {
    expect(decidirGuardar(falla(code, status), false)).toEqual({ tipo: "duda", texto: null });
    expect(decidirGuardar(falla(code, status), true)).toEqual({ tipo: "duda", texto: null });
    expect(esDuda({ code, status })).toBe(true);
  });
  it.each([
    ["invalid_request", 400],
    ["unauthenticated", 401],
    ["forbidden", 403],
    ["not_found", 404],
    ["invalid_reference", 422],
    ["too_many_attempts", 429],
  ])("%s (%i) por sí solo no lo es", (code, status) => {
    expect(esDuda({ code, status })).toBe(false);
  });
  it("respuesta_inesperada con `guardado` tampoco, sea cual sea su estado", () => {
    expect(esDuda({ code: "respuesta_inesperada", status: 500, guardado: true })).toBe(false);
  });
});

describe("fila 6 · c37, c38 y c42 prueban que no se guardó", () => {
  const CUENTA = "Esa cuenta ya no está disponible. Elige otra.";
  it.each([false, true])("cada campo con su texto (duda %s)", (duda) => {
    for (const [field, texto] of [
      ["accountId", CUENTA],
      ["fromAccountId", CUENTA],
      ["toAccountId", CUENTA],
      ["categoryId", "Esa categoría ya no está disponible. Elige otra."],
      ["subcategoryId", "Esa subcategoría ya no está disponible. Elige otra."],
    ] as const) {
      expect(decidirGuardar(falla("invalid_reference", 422, { field }), duda)).toEqual({
        tipo: "campo",
        campo: field,
        texto,
      });
    }
    expect(decidirGuardar(falla("date_out_of_range", 422, { field: "occurredOn" }), duda)).toEqual({
      tipo: "campo",
      campo: "occurredOn",
      texto: "La fecha tiene que estar entre la apertura de la cuenta y hoy.",
    });
  });
  it.each([false, true])("un `field` desconocido también desbloquea (duda %s)", (duda) => {
    const d = decidirGuardar(falla("invalid_reference", 422, { field: "otro" }), duda);
    expect(d.tipo).toBe("error");
  });
});

describe("fila 7 · c47 y c48 la sesión terminó", () => {
  it("sin duda no se guardó; con duda, no se sabe", () => {
    expect(decidirGuardar(falla("unauthenticated", 401), false)).toEqual({
      tipo: "sesion",
      duda: false,
    });
    expect(decidirGuardar(falla("unauthenticated", 401), true)).toEqual({
      tipo: "sesion",
      duda: true,
    });
  });
});

describe("fila 8 · c42 cualquier otro rechazo", () => {
  it.each([
    ["invalid_request", 400, "Revisa los datos e intenta de nuevo."],
    ["idempotency_key_missing", 400, "No se pudo enviar el cambio. Intenta de nuevo."],
    ["forbidden", 403, "No tienes permiso para hacer esto."],
    ["not_found", 404, "No encontramos lo que buscas. Puede que ya no exista."],
    ["too_many_attempts", 429, "Demasiados intentos. Espera unos minutos."],
  ])("%s (%i): sin duda se edita; con duda sigue bloqueado y añade su texto", (c, s, texto) => {
    expect(decidirGuardar(falla(c, s), false)).toEqual({ tipo: "error", texto });
    expect(decidirGuardar(falla(c, s), true)).toEqual({ tipo: "duda", texto });
  });
});
