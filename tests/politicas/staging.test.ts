/**
 * F5-07a · D1 · Política de la matriz contra staging (`tests/staging`):
 *   - el proyecto `staging` de Vitest existe, con los plazos de `pooler-real`, y ningún `*.staging.ts` cae en `unit`
 *     ni en `integration` (no entra en `pnpm test` ni en el CI); `tests/staging/*.test.ts` sí entra en `unit`;
 *   - todo `*.staging.ts` importa y llama a la guardia ANTES de pedir nada (la lista sale de `git ls-files`, FP-D1);
 *   - el único `fetch` del script (`_cliente.ts`) va después de la guardia;
 *   - las pruebas solo leen `process.env`: nunca el archivo de credenciales ni un literal con forma de secreto;
 *   - D3: toda escritura permitida se puede probar con `{"__matriz":1}` y dar 400 (su cuerpo no es válido), salvo E-06 y E-07.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { matchesGlob, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { RUTAS } from "../../src/contracts/shared/routes";

type Proyecto = {
  test?: {
    name?: string;
    include?: string[];
    fileParallelism?: boolean;
    testTimeout?: number;
    hookTimeout?: number;
  };
};
const config = (await import(pathToFileURL(resolve("vitest.config.mts")).href)) as {
  default: { test?: { projects?: Proyecto[] } };
};
const proyectos = (config.default.test?.projects ?? []).map((p) => p.test ?? {});
const de = (nombre: string) => proyectos.find((p) => p.name === nombre);
const incluye = (nombre: string, ruta: string) =>
  (de(nombre)?.include ?? []).some((g) => matchesGlob(ruta, g));

/** Los archivos del repositorio (versionados o nuevos y no ignorados): lo local no cuenta. */
const archivos = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l !== "");

const STAGING = archivos.filter((f) => /^tests\/staging\/[^/]+\.staging\.ts$/.test(f)).sort();
const leer = (ruta: string) => readFileSync(ruta, "utf8");

describe("F5-07a [D1] proyecto `staging` de Vitest", () => {
  it("incluye solo los `*.staging.ts`, sin paralelismo y con los plazos de `pooler-real`", () => {
    const s = de("staging");
    expect(s).toBeDefined();
    expect(s?.include).toEqual(["tests/staging/**/*.staging.ts"]);
    expect(s?.fileParallelism).toBe(false);
    expect(s?.testTimeout).toBe(de("pooler-real")?.testTimeout);
    expect(s?.hookTimeout).toBe(de("pooler-real")?.hookTimeout);
  });

  it.each(STAGING)("%s corre en `staging` y no en `unit` ni en `integration`", (ruta) => {
    expect(incluye("staging", ruta)).toBe(true);
    expect(incluye("unit", ruta)).toBe(false);
    expect(incluye("integration", ruta)).toBe(false);
  });

  it("c15: `tests/staging/guardia.test.ts` entra en `unit` (y en `pnpm test`), no en `staging`", () => {
    expect(incluye("unit", "tests/staging/guardia.test.ts")).toBe(true);
    expect(incluye("staging", "tests/staging/guardia.test.ts")).toBe(false);
  });

  it("package.json: `test:staging` corre el proyecto y ni `pnpm test` ni la integración lo corren", () => {
    const paquete = JSON.parse(leer("package.json")) as { scripts: Record<string, string> };
    expect(paquete.scripts["test:staging"]).toBe("vitest run --project staging");
    expect(paquete.scripts.test).not.toContain("staging");
    expect(paquete.scripts["test:integration"]).not.toContain("staging");
  });
});

describe("F5-07a [D1] toda prueba contra staging pasa por la guardia", () => {
  it("no vacuidad: están los cinco archivos (los tres de la matriz y los dos de F5-07d1) (la lista sale de `git ls-files`)", () => {
    expect(STAGING).toEqual([
      "tests/staging/ataques.staging.ts",
      "tests/staging/idor.staging.ts",
      "tests/staging/intentos.staging.ts",
      "tests/staging/matriz.staging.ts",
      "tests/staging/sesion.staging.ts",
    ]);
  });

  it.each(STAGING)(
    "%s importa la guardia y la llama antes de usar el cliente o el mundo",
    (ruta) => {
      const fuente = leer(ruta);
      expect(fuente).toMatch(/import\s*\{[^}]*\bexigirStaging\b[^}]*\}\s*from\s*"\.\/_guardia"/);
      const llamada = fuente.indexOf("exigirStaging(");
      expect(llamada).toBeGreaterThan(-1);
      for (const uso of ["crearCliente(", "abrirMundo(", "fetch("]) {
        const i = fuente.indexOf(uso);
        if (i !== -1) expect(i, `${uso} va antes que la guardia`).toBeGreaterThan(llamada);
      }
    },
  );

  it("`_cliente.ts`: la guardia va antes del primer `fetch(` y el origen sale de ella", () => {
    const fuente = leer("tests/staging/_cliente.ts");
    const guardia = fuente.indexOf("exigirStaging(");
    expect(guardia).toBeGreaterThan(-1);
    expect(fuente.indexOf("fetch(")).toBeGreaterThan(guardia);
  });

  it("`_guardia.ts` rechaza producción de forma explícita", () => {
    const fuente = leer("tests/staging/_guardia.ts");
    expect(fuente).toContain("https://moneo.vercel.app");
    expect(fuente).toMatch(/producci/i);
  });
});

describe("F5-07a [D2] las pruebas solo leen el entorno", () => {
  const TODOS = archivos.filter((f) => /^tests\/staging\/.+\.ts$/.test(f));

  it("hay archivos que revisar", () => {
    expect(TODOS.length).toBeGreaterThanOrEqual(6);
  });

  it.each(TODOS)(
    "%s no lee el archivo de credenciales ni lleva literales con forma de secreto",
    (ruta) => {
      const fuente = leer(ruta);
      expect(fuente).not.toMatch(/staging-matriz/);
      // Solo process.env: ni el JSON ni ningún archivo (el lector del JSON es scripts-local/staging.mjs, que no va al repo).
      expect(fuente).not.toMatch(/from "node:fs"|\brequire\(/);
      // Regla de gitleaks de F4-04c: ningún literal entre comillas después de un nombre con TOKEN, KEY, SECRET o PASSWORD.
      expect(fuente).not.toMatch(/(token|key|secret|password)\w*["']?\s*[:=]\s*["'`][^"'`]+["'`]/i);
    },
  );
});

describe("F5-07a [D3] las escrituras permitidas se prueban con un cuerpo inválido", () => {
  const ESCRITURAS = Object.values(RUTAS).filter((r) => r.method !== "GET");
  const MARCA = { __matriz: 1 };

  it("hay 46 rutas y 28 o más escrituras (no vacuidad)", () => {
    expect(Object.keys(RUTAS)).toHaveLength(46);
    expect(ESCRITURAS.length).toBeGreaterThanOrEqual(28);
  });

  it("solo E-06 y E-07 son escrituras sin `input`", () => {
    const sinInput = ESCRITURAS.filter((r) => !("input" in r)).map((r) => r.id);
    expect(sinInput.sort()).toEqual(["E-06", "E-07"]);
  });

  it.each(ESCRITURAS.filter((r) => "input" in r))(
    '$id: `{"__matriz":1}` no es un cuerpo válido (da 400 y no escribe nada)',
    (ruta) => {
      const esquema = (ruta as { input: { safeParse: (v: unknown) => { success: boolean } } })
        .input;
      expect(esquema.safeParse(MARCA).success).toBe(false);
    },
  );

  it("E-29 declara la cabecera de idempotencia (la matriz la manda válida)", () => {
    expect("headers" in RUTAS["E-29"]).toBe(true);
  });
});
