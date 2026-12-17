// F6-01a · casos 32 y 33 (salir y salir de todos los dispositivos; EN-31)
import { describe, expect, it } from "vitest";
import { AVISO_HORA, decidirSalida, type RespuestaSalida } from "./salida";

const OK: RespuestaSalida = { ok: true };
const fallo = (code: string, status: number): RespuestaSalida => ({
  ok: false,
  problema: { code, status },
});
const IR = { accion: "ir", destino: "/entrar" };

describe("c32 Salir (E-06)", () => {
  it("c32 204 → a /entrar", () => {
    expect(decidirSalida("una", OK)).toEqual(IR);
  });
  it("c32 401 unauthenticated = ya no hay sesión → igual que 204", () => {
    expect(decidirSalida("una", fallo("unauthenticated", 401))).toEqual(IR);
  });
  it.each([
    ["500", fallo("internal", 500)],
    ["503 busy", fallo("busy", 503)],
    ["sin red", fallo("network", 0)],
    ["sin respuesta", fallo("sin_respuesta", 0)],
    ["respuesta inesperada", fallo("respuesta_inesperada", 200)],
    ["403", fallo("forbidden", 403)],
    ["401 con otro código", fallo("invalid_credentials", 401)],
  ])("c32 %s → se queda con el aviso", (_, r) => {
    expect(decidirSalida("una", r)).toEqual({
      accion: "quedarse",
      mensaje: "No pudimos cerrar tu sesión. Intenta de nuevo.",
    });
  });
});

describe("c33 Salir de todos (E-07)", () => {
  it("c33 204 y 401 unauthenticated → a /entrar", () => {
    expect(decidirSalida("todas", OK)).toEqual(IR);
    expect(decidirSalida("todas", fallo("unauthenticated", 401))).toEqual(IR);
  });
  it.each([fallo("internal", 500), fallo("busy", 503), fallo("network", 0)])(
    "c33 un fallo (%j) → se queda con su aviso",
    (r) => {
      expect(decidirSalida("todas", r)).toEqual({
        accion: "quedarse",
        mensaje: "No se cerraron las otras sesiones. Intenta de nuevo.",
      });
    },
  );
  it("c33 el aviso de la hora es un texto fijo", () => {
    expect(AVISO_HORA).toBe("Otro dispositivo puede tardar hasta una hora en salir.");
  });
});
