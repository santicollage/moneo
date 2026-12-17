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

// ───────── F6-01b ─────────
describe("c39 nada se pinta como HTML", () => {
  it("c39 sin dangerouslySetInnerHTML en src/app (y la prueba sí leyó archivos)", () => {
    const todos = leidos();
    expect(todos.length).toBeGreaterThan(15);
    expect(todos.some(({ f }) => f.endsWith(".tsx"))).toBe(true);
    const malos = todos.filter(({ codigo }) => /dangerouslySetInnerHTML/.test(codigo));
    expect(malos.map((m) => m.f)).toEqual([]);
  });
});

describe("c45 al entrar se vacía la caché antes de navegar", () => {
  const casos = [
    ["src/app/entrar/formulario.tsx", "E-05"],
    ["src/app/confirmar/confirmar.tsx", "E-04"],
  ] as const;

  it.each(casos)(
    "c45 %s: vaciarAlEntrar va dentro de `if (r.ok)` y antes de router.replace",
    (f, id) => {
      const codigo = sinComentarios(readFileSync(f, "utf8"));
      expect(codigo).toContain(`"${id}"`);
      expect(codigo.match(/vaciarAlEntrar\(/g)).toHaveLength(1);
      const ok = codigo.indexOf("if (r.ok)");
      const vaciar = codigo.indexOf("vaciarAlEntrar(");
      const navegar = codigo.indexOf("router.replace(", ok);
      expect(ok).toBeGreaterThan(-1);
      expect(vaciar).toBeGreaterThan(ok);
      expect(navegar).toBeGreaterThan(vaciar);
    },
  );
});

describe("c41 la menta es relleno, nunca texto, borde ni trazo (regla 1)", () => {
  const MENTA_MALA =
    /(?<![\w-])(?:[\w-]+:)*(?:text|border|ring|stroke|outline|fill|decoration|divide|accent|caret|from|to|via|shadow|placeholder)-highlight(?![\w-])/;
  it("la regla distingue lo prohibido de lo permitido", () => {
    for (const mala of [
      "text-highlight",
      "hover:text-highlight",
      "border-highlight",
      "ring-highlight",
      "stroke-highlight",
      "from-highlight",
      "via-highlight",
      "to-highlight",
      "shadow-highlight",
      "placeholder-highlight",
    ]) {
      expect(MENTA_MALA.test(mala), mala).toBe(true);
    }
    for (const buena of [
      "text-highlight-foreground",
      "bg-highlight",
      "bg-highlight/50",
      "fill-highlight-foreground",
    ]) {
      expect(MENTA_MALA.test(buena), buena).toBe(false);
    }
  });
  it("c41 ningún archivo de src/app la usa mal", () => {
    const todos = leidos();
    expect(todos.length).toBeGreaterThan(15);
    const malos = todos.filter(({ codigo }) => MENTA_MALA.test(codigo));
    expect(malos.map((m) => m.f)).toEqual([]);
  });
  it("c41 el literal de la menta (#3fffdc) solo vive en globals.css", () => {
    const sueltos = leidos().filter(({ codigo }) => /#3fffdc/i.test(codigo));
    expect(sueltos.map((m) => m.f)).toEqual([]);
  });
});
