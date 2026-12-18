// F6-02a · casos 19 a 27 (tabla de /invitacion; D2)
import { describe, expect, it } from "vitest";
import { decidirInvitacion, type EntradaInvitacion } from "./decision";

const ME_SIN = { profile: { email: "b@x.co" }, memberships: [] };
const ME_CON = { profile: { email: "b@x.co" }, memberships: [{ spaceName: "Casa" }] };
const VISTA = { ok: true, datos: { spaceName: "Casa", invitedByName: "Ana" } } as const;
const fallo = (code: string, status: number, retryAfter?: number) =>
  ({ ok: false, problema: { code, status, ...(retryAfter ? { retryAfter } : {}) } }) as const;
const base: EntradaInvitacion = { hayToken: true };
const con = (e: Partial<EntradaInvitacion>): EntradaInvitacion => ({ ...base, ...e });

describe("fila 1: sin token", () => {
  it("c19 sin token → «Abre otra vez el enlace», aunque haya sesión o espacio", () => {
    for (const me of [undefined, ME_SIN, ME_CON])
      expect(decidirInvitacion({ hayToken: false, me })).toEqual({ vista: "sin_token" });
  });
});

describe("fila 2: E-10 = 401", () => {
  it("c20 sin sesión → «Crear cuenta» y «Ya tengo cuenta», sin nombre ni E-16", () => {
    expect(decidirInvitacion(con({ meError: { code: "unauthenticated", status: 401 } }))).toEqual({
      vista: "sin_sesion",
    });
  });
  it("c20 aunque E-16 trajera algo, sin sesión no se muestra el espacio", () => {
    expect(
      decidirInvitacion(con({ meError: { code: "unauthenticated", status: 401 }, vista: VISTA })),
    ).toEqual({ vista: "sin_sesion" });
  });
});

describe("fila 3: con espacio (D2)", () => {
  it("c23 «Ya estás en «Casa»» sin pedir E-16, aunque E-16 diera 404", () => {
    expect(decidirInvitacion(con({ me: ME_CON }))).toEqual({
      vista: "ya_en_espacio",
      espacio: "Casa",
    });
    expect(decidirInvitacion(con({ me: ME_CON, vista: fallo("not_found", 404) }))).toEqual({
      vista: "ya_en_espacio",
      espacio: "Casa",
    });
  });
});

describe("filas 4 a 6: sin espacio y E-16", () => {
  it("c22 mientras llega E-10 o E-16 → cargando", () => {
    expect(decidirInvitacion(con({}))).toEqual({ vista: "cargando" });
    expect(decidirInvitacion(con({ me: ME_SIN }))).toEqual({ vista: "cargando" });
  });
  it("c22 E-16 200 → la invitación con el correo y «Aceptar» activo", () => {
    expect(decidirInvitacion(con({ me: ME_SIN, vista: VISTA }))).toEqual({
      vista: "invitacion",
      invitadoPor: "Ana",
      espacio: "Casa",
      correo: "b@x.co",
    });
  });
  it("c25 E-16 404 → «ya no sirve»", () => {
    expect(decidirInvitacion(con({ me: ME_SIN, vista: fallo("not_found", 404) }))).toEqual({
      vista: "no_sirve",
    });
  });
  it("c27 E-16 429 → el texto con la espera y «Aceptar» desactivado", () => {
    expect(
      decidirInvitacion(con({ me: ME_SIN, vista: fallo("too_many_attempts", 429, 600) })),
    ).toEqual({
      vista: "espera",
      mensaje: "Demasiados intentos. Espera 10 minutos.",
    });
  });
  it("E-16 con otro error → su texto", () => {
    expect(decidirInvitacion(con({ me: ME_SIN, vista: fallo("internal", 500) }))).toEqual({
      vista: "texto",
      mensaje: "Ocurrió un error inesperado.",
    });
  });
});

describe("filas 7 a 9: E-17", () => {
  const sin = { me: ME_SIN, vista: VISTA } as const;
  it("fila 7: 200 → ir al Plan (tras recargar E-10)", () => {
    expect(decidirInvitacion(con({ ...sin, aceptar: { ok: true } }))).toEqual({ vista: "ir_plan" });
  });
  it.each([
    fallo("sin_respuesta", 0),
    fallo("busy", 503),
    fallo("not_found", 404),
    fallo("already_in_space", 409),
    fallo("already_member", 409),
  ])("c26 fila 8: %j → PRIMERO recargar E-10", (aceptar) => {
    expect(decidirInvitacion(con({ ...sin, aceptar }))).toEqual({ vista: "recargar_me" });
  });
  it.each([fallo("sin_respuesta", 0), fallo("busy", 503)])(
    "c26 fila 8: %j y E-10 ya con espacio → fila 7 (entra al Plan: sí se aceptó)",
    (aceptar) => {
      expect(
        decidirInvitacion(con({ me: ME_CON, vista: VISTA, aceptar, recarga: "con_espacio" })),
      ).toEqual({ vista: "ir_plan" });
    },
  );
  it.each([fallo("not_found", 404), fallo("already_member", 409), fallo("already_in_space", 409)])(
    "c26 fila 8: %j y E-10 ya con espacio → fila 3 «Ya estás en…»",
    (aceptar) => {
      expect(
        decidirInvitacion(con({ me: ME_CON, vista: VISTA, aceptar, recarga: "con_espacio" })),
      ).toEqual({ vista: "ya_en_espacio", espacio: "Casa" });
    },
  );
  it("c26 fila 8: 404 y sin espacio tras recargar → «ya no sirve»", () => {
    expect(
      decidirInvitacion(con({ ...sin, aceptar: fallo("not_found", 404), recarga: "sin_espacio" })),
    ).toEqual({ vista: "no_sirve" });
  });
  it("c26 fila 8: 404 y la recarga de E-10 falló → texto dudoso, nunca «ya no sirve»", () => {
    expect(
      decidirInvitacion(con({ ...sin, aceptar: fallo("not_found", 404), recarga: "fallo" })),
    ).toEqual({ vista: "texto", mensaje: "No sabemos si se guardó. Revisa antes de repetir." });
  });
  it("c26 fila 8: sin_respuesta y sin espacio → su texto dudoso, no «ya no sirve»", () => {
    expect(
      decidirInvitacion(
        con({ ...sin, aceptar: fallo("sin_respuesta", 0), recarga: "sin_espacio" }),
      ),
    ).toEqual({ vista: "texto", mensaje: "No sabemos si se guardó. Revisa antes de repetir." });
  });
  it("c26 fila 8: already_in_space sin espacio tras recargar → su texto", () => {
    expect(
      decidirInvitacion(
        con({ ...sin, aceptar: fallo("already_in_space", 409), recarga: "sin_espacio" }),
      ),
    ).toEqual({ vista: "texto", mensaje: "Ya perteneces a un espacio." });
  });
  it("fila 9 c27: space_full → «completo» sin recargar", () => {
    expect(decidirInvitacion(con({ ...sin, aceptar: fallo("space_full", 409) }))).toEqual({
      vista: "completo",
    });
  });
  it("c27 fila 6: E-17 429 → la espera, sin recargar", () => {
    expect(
      decidirInvitacion(con({ ...sin, aceptar: fallo("too_many_attempts", 429, 120) })),
    ).toEqual({ vista: "espera", mensaje: "Demasiados intentos. Espera 2 minutos." });
  });
  it("E-17 con otro error (500) → su texto, sin recargar", () => {
    expect(decidirInvitacion(con({ ...sin, aceptar: fallo("internal", 500) }))).toEqual({
      vista: "texto",
      mensaje: "Ocurrió un error inesperado.",
    });
  });
});

describe("fila 10: E-10 falla (no 401)", () => {
  it("→ error con su código y Reintentar", () => {
    const meError = { code: "internal", status: 500 };
    expect(decidirInvitacion(con({ meError }))).toEqual({ vista: "error_me", problema: meError });
  });
});
