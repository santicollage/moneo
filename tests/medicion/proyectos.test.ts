/**
 * F5-05d · La configuración de Vitest: el proyecto `medicion` existe, NO fija `MONEO_INVARIANTE_TX` y ningún `*.medicion.ts` cae en
 * `unit` ni en `integration` (la medición no entra en `pnpm test`, en `test:integration` ni en el CI). Las piezas puras
 * (`tests/medicion/*.test.ts`) sí entran en `unit`.
 */
import { matchesGlob, resolve } from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pathToFileURL } from "node:url";

type Proyecto = {
  test?: {
    name?: string;
    include?: string[];
    env?: Record<string, string>;
    fileParallelism?: boolean;
    testTimeout?: number;
    hookTimeout?: number;
  };
};
// Se importa por URL (no por ruta con extensión .mts, que tsc no permite) y se lee su lista de proyectos.
const config = (await import(pathToFileURL(resolve("vitest.config.mts")).href)) as {
  default: { test?: { projects?: Proyecto[] } };
};
const proyectos = (config.default.test?.projects ?? []).map((p) => p.test ?? {});
const de = (nombre: string) => proyectos.find((p) => p.name === nombre);
const incluye = (nombre: string, ruta: string) =>
  (de(nombre)?.include ?? []).some((g) => matchesGlob(ruta, g));

const MEDICIONES = [
  "tests/medicion/dr.medicion.ts",
  "tests/medicion/e41.medicion.ts",
  "tests/medicion/r68.medicion.ts",
  "tests/medicion/r63.medicion.ts",
];

describe("F5-05d · proyectos de Vitest", () => {
  it("el proyecto `medicion` incluye solo los `*.medicion.ts`, sin paralelismo y con plazos de 1 h", () => {
    const m = de("medicion");
    expect(m).toBeDefined();
    expect(m?.include).toEqual(["tests/medicion/**/*.medicion.ts"]);
    expect(m?.fileParallelism).toBe(false);
    expect(m?.testTimeout).toBe(3_600_000);
    expect(m?.hookTimeout).toBe(3_600_000);
  });

  it("el proyecto `medicion` NO fija MONEO_INVARIANTE_TX (R68 la enciende y apaga por su cuenta)", () => {
    expect(de("medicion")?.env?.MONEO_INVARIANTE_TX).toBeUndefined();
  });

  it.each(MEDICIONES)("%s corre en `medicion` y no en `unit` ni en `integration`", (ruta) => {
    expect(incluye("medicion", ruta)).toBe(true);
    expect(incluye("unit", ruta)).toBe(false);
    expect(incluye("integration", ruta)).toBe(false);
  });

  it("las pruebas unitarias de tests/medicion/*.test.ts entran en `unit`, y no en `medicion`", () => {
    expect(incluye("unit", "tests/medicion/dr.test.ts")).toBe(true);
    expect(incluye("medicion", "tests/medicion/dr.test.ts")).toBe(false);
  });

  it("package.json tiene `test:medicion` = vitest run --project medicion, y `pnpm test` no la corre", () => {
    const paquete = JSON.parse(readFileSync("package.json", "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(paquete.scripts["test:medicion"]).toBe("vitest run --project medicion");
    expect(paquete.scripts.test).not.toContain("medicion");
    expect(paquete.scripts["test:integration"]).not.toContain("medicion");
  });
});

describe("F5-05d [C1] todo *.medicion.ts pasa por la guardia antes de conectar", () => {
  const archivos = readdirSync("tests/medicion").filter((f) => f.endsWith(".medicion.ts"));
  it("hay 5 mediciones (la de E-46, de F5-06b, incluida)", () => {
    expect([...archivos].sort()).toEqual([
      "dr.medicion.ts",
      "e41.medicion.ts",
      "estadisticas.medicion.ts",
      "r63.medicion.ts",
      "r68.medicion.ts",
    ]);
  });
  it.each(archivos)(
    "%s llama a prepararEntorno( antes de importar _servicios y no crea clientes por su cuenta",
    (archivo) => {
      const fuente = readFileSync(`tests/medicion/${archivo}`, "utf8");
      const guardia = fuente.indexOf("prepararEntorno(");
      expect(guardia).toBeGreaterThan(-1);
      const servicios = fuente.indexOf('await import("../integration/api/_servicios")');
      expect(servicios).toBeGreaterThan(guardia);
      expect(fuente).not.toMatch(/new\s+(pg\.)?(Client|Pool)\(/);
      expect(fuente).not.toMatch(/^import[^;]*_servicios/m);
    },
  );
  it("solo _entorno.ts crea clientes pg, y lo hace pasando por exigirBaseLocal", () => {
    const fuente = readFileSync("tests/medicion/_entorno.ts", "utf8");
    expect(fuente.indexOf("exigirBaseLocal(url)")).toBeGreaterThan(-1);
    expect(fuente.indexOf("exigirBaseLocal(url)")).toBeLessThan(fuente.indexOf("new pg.Client("));
  });
});
