// F6-02a · casos 19, 28 y 31 (la lectura del fragmento `#t=…`; S-6)
import { describe, expect, it } from "vitest";
import { leerTokenDelFragmento } from "./fragmento";

describe("c19 lectura del fragmento", () => {
  it("c19 #t=abc → abc", () => {
    expect(leerTokenDelFragmento("#t=abc")).toBe("abc");
  });
  it.each(["", "#", "#t=", "#x=abc", "#t", "abc"])("c19 %j → sin token", (hash) => {
    expect(leerTokenDelFragmento(hash)).toBeNull();
  });
  it("c19 conserva los caracteres del token (base64url) y descarta otros parámetros", () => {
    expect(leerTokenDelFragmento("#t=Ab-_9&otro=1")).toBe("Ab-_9");
  });
  it("c19 un token de más de 128 caracteres no es un token posible", () => {
    expect(leerTokenDelFragmento(`#t=${"a".repeat(129)}`)).toBeNull();
    expect(leerTokenDelFragmento(`#t=${"a".repeat(128)}`)).toBe("a".repeat(128));
  });
  it("c28 el último fragmento manda (otro enlace en la misma pestaña)", () => {
    expect(leerTokenDelFragmento("#t=nuevo")).toBe("nuevo");
  });
});
