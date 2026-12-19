// F6-02b correcciones · caso 48 (U): un correo largo se parte solo después de «+», «@» y «.», sin tocar el texto
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Correo, partesDeCorreo } from "./correo";

const CORREO = "santiagourregolaya+p1219a@gmail.com";
const sinEtiquetas = (html: string) => html.replace(/<[^>]*>/g, "");

describe("c48 Correo", () => {
  it("c48 los cortes posibles son solo después de «+», «@» y «.»", () => {
    expect(partesDeCorreo(CORREO)).toEqual(["santiagourregolaya+", "p1219a@", "gmail.", "com"]);
  });

  it("c48 las partes juntas son el correo: sin espacios agregados ni caracteres perdidos", () => {
    for (const valor of [CORREO, "a.b.c@d.e", "ana", "", "+@.", "nombre.largo+x@mi-casa.co"]) {
      expect(partesDeCorreo(valor).join("")).toBe(valor);
    }
  });

  it("c48 ninguna parte queda vacía y todas menos la última terminan en un separador", () => {
    const partes = partesDeCorreo("a..b@@c++d");
    expect(partes.every((p) => p.length > 0)).toBe(true);
    for (const p of partes.slice(0, -1)) expect(p).toMatch(/[+@.]$/);
  });

  it("c48 el HTML lleva un <wbr> entre parte y parte y el texto visible es idéntico", () => {
    const html = renderToStaticMarkup(createElement(Correo, { valor: CORREO }));
    expect(html).toBe("santiagourregolaya+<wbr/>p1219a@<wbr/>gmail.<wbr/>com");
    expect(html.match(/<wbr\/?>/g)).toHaveLength(3);
    expect(sinEtiquetas(html)).toBe(CORREO);
    expect(html).not.toMatch(/\s<wbr|<wbr\/?>\s/);
  });

  it("c48 un texto sin separadores no lleva <wbr>", () => {
    const html = renderToStaticMarkup(createElement(Correo, { valor: "Ana" }));
    expect(html).not.toContain("<wbr");
    expect(sinEtiquetas(html)).toBe("Ana");
  });
});
