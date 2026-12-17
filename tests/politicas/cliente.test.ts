// F6-01a · casos 23, 24 y 34 (políticas del cliente de la interfaz)
// 23: todo código de CATALOGO tiene su texto. 24: nada de src/app (salvo la API) importa el servidor
// ni llama a fetch fuera del cliente. 34: nada en src/app guarda datos en el navegador.
// Las reglas ARQ-12, ARQ-13 y ARQ-14 de eslint hacen lo mismo con su propia prueba; esta lee el repo real.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CATALOGO } from "@/server/shared/http/problem";
import { TEXTOS } from "../../src/app/_cliente/textos";

/** Archivos de src/app (sin src/app/api) según git, no según las carpetas (lo local no cuenta). */
function archivosDeLaInterfaz(): string[] {
  const lista = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "src/app"],
    { encoding: "utf8" },
  );
  return lista.split(/\r?\n/).filter((f) => /\.(ts|tsx)$/.test(f) && !f.startsWith("src/app/api/"));
}
function sinComentarios(codigo: string): string {
  return codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
}
const leidos = () =>
  archivosDeLaInterfaz().map((f) => ({ f, codigo: sinComentarios(readFileSync(f, "utf8")) }));

describe("c23 textos en español", () => {
  it("c23 todo código de CATALOGO tiene su texto en el cliente", () => {
    const sinTexto = Object.keys(CATALOGO).filter((c) => !TEXTOS[c]);
    expect(sinTexto).toEqual([]);
  });

  it("c23 los códigos propios del cliente también", () => {
    for (const c of ["network", "sin_respuesta", "respuesta_inesperada"]) {
      expect(TEXTOS[c], c).toBeTruthy();
    }
  });

  it("c23 son frases cortas, de tú, sin tecnicismos ni promesas de que algo se guardó", () => {
    for (const [codigo, texto] of Object.entries(TEXTOS)) {
      expect(texto, codigo).toMatch(/[.!?]$/);
      expect(texto.length, codigo).toBeLessThanOrEqual(140);
      expect(texto, codigo).not.toMatch(
        /\b(HTTP|JSON|API|token|idempoten|Zod|SQL|null|undefined)\b/i,
      );
      if (!["respuesta_inesperada", "sin_respuesta"].includes(codigo))
        expect(texto, codigo).not.toMatch(/se guard/i);
    }
  });

  it("c23 no sobran textos de códigos que no existen (salvo los del cliente)", () => {
    const propios = new Set(["network", "sin_respuesta", "respuesta_inesperada"]);
    const sobran = Object.keys(TEXTOS).filter((c) => !(c in CATALOGO) && !propios.has(c));
    expect(sobran).toEqual([]);
  });
});

describe("c24 la interfaz no toca el servidor ni usa fetch directo", () => {
  it("c24 nada de src/app importa @/server", () => {
    const malos = leidos().filter(({ codigo }) =>
      /from\s+["'](@\/server|(\.\.?\/)+([\w-]+\/)*server)(\/|["'])/.test(codigo),
    );
    expect(malos.map((m) => m.f)).toEqual([]);
  });

  it("c24 solo el cliente (api.ts) llama a fetch", () => {
    const malos = leidos().filter(
      ({ f, codigo }) =>
        f !== "src/app/_cliente/api.ts" &&
        /(^|[^.\w])fetch\s*\(|\b(window|globalThis|self)\s*\.\s*fetch\b/.test(codigo),
    );
    expect(malos.map((m) => m.f)).toEqual([]);
  });

  it("c24 api.ts sí existe y es el único con fetch", () => {
    const api = leidos().find((l) => l.f === "src/app/_cliente/api.ts");
    expect(api?.codigo).toMatch(/fetch\s*\(/);
  });

  it("c24 `llamar` ya no existe en ninguna parte de src/app", () => {
    const malos = leidos().filter(({ codigo }) => /\bllamar\b/.test(codigo));
    expect(malos.map((m) => m.f)).toEqual([]);
  });
});

describe("c34 nada se guarda en el navegador", () => {
  it("c34 sin localStorage, sessionStorage ni indexedDB", () => {
    const malos = leidos().filter(({ codigo }) =>
      /\b(localStorage|sessionStorage|indexedDB)\b/.test(codigo),
    );
    expect(malos.map((m) => m.f)).toEqual([]);
  });

  it("c34 sin la persistencia de TanStack Query", () => {
    const malos = leidos().filter(({ codigo }) => /@tanstack\/[\w-]*persist/.test(codigo));
    expect(malos.map((m) => m.f)).toEqual([]);
  });
});
