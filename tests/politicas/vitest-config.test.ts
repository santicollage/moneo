/**
 * F5-07d3 [c22] · El plazo de las pruebas unitarias depende de `PROP_NUM_RUNS`: con más de 200 corridas
 * las propiedades tardan más que los 5 s por defecto de Vitest y fallarían por el reloj, no por un bug.
 * Con 200 (o sin la variable) el plazo es el de siempre: 5 s, que sigue atrapando un bucle colgado.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

type Proyecto = { test?: { name?: string; testTimeout?: number } };

async function plazoUnitarias(propNumRuns: string | undefined): Promise<number | undefined> {
  vi.resetModules();
  if (propNumRuns === undefined) vi.stubEnv("PROP_NUM_RUNS", undefined as unknown as string);
  else vi.stubEnv("PROP_NUM_RUNS", propNumRuns);
  // La ruta va en una variable: TypeScript no admite importar un .mts por su extensión.
  const ruta = "../../vitest.config.mts";
  const { default: config } = (await import(/* @vite-ignore */ ruta)) as {
    default: { test?: { projects?: Proyecto[] } };
  };
  const unit = config.test?.projects?.find((p) => p.test?.name === "unit");
  expect(unit, "no hay proyecto unit").toBeDefined();
  return unit!.test!.testTimeout;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("F5-07d3 [c22] testTimeout del proyecto unit", () => {
  it.each(["201", "500", "2000", "2500"])("PROP_NUM_RUNS=%s → 60 s", async (n) => {
    expect(await plazoUnitarias(n)).toBe(60_000);
  });

  it.each([undefined, "200", "100", "1"])("PROP_NUM_RUNS=%s → 5 s", async (n) => {
    expect(await plazoUnitarias(n)).toBe(5_000);
  });
});
