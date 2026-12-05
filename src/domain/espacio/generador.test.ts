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
  montoArb,
  secuenciaArb,
  TIPOS_OP,
  type Paso,
} from "../../../tests/generadores/operaciones";
import { MONTO_MAXIMO_CENTS } from "./estado";

const secuencias = fc.sample(secuenciaArb(12), { numRuns: 200, seed: 54 });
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
