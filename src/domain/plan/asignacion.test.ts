/**
 * F5-05b · Reglas de la celda de asignación (`asignacion.ts`): el ORDEN de las comprobaciones de E-42 y E-43 (tabla de
 * comportamiento de la orden), RN-16, RN-18, EN-8, D3 y A-1. Casos 24, 25, 27, 28, 36 a 40 en su versión pura; la versión por
 * la API está en `tests/integration/api/plan-escrituras.test.ts`.
 */
import { describe, expect, it } from "vitest";
import {
  decidirFijar,
  decidirMover,
  faltaPorAsignar,
  periodoAnterior,
  periodoEnRango,
  periodoRepetible,
  type EntradaFijar,
  type EntradaMover,
  type LadoMover,
} from "./asignacion";

const p = (pesos: number) => BigInt(Math.round(pesos * 100));
const MAX = 99_999_999_999n;

describe("D6 / EN-29.4 · periodoEnRango", () => {
  it("de 2000-01 al mes de «hoy» (reloj de la app), ambos incluidos", () => {
    expect(periodoEnRango("2000-01", "2026-11-20")).toBe(true);
    expect(periodoEnRango("1999-12", "2026-11-20")).toBe(false);
    expect(periodoEnRango("2026-11", "2026-11-20")).toBe(true);
    expect(periodoEnRango("2026-10", "2026-11-20")).toBe(true);
    expect(periodoEnRango("2026-12", "2026-11-20")).toBe(false);
    expect(periodoEnRango("2027-01", "2026-11-20")).toBe(false);
  });

  it("el primer día del mes y el último cuentan igual; el cambio de año no se rompe", () => {
    expect(periodoEnRango("2026-11", "2026-11-01")).toBe(true);
    expect(periodoEnRango("2026-11", "2026-11-30")).toBe(true);
    expect(periodoEnRango("2026-12", "2026-11-30")).toBe(false);
    expect(periodoEnRango("2026-12", "2027-01-01")).toBe(true);
    expect(periodoEnRango("2027-01", "2027-01-01")).toBe(true);
  });
});

describe("RN-16 / EN-8 · decidirFijar, en el orden de la tabla (versión → sin cambio → archivada → PA → escribir)", () => {
  const base = (o: Partial<EntradaFijar> = {}): EntradaFijar => ({
    celda: null,
    versionEsperada: null,
    nuevo: p(600),
    porAsignar: p(1000),
    archivada: false,
    ...o,
  });

  it("RN-16 [c23]: sin celda, con PA 1000, poner 600 con version null → escribir (antes null)", () => {
    expect(decidirFijar(base())).toEqual({ tipo: "escribir", antes: null, despues: p(600) });
  });

  it("RN-16 [c24]: subir más que el PA → sin_por_asignar con maxAssignable = celda + PA; justo el PA se acepta", () => {
    expect(decidirFijar(base({ porAsignar: p(400) }))).toEqual({
      tipo: "sin_por_asignar",
      maxAssignable: p(400),
    });
    expect(decidirFijar(base({ porAsignar: p(400), nuevo: p(400) }))).toEqual({
      tipo: "escribir",
      antes: null,
      despues: p(400),
    });
  });

  it("D3 [c25]: con PA negativo, bajar siempre se permite y subir 1 centavo no; maxAssignable = celda + max(PA, 0)", () => {
    const celda = { centavos: p(100), version: 1 };
    expect(
      decidirFijar(base({ celda, versionEsperada: 1, nuevo: p(100) + 1n, porAsignar: p(-150) })),
    ).toEqual({ tipo: "sin_por_asignar", maxAssignable: p(100) });
    expect(
      decidirFijar(base({ celda, versionEsperada: 1, nuevo: p(50), porAsignar: p(-150) })),
    ).toEqual({ tipo: "escribir", antes: p(100), despues: p(50) });
    expect(
      decidirFijar(base({ celda, versionEsperada: 1, nuevo: p(131), porAsignar: p(30) })),
    ).toEqual({ tipo: "sin_por_asignar", maxAssignable: p(130) });
    expect(
      decidirFijar(base({ celda, versionEsperada: 1, nuevo: p(130), porAsignar: p(30) })),
    ).toEqual({ tipo: "escribir", antes: p(100), despues: p(130) });
  });

  it("RN-16 [g4]: con 1 centavo por asignar, subir la celda 2 centavos no cabe (maxAssignable = celda + 0,01) y subirla 1 sí", () => {
    const celda = { centavos: p(100), version: 1 };
    expect(
      decidirFijar(base({ celda, versionEsperada: 1, nuevo: 10_002n, porAsignar: 1n })),
    ).toEqual({ tipo: "sin_por_asignar", maxAssignable: 10_001n });
    expect(
      decidirFijar(base({ celda, versionEsperada: 1, nuevo: 10_001n, porAsignar: 1n })),
    ).toEqual({ tipo: "escribir", antes: 10_000n, despues: 10_001n });
  });

  it("RN-04 [c25]: una celda negativa que sube hacia 0 gasta PA solo por la diferencia (nuevo − actual)", () => {
    const celda = { centavos: p(-50), version: 2 };
    expect(
      decidirFijar(base({ celda, versionEsperada: 2, nuevo: p(10), porAsignar: p(60) })),
    ).toEqual({ tipo: "escribir", antes: p(-50), despues: p(10) });
    expect(
      decidirFijar(base({ celda, versionEsperada: 2, nuevo: p(10), porAsignar: p(59) })),
    ).toEqual({ tipo: "sin_por_asignar", maxAssignable: p(-50) + p(59) });
  });

  it("EN-8 [c27]: version null con celda, número sin celda y versión vieja → conflicto_version", () => {
    const celda = { centavos: p(100), version: 3 };
    expect(decidirFijar(base({ celda, versionEsperada: null }))).toEqual({
      tipo: "conflicto_version",
    });
    expect(decidirFijar(base({ celda: null, versionEsperada: 1 }))).toEqual({
      tipo: "conflicto_version",
    });
    expect(decidirFijar(base({ celda, versionEsperada: 2 }))).toEqual({
      tipo: "conflicto_version",
    });
    expect(decidirFijar(base({ celda, versionEsperada: 4 }))).toEqual({
      tipo: "conflicto_version",
    });
  });

  it("c28: el mismo monto con la versión vigente → sin_cambio; sin celda, 0 con version null → sin_cambio (no crea fila)", () => {
    expect(
      decidirFijar(
        base({ celda: { centavos: p(100), version: 2 }, versionEsperada: 2, nuevo: p(100) }),
      ),
    ).toEqual({ tipo: "sin_cambio" });
    expect(decidirFijar(base({ celda: null, versionEsperada: null, nuevo: 0n }))).toEqual({
      tipo: "sin_cambio",
    });
  });

  it("orden: la versión pesa más que «sin cambio»; «sin cambio» más que archivada; archivada más que PA", () => {
    const celda = { centavos: p(100), version: 2 };
    // Mismo monto pero versión vieja: conflicto, no sin_cambio.
    expect(decidirFijar(base({ celda, versionEsperada: 1, nuevo: p(100) }))).toEqual({
      tipo: "conflicto_version",
    });
    // Archivada, mismo monto y versión vigente: 200 sin escribir (consecuencia aceptada del orden).
    expect(
      decidirFijar(base({ celda, versionEsperada: 2, nuevo: p(100), archivada: true })),
    ).toEqual({ tipo: "sin_cambio" });
    // Archivada con versión vieja: conflicto.
    expect(decidirFijar(base({ celda, versionEsperada: 1, nuevo: p(5), archivada: true }))).toEqual(
      { tipo: "conflicto_version" },
    );
    // Archivada y sin PA: archivada.
    expect(
      decidirFijar(
        base({ celda, versionEsperada: 2, nuevo: p(900), porAsignar: 0n, archivada: true }),
      ),
    ).toEqual({ tipo: "archivada" });
  });

  it("UC-18 [c31]: una archivada con un monto distinto → archivada (incluso si bajar)", () => {
    const celda = { centavos: p(100), version: 2 };
    expect(
      decidirFijar(base({ celda, versionEsperada: 2, nuevo: p(10), archivada: true })),
    ).toEqual({ tipo: "archivada" });
  });

  it("M-10 [c29]: poner 0 con una celda → escribir (no «borrar»): despues 0", () => {
    expect(
      decidirFijar(
        base({ celda: { centavos: p(100), version: 2 }, versionEsperada: 2, nuevo: 0n }),
      ),
    ).toEqual({ tipo: "escribir", antes: p(100), despues: 0n });
  });
});

describe("RN-18 / D8 / A-1 · decidirMover, en el orden de la tabla (referencia → archivada → versión → rango → escribir)", () => {
  const lado = (o: Partial<LadoMover> = {}): LadoMover => ({
    existe: true,
    archivada: false,
    celda: { centavos: p(100), version: 1 },
    versionEsperada: 1,
    ...o,
  });
  const base = (o: Partial<EntradaMover> = {}): EntradaMover => ({
    origen: lado(),
    destino: lado({ celda: { centavos: p(600), version: 1 } }),
    monto: p(100),
    maximo: MAX,
    ...o,
  });

  it("UC-19 [c36]: mueve el monto del origen al destino; la salida trae lo de antes y lo de después de cada celda", () => {
    expect(decidirMover(base())).toEqual({
      tipo: "escribir",
      origen: { antes: p(100), despues: 0n },
      destino: { antes: p(600), despues: p(700) },
    });
  });

  it("c37: sin celda de origen o de destino (version null) → se crean (antes null) con el monto con signo", () => {
    expect(
      decidirMover(
        base({
          origen: lado({ celda: null, versionEsperada: null }),
          destino: lado({ celda: null, versionEsperada: null }),
        }),
      ),
    ).toEqual({
      tipo: "escribir",
      origen: { antes: null, despues: p(-100) },
      destino: { antes: null, despues: p(100) },
    });
  });

  it("RN-18 [c38]: el origen puede quedar negativo (no hay ninguna comprobación de PA)", () => {
    expect(
      decidirMover(base({ origen: lado({ celda: { centavos: p(30), version: 1 } }) })),
    ).toMatchObject({ tipo: "escribir", origen: { antes: p(30), despues: p(-70) } });
  });

  it("D8 [c39]: una referencia inexistente → referencia_invalida; primero la de origen", () => {
    expect(decidirMover(base({ destino: lado({ existe: false }) }))).toEqual({
      tipo: "referencia_invalida",
      campo: "toCategoryId",
    });
    expect(
      decidirMover(base({ origen: lado({ existe: false }), destino: lado({ existe: false }) })),
    ).toEqual({ tipo: "referencia_invalida", campo: "fromCategoryId" });
  });

  it("D8 [c39]: una archivada → archivada con su campo; primero la de origen; pesa más que la versión", () => {
    expect(decidirMover(base({ destino: lado({ archivada: true }) }))).toEqual({
      tipo: "archivada",
      campo: "toCategoryId",
    });
    expect(
      decidirMover(base({ origen: lado({ archivada: true }), destino: lado({ archivada: true }) })),
    ).toEqual({ tipo: "archivada", campo: "fromCategoryId" });
    expect(decidirMover(base({ origen: lado({ archivada: true, versionEsperada: 9 }) }))).toEqual({
      tipo: "archivada",
      campo: "fromCategoryId",
    });
  });

  it("D8 y EN-8 [c39]: la inexistente pesa más que la archivada del otro lado", () => {
    expect(
      decidirMover(base({ origen: lado({ archivada: true }), destino: lado({ existe: false }) })),
    ).toEqual({ tipo: "referencia_invalida", campo: "toCategoryId" });
  });

  it("EN-8 [c39]: version vieja, null con celda o número sin celda → conflicto_version; primero fromVersion", () => {
    expect(decidirMover(base({ destino: lado({ versionEsperada: 7 }) }))).toEqual({
      tipo: "conflicto_version",
      campo: "toCategoryId",
    });
    expect(decidirMover(base({ origen: lado({ versionEsperada: null }) }))).toEqual({
      tipo: "conflicto_version",
      campo: "fromCategoryId",
    });
    expect(decidirMover(base({ destino: lado({ celda: null, versionEsperada: 1 }) }))).toEqual({
      tipo: "conflicto_version",
      campo: "toCategoryId",
    });
    expect(
      decidirMover(
        base({ origen: lado({ versionEsperada: 5 }), destino: lado({ versionEsperada: 6 }) }),
      ),
    ).toEqual({ tipo: "conflicto_version", campo: "fromCategoryId" });
  });

  it("A-1 [c40]: el destino que pasaría de MAX → fuera_de_rango (toCategoryId); el origen que bajaría de −MAX → (fromCategoryId)", () => {
    expect(
      decidirMover(
        base({ destino: lado({ celda: { centavos: MAX - 50n, version: 1 } }), monto: p(1) }),
      ),
    ).toEqual({ tipo: "fuera_de_rango", campo: "toCategoryId" });
    expect(
      decidirMover(
        base({ origen: lado({ celda: { centavos: -MAX + 50n, version: 1 } }), monto: p(1) }),
      ),
    ).toEqual({ tipo: "fuera_de_rango", campo: "fromCategoryId" });
  });

  it("A-1 [c40]: llegar EXACTO a ±MAX se acepta; el origen se comprueba antes que el destino", () => {
    expect(
      decidirMover(
        base({
          origen: lado({ celda: { centavos: -MAX + 100n, version: 1 } }),
          destino: lado({ celda: { centavos: MAX - 100n, version: 1 } }),
          monto: 100n,
        }),
      ),
    ).toMatchObject({
      tipo: "escribir",
      origen: { despues: -MAX },
      destino: { despues: MAX },
    });
    expect(
      decidirMover(
        base({
          origen: lado({ celda: { centavos: -MAX + 99n, version: 1 } }),
          destino: lado({ celda: { centavos: MAX - 99n, version: 1 } }),
          monto: 100n,
        }),
      ),
    ).toEqual({ tipo: "fuera_de_rango", campo: "fromCategoryId" });
  });

  it("orden: la versión vieja del ORIGEN pesa más que su rango", () => {
    expect(
      decidirMover(
        base({
          origen: lado({ celda: { centavos: -MAX, version: 1 }, versionEsperada: 4 }),
          monto: 1n,
        }),
      ),
    ).toEqual({ tipo: "conflicto_version", campo: "fromCategoryId" });
  });

  it("orden: versión pesa más que rango", () => {
    expect(
      decidirMover(
        base({
          destino: lado({ celda: { centavos: MAX, version: 1 }, versionEsperada: 2 }),
          monto: p(1),
        }),
      ),
    ).toEqual({ tipo: "conflicto_version", campo: "toCategoryId" });
  });
});

describe("RN-16 [c47, c48, c48b] · faltaPorAsignar(PA, subida) = max(0, subida − PA)", () => {
  it("M11: nunca devuelve un negativo (PA de sobra → 0) y el borde exacto (subida = PA) es 0", () => {
    expect(faltaPorAsignar(p(2000), p(1500))).toBe(0n);
    expect(faltaPorAsignar(p(1500), p(1500))).toBe(0n);
    expect(faltaPorAsignar(p(5), 0n)).toBe(0n);
  });
  it("lo que falta cuando no alcanza: 150 con PA 500 y subida 650; 1 centavo cuenta", () => {
    expect(faltaPorAsignar(p(500), p(650))).toBe(p(150));
    expect(faltaPorAsignar(p(500), p(500) + 1n)).toBe(1n);
  });
  it("con PA 0 falta toda la subida; con PA negativo falta la subida MÁS lo que ya se debe (P2)", () => {
    expect(faltaPorAsignar(0n, p(650))).toBe(p(650));
    expect(faltaPorAsignar(-p(100), p(500))).toBe(p(600));
  });
  it("es la misma regla de decidirFijar: sube con PA justo se acepta, con 1 centavo menos no", () => {
    const entrada = (porAsignar: bigint): EntradaFijar => ({
      celda: { centavos: p(100), version: 1 },
      versionEsperada: 1,
      nuevo: p(300),
      porAsignar,
      archivada: false,
    });
    expect(decidirFijar(entrada(p(200))).tipo).toBe("escribir");
    expect(decidirFijar(entrada(p(200) - 1n)).tipo).toBe("sin_por_asignar");
  });
});

describe("P3 [c55b] · periodoAnterior y periodoRepetible", () => {
  it("el mes anterior; enero cruza el año (2026-01 → 2025-12) y el resto no toca el año", () => {
    expect(periodoAnterior("2026-01")).toBe("2025-12");
    expect(periodoAnterior("2026-11")).toBe("2026-10");
    expect(periodoAnterior("2000-02")).toBe("2000-01");
    expect(periodoAnterior("2026-12")).toBe("2026-11");
    expect(periodoAnterior("2001-01")).toBe("2000-12");
  });
  it("M17 [c55]: repetible = en rango Y con periodo anterior en rango: 2000-01 no; 2000-02 sí; el mes actual sí; el futuro no", () => {
    expect(periodoRepetible("2000-01", "2026-11-20")).toBe(false);
    expect(periodoRepetible("2000-02", "2026-11-20")).toBe(true);
    expect(periodoRepetible("2026-11", "2026-11-20")).toBe(true);
    expect(periodoRepetible("2026-10", "2026-11-20")).toBe(true);
    expect(periodoRepetible("2026-12", "2026-11-20")).toBe(false);
    expect(periodoRepetible("1999-12", "2026-11-20")).toBe(false);
    expect(periodoRepetible("2026-01", "2026-01-15")).toBe(true);
  });
});
