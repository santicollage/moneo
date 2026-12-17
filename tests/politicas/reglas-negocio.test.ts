// G5 [g1] · cada regla de negocio (RN-02 a RN-26) tiene una prueba con su ID en el título de un `it`, `test` o `describe`.
// RN-01 es manual y no se exige. Un ID que solo aparece en un comentario no cuenta (la expresión va anclada al
// inicio de línea). No ve los títulos de `it.each`: aceptable, ninguna regla depende solo de ellos.
// La lista de archivos sale de `git ls-files` (FP-D1): lo local no cuenta.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const TITULO = /^[ \t]*(?:it|test|describe)\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/gm;
const ID_RN = /\bRN-(\d{2})\b/g;
const PRIMERA = 2;
const ULTIMA = 26;

/** Los títulos de `it`, `test` y `describe` de un código fuente (función pura). */
function titulos(codigo: string): string[] {
  return [...codigo.matchAll(TITULO)].map((m) => m[2] ?? "");
}

/** Los números de RN que aparecen en alguno de los títulos. */
function idsEnTitulos(lista: readonly string[]): Set<number> {
  const ids = new Set<number>();
  for (const t of lista) for (const m of t.matchAll(ID_RN)) ids.add(Number(m[1]));
  return ids;
}

/** Las reglas RN-02…RN-26 que ningún título nombra, como «RN-05». */
function faltantes(lista: readonly string[]): string[] {
  const hay = idsEnTitulos(lista);
  const falta: string[] = [];
  for (let n = PRIMERA; n <= ULTIMA; n++) {
    if (!hay.has(n)) falta.push(`RN-${String(n).padStart(2, "0")}`);
  }
  return falta;
}

const PROPIO = "tests/politicas/reglas-negocio.test.ts";
const archivos = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
})
  .split("\n")
  .map((l) => l.trim().replaceAll("\\", "/"))
  .filter((l) => l !== "")
  .filter((l) => /^(src|tests)\/.*\.test\.ts$/.test(l))
  .filter(
    (l) =>
      !l.startsWith("tests/pooler-real/") && !l.startsWith("tests/auth-local/") && l !== PROPIO,
  );

const todos = archivos.flatMap((a) => titulos(readFileSync(a, "utf8")));

describe("G5 [g1] cada regla de negocio (RN-02 a RN-26) tiene una prueba con su ID en el título", () => {
  it("no vacuidad: más de 50 archivos de prueba y más de 500 títulos", () => {
    expect(archivos.length).toBeGreaterThan(50);
    expect(todos.length).toBeGreaterThan(500);
  });

  it("RN-02 a RN-26 aparecen cada una en al menos un título", () => {
    expect(
      faltantes(todos),
      `Reglas sin una prueba con su ID en el título: ${faltantes(todos).join(", ")}`,
    ).toEqual([]);
  });

  it("control: un ID solo en un comentario `//` o ` * ` no cuenta", () => {
    const codigo = [
      '// it("RN-05 comentado", () => {})',
      ' * it("RN-05 en un bloque", () => {})',
      '  /* describe("RN-05 otro") */',
    ].join("\n");
    expect(titulos(codigo)).toEqual([]);
    expect(faltantes(titulos(codigo))).toContain("RN-05");
  });

  it("control: `it(` con el título en la línea siguiente sí cuenta", () => {
    const codigo =
      'it(\n  "RN-05 título en otra línea",\n  () => {},\n);\n  describe(`RN-11 [x]`, () => {});';
    expect(titulos(codigo)).toEqual(["RN-05 título en otra línea", "RN-11 [x]"]);
    expect([...idsEnTitulos(titulos(codigo))].sort((a, b) => a - b)).toEqual([5, 11]);
  });

  it("control: una lista sin RN-05 la reporta como faltante (y solo esa)", () => {
    const lista = Array.from(
      { length: ULTIMA - PRIMERA + 1 },
      (_, i) => `RN-${String(i + PRIMERA).padStart(2, "0")} x`,
    ).filter((t) => !t.startsWith("RN-05"));
    expect(faltantes(lista)).toEqual(["RN-05"]);
    expect(faltantes([...lista, "RN-05 [c1] algo"])).toEqual([]);
  });
});
