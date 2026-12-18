// F6-02a · casos 7, 8, 9 (tabla de /empezar, crear: E-11)
import { describe, expect, it } from "vitest";
import { decidirCreacion, type Recarga, type RespuestaCrear } from "./decision";

const OK: RespuestaCrear = { ok: true };
const fallo = (code: string, status: number): RespuestaCrear => ({
  ok: false,
  problema: { code, status },
});
const PLAN = { accion: "ir", destino: "/plan" };

describe("fila 1: 201", () => {
  it("c6 la recarga aún no llegó → recargar", () => {
    expect(decidirCreacion({ respuesta: OK, recarga: "pendiente" })).toEqual({
      accion: "recargar",
    });
  });
  it("c6 con espacio → /plan", () => {
    expect(decidirCreacion({ respuesta: OK, recarga: "con_espacio" })).toEqual(PLAN);
  });
  it.each<Recarga>(["fallo", "sin_espacio"])(
    "c7 la recarga da %s → «Tu espacio se creó» y Reintentar, NUNCA el formulario",
    (recarga) => {
      expect(decidirCreacion({ respuesta: OK, recarga })).toEqual({ accion: "creado_sin_recarga" });
    },
  );
});

describe("fila 2: 409 already_in_space", () => {
  const r = fallo("already_in_space", 409);
  it("c9 recarga pendiente → recargar", () => {
    expect(decidirCreacion({ respuesta: r, recarga: "pendiente" })).toEqual({ accion: "recargar" });
  });
  it("c9 con espacio → /plan", () => {
    expect(decidirCreacion({ respuesta: r, recarga: "con_espacio" })).toEqual(PLAN);
  });
});

describe("fila 3: sin_respuesta o busy", () => {
  it.each([fallo("sin_respuesta", 0), fallo("busy", 503)])("c8 %j recarga primero", (r) => {
    expect(decidirCreacion({ respuesta: r, recarga: "pendiente" })).toEqual({ accion: "recargar" });
  });
  it.each([fallo("sin_respuesta", 0), fallo("busy", 503)])("c8 %j con espacio → /plan", (r) => {
    expect(decidirCreacion({ respuesta: r, recarga: "con_espacio" })).toEqual(PLAN);
  });
  it("c8 sin espacio → el formulario con el texto dudoso", () => {
    expect(
      decidirCreacion({ respuesta: fallo("sin_respuesta", 0), recarga: "sin_espacio" }),
    ).toEqual({
      accion: "formulario",
      mensaje: "No sabemos si se guardó. Revisa antes de repetir.",
    });
  });
  it("c8 si la recarga también falla → el formulario con el texto dudoso (busy de escritura)", () => {
    const busy = { ok: false, problema: { code: "busy", status: 503, escritura: true } } as const;
    expect(decidirCreacion({ respuesta: busy, recarga: "fallo" })).toEqual({
      accion: "formulario",
      mensaje: "El servidor está ocupado y no sabemos si se guardó. Revisa antes de repetir.",
    });
  });
});

describe("fila 4: otro error", () => {
  it.each([fallo("invalid_request", 400), fallo("internal", 500), fallo("forbidden", 403)])(
    "%j → el formulario con el texto del error, sin recargar",
    (r) => {
      const d = decidirCreacion({ respuesta: r, recarga: "pendiente" });
      expect(d.accion).toBe("formulario");
      expect(d).toMatchObject({ mensaje: expect.any(String) });
      expect((d as { mensaje: string }).mensaje.length).toBeGreaterThan(5);
    },
  );
});
