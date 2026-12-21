// F6-01b · caso 41 (U): los tokens de globals.css cumplen 4,8:1 en texto y 3,2:1 en componentes (WCAG 2.x).
// Lee el CSS real, resuelve los `var(--x)` y calcula el contraste: un valor cambiado en el CSS rompe esta prueba.
// Solo tema claro (DS-1): sin .dark, sin prefers-color-scheme, sin `color-scheme: light dark`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CSS = readFileSync("src/app/globals.css", "utf8");

function tokensDeRoot(css: string): Map<string, string> {
  const bloque = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
  const mapa = new Map<string, string>();
  for (const m of bloque.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) mapa.set(m[1]!, m[2]!.trim());
  return mapa;
}
const TOKENS = tokensDeRoot(CSS);

function resolver(nombre: string, vistos = new Set<string>()): string {
  const valor = TOKENS.get(nombre);
  if (valor === undefined) throw new Error(`falta el token --${nombre} en :root`);
  const alias = /^var\(--([\w-]+)\)$/.exec(valor);
  if (!alias) return valor;
  if (vistos.has(nombre)) throw new Error(`alias circular en --${nombre}`);
  return resolver(alias[1]!, new Set(vistos).add(nombre));
}

function luminancia(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`no es un color #rrggbb: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1]!.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contraste(a: string, b: string): number {
  const [x, y] = [luminancia(resolver(a)), luminancia(resolver(b))].sort((p, q) => q - p) as [
    number,
    number,
  ];
  return (x + 0.05) / (y + 0.05);
}

const TEXTO = 4.8;
const COMPONENTE = 3.2;
const SKY = ["sky-1", "sky-2", "sky-3", "sky-4"];
const SUPERFICIES_GRUPO = [
  "group-necesidades-surface",
  "group-deseos-surface",
  "group-ahorro-surface",
  "group-inversion-surface",
];
const GRUPOS = ["group-necesidades", "group-deseos", "group-ahorro", "group-inversion"];

const PARES_TEXTO: [string, string][] = [
  ...["background", "card", "muted", "info-surface", ...SUPERFICIES_GRUPO].map(
    (f) => ["foreground", f] as [string, string],
  ),
  ...["background", "card", "muted", "field"].map(
    (f) => ["muted-foreground", f] as [string, string],
  ),
  ...SKY.map((f) => ["foreground", f] as [string, string]),
  ["highlight-foreground", "highlight"],
  ["primary-foreground", "primary"],
  ["primary", "card"],
  ["primary-muted", "primary"],
  ["warning-foreground", "warning-surface"],
  ["warning-foreground", "card"],
  ["danger-foreground", "danger-surface"],
  ["danger-foreground", "card"],
  ["success-foreground", "success-surface"],
  ["primary-foreground", "destructive"],
  ["nav-foreground", "nav"],
  ["nav-active-foreground", "nav-active"],
  ["foreground", "field"],
  ["card-foreground", "card"],
  ["primary-foreground", "nav"],
  ["popover-foreground", "popover"],
  ["foreground", "popover"],
];

const PARES_COMPONENTE: [string, string][] = [
  ["input", "card"],
  ["input", "field"],
  ["input", "background"],
  ["ring", "background"],
  ["ring", "card"],
  ["ring", "highlight"],
  ["ring", "sky-1"],
  ["nav-ring", "nav"],
  ["nav-active", "nav"], // F6-03a c53: el signo «+»
  ["ring", "field"],
  ["ring", "popover"],
  ["input", "popover"],
  ["primary", "field"],
  ["primary", "bar-track"],
  ["warning", "bar-track"],
  ["destructive", "bar-track"],
  ...GRUPOS.map((g) => [g, "card"] as [string, string]),
];

describe("c41 contraste de texto (≥ 4,8:1)", () => {
  it("la prueba leyó los tokens del CSS", () => {
    expect(TOKENS.size).toBeGreaterThan(40);
    expect(resolver("highlight")).toBe("#3fffdc");
  });
  it.each(PARES_TEXTO)("c41 %s sobre %s", (texto, fondo) => {
    expect(contraste(texto, fondo)).toBeGreaterThanOrEqual(TEXTO);
  });
});

describe("c41 contraste de componentes (≥ 3,2:1)", () => {
  it.each(PARES_COMPONENTE)("c41 %s sobre %s", (a, b) => {
    expect(contraste(a, b)).toBeGreaterThanOrEqual(COMPONENTE);
  });
});

describe("c41 la menta no es texto (1,2:1 sobre crema y tarjeta)", () => {
  it("c41 sobre crema y tarjeta no llega ni a 1,5:1: por eso solo es relleno", () => {
    expect(contraste("highlight", "background")).toBeLessThan(1.5);
    expect(contraste("highlight", "card")).toBeLessThan(1.5);
  });
});

describe("c41 solo tema claro (DS-1)", () => {
  it("c41 sin .dark, sin prefers-color-scheme y sin `color-scheme: light dark`", () => {
    expect(CSS).not.toMatch(/\.dark\b/);
    expect(CSS).not.toMatch(/prefers-color-scheme/);
    expect(CSS).not.toMatch(/color-scheme:\s*light\s+dark/);
    expect(CSS).toMatch(/color-scheme:\s*light\s*;/);
  });
});

describe("c54 / EN-38 escala de encabezados (en @layer base)", () => {
  const base = /@layer base\s*\{([\s\S]*?)\n\}/.exec(CSS)?.[1] ?? "";
  const regla = (sel: string) => {
    const inicio = base.search(new RegExp(`(^|\\n)\\s*${sel}\\s*\\{`));
    return inicio < 0 ? "" : (base.slice(inicio).split("}")[0] ?? "");
  };
  it("c54 h1: display de 30 px; h2: display de 20 px; h3: 16 px de peso medio; todos en foreground", () => {
    expect(regla("h1")).toMatch(/font-size:\s*1\.875rem/);
    expect(regla("h2")).toMatch(/font-family:\s*var\(--font-display\)/);
    expect(regla("h2")).toMatch(/font-size:\s*1\.25rem/);
    expect(regla("h3")).toMatch(/font-size:\s*1rem/);
    expect(regla("h3")).toMatch(/font-weight:\s*500/);
    for (const h of ["h1", "h2", "h3"]) expect(regla(h), h).toMatch(/color:\s*var\(--foreground\)/);
  });
  it("c54 los encabezados van en foreground sobre card: el par ya está en la prueba de contraste", () => {
    expect(contraste("foreground", "card")).toBeGreaterThanOrEqual(TEXTO);
  });
});
