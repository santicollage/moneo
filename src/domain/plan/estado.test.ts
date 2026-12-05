/**
 * F5-05a · RN-19 con D4: el estado de una categoría (casos 1 a 4 de `Claude outputs/F5-05a/casos.md`).
 * F = arrastre + asignado, G = gastado, D = F − G. Orden (gana el primero): D < 0 `overspent` · F ≤ 0 `no_funds` ·
 * D = 0 `fully_spent` · G > 0 y 100·G ≥ 80·F `threshold` · si no `normal`. Solo `bigint`, sin divisiones.
 * Los montos de los casos van en pesos; aquí en centavos (× 100), y cada borde se prueba también un centavo antes y después.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_AMOUNT_CENTS } from "../../contracts/shared/money";
import { ESTADOS, estadoCategoria, type EstadoCategoria } from "./estado";

const p = (pesos: number): bigint => BigInt(pesos) * 100n;
const estado = (arrastre: bigint, asignado: bigint, gastado: bigint): EstadoCategoria =>
  estadoCategoria({ carryover: arrastre, allocated: asignado, spent: gastado });

describe("RN-19 [c1] bordes sin arrastre (A 600)", () => {
  it.each([
    [479, "normal"],
    [480, "threshold"],
    [599, "threshold"],
    [600, "fully_spent"],
    [601, "overspent"],
  ] as const)("G %i → %s", (g, esperado) => {
    expect(estado(0n, p(600), p(g))).toBe(esperado);
  });

  it("RN-19 [c1] el borde del 80 % es exacto, sin redondeo: 479,99 → normal, 480,00 → threshold, 599,99 → threshold, 600,01 → overspent", () => {
    expect(estado(0n, p(600), 47_999n)).toBe("normal");
    expect(estado(0n, p(600), 48_000n)).toBe("threshold");
    expect(estado(0n, p(600), 59_999n)).toBe("threshold");
    expect(estado(0n, p(600), 60_001n)).toBe("overspent");
  });
});

describe("RN-19 [c2] bordes con arrastre (D(oct) 150 y A(nov) 600, F = 750)", () => {
  it.each([
    [599, "normal"],
    [600, "threshold"],
    [750, "fully_spent"],
    [751, "overspent"],
  ] as const)("G %i → %s", (g, esperado) => {
    expect(estado(p(150), p(600), p(g))).toBe(esperado);
  });

  it("RN-19 [c2] 100·G ≥ 80·F se mide contra F (arrastre + asignado), no contra A: con G 480 y F 750 sigue en normal", () => {
    expect(estado(p(150), p(600), p(480))).toBe("normal");
  });
});

describe("RN-19 [c3] límites", () => {
  it("F 0 y G 0 → no_funds", () => {
    expect(estado(0n, 0n, 0n)).toBe("no_funds");
  });
  it("arrastre −30, A 0 y G 0 → overspent (D < 0 gana a F ≤ 0)", () => {
    expect(estado(p(-30), 0n, 0n)).toBe("overspent");
  });
  it("F 600 y G −100 (reembolsos) → normal (threshold exige G > 0)", () => {
    expect(estado(0n, p(600), p(-100))).toBe("normal");
  });
  it("ahorro con F 500 y G 0 → normal", () => {
    expect(estado(0n, p(500), 0n)).toBe("normal");
  });
  it("[decide D4] F −50 y G −60 → no_funds (D = 10 > 0, pero F ≤ 0 no da barra)", () => {
    expect(estado(p(-50), 0n, p(-60))).toBe("no_funds");
  });
  it("F negativo con A positiva que no alcanza (arrastre −100, A 60, G 0) → overspent; con G 0 y F > 0 y D = F → normal", () => {
    expect(estado(p(-100), p(60), 0n)).toBe("overspent");
    expect(estado(0n, p(1), 0n)).toBe("normal");
  });
});

describe("RN-19 [c4] P-12 · estado único e invariante al escalar", () => {
  const CORRIDAS = { numRuns: Math.max(200, Number(process.env.PROP_NUM_RUNS ?? 200)) };
  const tope = 60n * MAX_AMOUNT_CENTS;
  const monto = fc.bigInt({ min: -tope, max: tope });
  // Cerca de los bordes: G alrededor de 0, de 80 % de F y de F, para que las cinco ramas ocurran de verdad.
  const cercaDeBordes = fc
    .tuple(fc.bigInt({ min: -1000n, max: 1000n }), fc.bigInt({ min: -1000n, max: 1000n }))
    .chain(([arrastre, asignado]) => {
      const f = arrastre + asignado;
      return fc
        .constantFrom(0n, (80n * f) / 100n, f, f + 1n, f - 1n, (80n * f) / 100n - 1n)
        .map((g) => [arrastre, asignado, g] as const);
    });

  it("el estado es exactamente uno de los 5, y multiplicar arrastre, A y G por k (1 a 1.000) no lo cambia", () => {
    const vistos = new Set<EstadoCategoria>();
    fc.assert(
      fc.property(
        fc.oneof(fc.tuple(monto, monto, monto), cercaDeBordes),
        fc.integer({ min: 1, max: 1000 }),
        ([arrastre, asignado, gastado], k) => {
          const kk = BigInt(k);
          // Los valores crecen hasta 1.000 × 60 × MAX: nada de number ni de redondeo (ADR-004).
          const base = estado(arrastre, asignado, gastado);
          const escalado = estado(arrastre * kk, asignado * kk, gastado * kk);
          vistos.add(base);
          expect(ESTADOS).toContain(base);
          expect(escalado).toBe(base);
        },
      ),
      CORRIDAS,
    );
    // La propiedad no es vacía: aparecieron los cinco estados.
    expect([...vistos].sort()).toEqual([...ESTADOS].sort());
  });
});
