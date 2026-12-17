// F6-01a · caso 27 (el 429 muestra cuánto esperar) y textos de la tabla de comportamiento
import { describe, expect, it } from "vitest";
import { textoDeProblema } from "./textos";

const p429 = (retryAfter?: number) => ({
  code: "too_many_attempts",
  status: 429,
  ...(retryAfter === undefined ? {} : { retryAfter }),
});

describe("c27 el 429 muestra cuánto esperar", () => {
  it.each([
    [1, "Demasiados intentos. Espera 1 segundo."],
    [30, "Demasiados intentos. Espera 30 segundos."],
    [59, "Demasiados intentos. Espera 59 segundos."],
    [60, "Demasiados intentos. Espera 1 minuto."],
    [61, "Demasiados intentos. Espera 2 minutos."],
    [120, "Demasiados intentos. Espera 2 minutos."],
  ])("c27 Retry-After %i", (segundos, esperado) => {
    expect(textoDeProblema(p429(segundos))).toBe(esperado);
  });
  it("c27 sin Retry-After (o en 0) queda el texto de siempre", () => {
    expect(textoDeProblema(p429())).toBe("Demasiados intentos. Espera unos minutos.");
    expect(textoDeProblema(p429(0))).toBe("Demasiados intentos. Espera unos minutos.");
  });
  it("el código de la petición se agrega al final", () => {
    expect(textoDeProblema({ ...p429(30), requestId: "r-1" })).toBe(
      "Demasiados intentos. Espera 30 segundos. (código r-1)",
    );
  });
});

describe("tabla · conflictos", () => {
  it.each(["version_conflict", "balance_changed"])("%s tiene su texto propio", (code) => {
    const t = textoDeProblema({ code, status: 409 });
    expect(t).not.toBe("Ocurrió un error inesperado.");
    expect(t).toMatch(/^(Alguien cambió|El saldo cambió)/);
  });
});

describe("K2 busy: el texto depende de si fue una escritura", () => {
  it("K2 lectura y auth: el de siempre", () => {
    expect(textoDeProblema({ code: "busy", status: 503 })).toBe(
      "El servidor está ocupado. Intenta de nuevo en un momento.",
    );
  });
  it("K2 escritura: no invita a repetir", () => {
    expect(textoDeProblema({ code: "busy", status: 503, escritura: true })).toBe(
      "El servidor está ocupado y no sabemos si se guardó. Revisa antes de repetir.",
    );
  });
  it("K2 el código de la petición se agrega al final", () => {
    expect(textoDeProblema({ code: "busy", status: 503, escritura: true, requestId: "r-2" })).toBe(
      "El servidor está ocupado y no sabemos si se guardó. Revisa antes de repetir. (código r-2)",
    );
  });
});

describe("K5 textos aprobados por el autor", () => {
  it.each([
    [
      "holder_inactive",
      "El titular de esta cuenta ya no está en el espacio, así que no se puede desarchivar.",
    ],
    ["resource_archived", "Esto está archivado. Desarchívalo para poder cambiarlo."],
    [
      "has_movements",
      "La cuenta ya tiene movimientos, así que no se puede borrar. Puedes archivarla.",
    ],
    ["not_editable", "Un ajuste de saldo no se edita. Anúlalo y haz otro."],
  ])("K5 %s", (code, texto) => {
    expect(textoDeProblema({ code, status: 409 })).toBe(texto);
  });
});
