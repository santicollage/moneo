// F5-07d2 (correcciones) · `/confirmar`: cuándo el enlace ya se gastó y la persona necesita las dos salidas.
import { describe, expect, it } from "vitest";
import { destinoTrasError } from "./resultado";

const p = (code: string, status: number, rules?: string[]) => ({ code, status, rules });

describe("destinoTrasError", () => {
  it.each([
    ["enlace usado o vencido", p("link_invalid", 400), "enlace_gastado"],
    [
      "contraseña igual a la anterior",
      p("invalid_request", 400, ["same_password"]),
      "enlace_gastado",
    ],
    [
      "contraseña débil para Supabase",
      p("invalid_request", 400, ["weak_password"]),
      "enlace_gastado",
    ],
    ["error interno", p("internal", 500), "enlace_gastado"],
    ["servicio caído", p("unavailable", 503), "enlace_gastado"],
    [
      "datos inválidos que no llegaron a Supabase",
      p("invalid_request", 400, ["too_short"]),
      "formulario",
    ],
    ["400 sin reglas", p("invalid_request", 400), "formulario"],
    ["demasiados intentos (antes de gastar el enlace)", p("too_many_attempts", 429), "formulario"],
    ["servidor ocupado (antes de gastar el enlace)", p("busy", 503), "formulario"],
    ["sin conexión", p("network", 0), "formulario"],
    [
      "reglas mezcladas con una de contraseña",
      p("invalid_request", 400, ["too_short", "same_password"]),
      "enlace_gastado",
    ],
    ["enlace usado, aunque traiga reglas", p("link_invalid", 400, ["too_short"]), "enlace_gastado"],
    ["origen no permitido (se rechaza antes de todo)", p("origin_mismatch", 403), "formulario"],
    ["otro 4xx", p("forbidden", 403), "formulario"],
  ] as const)("%s → %s", (_n, problema, esperado) => {
    expect(destinoTrasError(problema)).toBe(esperado);
  });
});
