// F6-02a · caso 18 (compartir y copiar el enlace)
import { describe, expect, it, vi } from "vitest";
import { copiarEnlace, compartirEnlace } from "./compartir";

const URL_ENLACE = "https://moneo.test/invitacion#t=abc";
const abort = () => Object.assign(new Error("cerrada"), { name: "AbortError" });

describe("c18 compartir", () => {
  it("c18 sin navigator.share → «no_disponible» (solo se ofrece Copiar)", async () => {
    expect(await compartirEnlace({}, URL_ENLACE)).toBe("no_disponible");
  });
  it("c18 comparte la url y devuelve «compartido»", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    expect(await compartirEnlace({ share }, URL_ENLACE)).toBe("compartido");
    expect(share).toHaveBeenCalledWith({ url: URL_ENLACE });
  });
  it("c18 cerrar la hoja (AbortError) NO es un error", async () => {
    const share = vi.fn().mockRejectedValue(abort());
    expect(await compartirEnlace({ share }, URL_ENLACE)).toBe("cancelado");
  });
  it("c18 otro fallo de share sí es un error", async () => {
    const share = vi.fn().mockRejectedValue(new Error("boom"));
    expect(await compartirEnlace({ share }, URL_ENLACE)).toBe("error");
  });
});

describe("c18 copiar", () => {
  it("c18 copia con writeText y devuelve true", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await copiarEnlace({ writeText }, URL_ENLACE)).toBe(true);
    expect(writeText).toHaveBeenCalledWith(URL_ENLACE);
  });
  it("c18 si copiar falla o no existe → false (el enlace queda visible)", async () => {
    expect(
      await copiarEnlace({ writeText: vi.fn().mockRejectedValue(new Error("x")) }, URL_ENLACE),
    ).toBe(false);
    expect(await copiarEnlace(undefined, URL_ENLACE)).toBe(false);
  });
});
