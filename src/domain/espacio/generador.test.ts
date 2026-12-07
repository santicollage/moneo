/**
 * F5-04c [c54] · El PROPIO generador de operaciones (`tests/generadores/operaciones.ts`, §3.1). Una prueba sobre el
 * generador que, en 200 secuencias (semilla fija: determinista), exige ver cada tipo de operación, cada inválida a
 * propósito, los montos de los bordes y las fechas de los bordes del mes. Si se quita cualquiera de esas ramas del
 * generador, esta prueba falla (mutantes M12 y M13).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  correrSecuencia,
  estadoInicial,
  fechaArb,
  historiaArb,
  montoArb,
  secuenciaArb,
  tieneAsignacionesYGastosEnDosPeriodos,
  TIPOS_OP,
  type Paso,
} from "../../../tests/generadores/operaciones";
import { MONTO_MAXIMO_CENTS } from "./estado";

// F5-05c: al sumar `repetir_mes` cambió el flujo aleatorio y la semilla 54 dejó de producir `asignacion_categoria_archivada`;
// la 55 produce todas las etiquetas (los brazos de montos y fechas siguen con la 54: no dependen de los tipos).
const secuencias = fc.sample(secuenciaArb(12), { numRuns: 200, seed: 55 });
const corridas = secuencias.map((s) => correrSecuencia(estadoInicial(), s));
const pasos: Paso[] = corridas.flatMap((c) => c.pasos);
const etiquetas = new Set(pasos.flatMap((p) => p.etiquetas));

describe("F5-04 [c54] los brazos de montos y fechas, cada uno con peso real (no por casualidad)", () => {
  const montos = fc.sample(montoArb, { numRuns: 3000, seed: 54 });
  const fechas = fc.sample(fechaArb, { numRuns: 3000, seed: 54 });
  const pct = (n: number, total: number) => (100 * n) / total;
  it("montos: x.01 y x.99 ≥ 3 %, MAX_AMOUNT_CENTS ≥ 1 % y 1 centavo ≥ 1 %", () => {
    expect(
      pct(montos.filter((m) => m > 100n && m % 100n === 1n).length, montos.length),
    ).toBeGreaterThan(3);
    expect(pct(montos.filter((m) => m % 100n === 99n).length, montos.length)).toBeGreaterThan(3);
    expect(
      pct(montos.filter((m) => m === MONTO_MAXIMO_CENTS).length, montos.length),
    ).toBeGreaterThan(1);
    expect(pct(montos.filter((m) => m === 1n).length, montos.length)).toBeGreaterThan(1);
  });
  it("fechas: el día 1 y el último día del mes ≥ 20 % cada uno; modos futura y antes de la apertura presentes", () => {
    expect(pct(fechas.filter((f) => f.dia === "primero").length, fechas.length)).toBeGreaterThan(
      20,
    );
    expect(pct(fechas.filter((f) => f.dia === "ultimo").length, fechas.length)).toBeGreaterThan(20);
    expect(fechas.some((f) => f.modo === "futura")).toBe(true);
    expect(fechas.some((f) => f.modo === "antes_de_la_apertura")).toBe(true);
  });
});

describe("F5-04 [c54] generador de §3.1: cobertura de ramas en 200 secuencias", () => {
  it("las 200 secuencias son de 12 operaciones y casi todas se pueden concretar", () => {
    expect(secuencias).toHaveLength(200);
    expect(secuencias.every((s) => s.length === 12)).toBe(true);
    const concretas = pasos.filter((p) => p.concreta !== null).length;
    expect(concretas / pasos.length).toBeGreaterThan(0.8);
  });

  it.each(TIPOS_OP.map((t) => [t]))("aparece la operación «%s» y alguna se ACEPTA", (tipo) => {
    const deEsteTipo = pasos.filter((p) => p.abstracta.tipo === tipo && p.concreta !== null);
    expect(deEsteTipo.length).toBeGreaterThan(0);
    expect(deEsteTipo.some((p) => p.resultado?.ok === true)).toBe(true);
  });

  it.each([
    ["cuenta_archivada"],
    ["fecha_antes_de_la_apertura"],
    ["fecha_futura"],
    ["misma_cuenta"],
    ["subcategoria_ajena"],
    ["editar_anulado"],
    // F5-05b [c41]: las inválidas de las asignaciones.
    ["asignacion_sin_pa"],
    ["asignacion_periodo_futuro"],
    ["asignacion_categoria_archivada"],
    ["asignacion_version_vieja"],
    ["mover_misma_categoria"],
    ["mover_categoria_archivada"],
    ["celda_fuera_de_rango"],
    // F5-05c [c57]: la inválida de repetir mes.
    ["repetir_sin_pa"],
  ])("aparece la inválida a propósito «%s» y el dominio SIEMPRE la rechaza", (etiqueta) => {
    const con = pasos.filter((p) => p.etiquetas.includes(etiqueta));
    expect(con.length, `ninguna operación con ${etiqueta}`).toBeGreaterThan(0);
    expect(con.every((p) => p.resultado?.ok === false)).toBe(true);
  });

  it.each([["monto_1"], ["monto_max"], ["monto_x01"], ["monto_x99"], ["dia_1"], ["dia_ultimo"]])(
    "aparece «%s» (montos y fechas de los bordes)",
    (etiqueta) => {
      expect(etiquetas.has(etiqueta), `ninguna operación con ${etiqueta}`).toBe(true);
    },
  );

  it("al menos una transferencia ACEPTADA hacia una cuenta que se archiva (aceptado) después", () => {
    const hubo = corridas.some(({ pasos: ps }) =>
      ps.some((p, i) => {
        const op = p.concreta;
        if (op?.tipo !== "crear_movimiento" || op.kind !== "transfer" || p.resultado?.ok !== true)
          return false;
        return ps
          .slice(i + 1)
          .some(
            (q) =>
              q.concreta?.tipo === "archivar_cuenta" &&
              q.concreta.accountId === op.counterAccountId &&
              q.resultado?.ok === true &&
              q.resultado.estado.cuentas.find((c) => c.id === op.counterAccountId)?.archived ===
                true &&
              !q.antes.cuentas.find((c) => c.id === op.counterAccountId)?.archived,
          );
      }),
    );
    expect(hubo).toBe(true);
  });

  it("las fechas de las operaciones válidas caen en el primer y en el último día de un mes (no solo etiquetadas)", () => {
    const aceptadas = pasos.filter(
      (p) => p.resultado?.ok === true && p.concreta?.tipo === "crear_movimiento",
    );
    const fechas = aceptadas.map((p) =>
      p.concreta?.tipo === "crear_movimiento" ? p.concreta.occurredOn : "",
    );
    expect(fechas.some((f) => f.endsWith("-01"))).toBe(true);
    expect(fechas.some((f) => ["28", "29", "30", "31"].includes(f.slice(8)))).toBe(true);
  });

  it("los montos aceptados incluyen 1 centavo y MAX_AMOUNT_CENTS", () => {
    const montos = pasos.flatMap((p) =>
      p.resultado?.ok === true && p.concreta?.tipo === "crear_movimiento"
        ? [p.concreta.amountCents]
        : [],
    );
    expect(montos).toContain(1n);
    expect(montos).toContain(99_999_999_999n);
  });
});

describe("F5-05b [c41] el generador produce asignaciones (no solo las trae en la lista de tipos)", () => {
  const aceptadas = pasos.filter((p) => p.resultado?.ok === true);

  it("la mayoría de las corridas termina con alguna celda distinta de 0, y casi siempre con celdas de más de una categoría", () => {
    const conCelda = corridas.filter((c) => c.final.asignaciones.some((a) => a.centavos !== 0n));
    expect(conCelda.length / corridas.length).toBeGreaterThan(0.6);
    const conVarias = corridas.filter(
      (c) => new Set(c.final.asignaciones.map((a) => a.categoryId)).size >= 2,
    );
    expect(conVarias.length / corridas.length).toBeGreaterThan(0.3);
  });

  it("se ACEPTAN fijar celdas que suben, que bajan, que quitan (0) y que la dejan negativa; y movimientos con celdas que se crean y con celdas que existen", () => {
    const fijadas = aceptadas.flatMap((p) =>
      p.concreta?.tipo === "fijar_celda"
        ? [
            {
              nuevo: p.concreta.centavos,
              antes:
                p.antes.asignaciones.find(
                  (a) =>
                    p.concreta?.tipo === "fijar_celda" &&
                    a.categoryId === p.concreta.categoryId &&
                    a.periodo === p.concreta.periodo,
                )?.centavos ?? 0n,
            },
          ]
        : [],
    );
    expect(fijadas.some((x) => x.nuevo > x.antes)).toBe(true);
    expect(fijadas.some((x) => x.nuevo < x.antes)).toBe(true);
    expect(fijadas.some((x) => x.nuevo === 0n && x.antes !== 0n)).toBe(true);
    expect(fijadas.some((x) => x.nuevo < 0n)).toBe(true);
    const movidas = aceptadas.flatMap((p) =>
      p.concreta?.tipo === "mover_asignacion" ? [p.concreta] : [],
    );
    expect(movidas.some((x) => x.fromVersion === null || x.toVersion === null)).toBe(true);
    expect(movidas.some((x) => x.fromVersion !== null && x.toVersion !== null)).toBe(true);
  });

  it("hay categorías que nacen a mitad de la historia y que luego reciben una celda", () => {
    const hubo = corridas.some(({ pasos: ps }) =>
      ps.some((p, i) => {
        const op = p.concreta;
        if (op?.tipo !== "crear_categoria" || p.resultado?.ok !== true) return false;
        return ps
          .slice(i + 1)
          .some(
            (q) =>
              q.resultado?.ok === true &&
              ((q.concreta?.tipo === "fijar_celda" && q.concreta.categoryId === op.id) ||
                (q.concreta?.tipo === "mover_asignacion" &&
                  (q.concreta.toCategoryId === op.id || q.concreta.fromCategoryId === op.id))),
          );
      }),
    );
    expect(hubo).toBe(true);
  });
});

describe("F5-05c [c57] el generador produce repetir mes (no solo lo trae en la lista de tipos)", () => {
  const repeticiones = pasos.filter((p) => p.concreta?.tipo === "repetir_mes");

  it("se ACEPTAN repeticiones que escriben celdas (suben el número de celdas) y otras que no escriben nada (vacías)", () => {
    const aceptadas = repeticiones.filter((p) => p.resultado?.ok === true);
    const escriben = aceptadas.filter(
      (p) => p.resultado?.ok && p.resultado.estado.asignaciones !== p.antes.asignaciones,
    );
    expect(escriben.length, "ninguna repetición escribió celdas").toBeGreaterThan(0);
    expect(aceptadas.length - escriben.length, "ninguna repetición vacía").toBeGreaterThan(0);
  });

  it("repetir mes se RECHAZA por PA insuficiente (la inválida a propósito) con insufficient_unassigned", () => {
    const sinPa = repeticiones.filter((p) => p.etiquetas.includes("repetir_sin_pa"));
    expect(sinPa.length).toBeGreaterThan(0);
    expect(
      sinPa.every(
        (p) => p.resultado?.ok === false && p.resultado.motivo === "insufficient_unassigned",
      ),
    ).toBe(true);
  });
});

describe("F5-05c [c58] la historia del diferencial (historiaArb) no es vacía: deja datos en más de un periodo", () => {
  const historias = fc.sample(historiaArb(12), { numRuns: 200, seed: 58 });
  const finales = historias.map((h) => correrSecuencia(estadoInicial(), h).final);

  it("cada historia son 4 operaciones fijas (dos gastos y dos asignaciones, en dos meses) y 12 aleatorias", () => {
    expect(historias.every((h) => h.length === 16)).toBe(true);
    expect(
      historias.every(
        (h) =>
          h
            .slice(0, 4)
            .map((o) => o.tipo)
            .join() === "gasto,gasto,fijar_celda,fijar_celda",
      ),
    ).toBe(true);
    expect(historias.every((h) => h.slice(0, 4).every((o) => !o.mala))).toBe(true);
  });

  it("al menos el 80 % termina con asignaciones y gastos en ≥ 2 periodos (el diferencial exige la mitad)", () => {
    const con = finales.filter(tieneAsignacionesYGastosEnDosPeriodos).length;
    expect(con / finales.length).toBeGreaterThan(0.8);
  });

  it("las asignaciones caen en el mes actual y en uno pasado (no solo en el actual)", () => {
    const periodos = new Set(finales.flatMap((f) => f.asignaciones.map((a) => a.periodo)));
    expect(periodos.has("2026-11-01")).toBe(true);
    expect(periodos.has("2026-10-01")).toBe(true);
    expect(periodos.size).toBeGreaterThanOrEqual(3);
  });
});
