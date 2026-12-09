/**
 * El rango de Estadísticas (D1, A-7, E-46): los valores por defecto y los dos 422. Los periodos son `YYYY-MM`; «hoy» es la
 * fecha `YYYY-MM-DD` del reloj de la app (Bogotá), leída por quien llama ANTES de abrir la lectura.
 */
import type { RangoEstadisticas } from "./tipos";

/** El primer periodo que se acepta (A-7): `2000-01`. */
export const PRIMER_PERIODO = "2000-01";
/** Cuántos periodos, inclusive, cabe pedir de una vez. */
export const MAX_PERIODOS = 24;

export type ResultadoRango =
  | { readonly ok: true; readonly rango: RangoEstadisticas }
  | { readonly ok: false; readonly error: "period_out_of_range" | "range_too_large" };

/** Cuántos meses hay entre dos periodos `YYYY-MM`, contando los dos extremos. */
function contarPeriodos(from: string, to: string): number {
  const [fa = 0, fm = 1] = from.split("-").map(Number);
  const [ta = 0, tm = 1] = to.split("-").map(Number);
  return (ta - fa) * 12 + (tm - fm) + 1;
}

/**
 * Si falta `to`, vale el periodo actual; si falta `from`, vale `to` (D1). `from` o `to` menor que `2000-01` o mayor que el
 * actual es `period_out_of_range`; más de 24 periodos, `range_too_large`. Si fallan las dos reglas, gana la del periodo.
 * `from > to` con los dos presentes NO se decide aquí: es un 400 de forma (`from_after_to`) que sale antes.
 */
export function resolverRango(
  from: string | undefined,
  to: string | undefined,
  hoy: string,
): ResultadoRango {
  const actual = hoy.slice(0, 7);
  const hasta = to ?? actual;
  const desde = from ?? hasta;
  for (const p of [desde, hasta]) {
    if (p < PRIMER_PERIODO || p > actual) return { ok: false, error: "period_out_of_range" };
  }
  if (contarPeriodos(desde, hasta) > MAX_PERIODOS) return { ok: false, error: "range_too_large" };
  return { ok: true, rango: { from: desde, to: hasta } };
}

/** Los periodos `YYYY-MM` del rango, ascendentes e inclusivos. */
export function periodosDelRango(rango: RangoEstadisticas): string[] {
  const salida: string[] = [];
  let [anio = 0, mes = 1] = rango.from.split("-").map(Number);
  const fin = rango.to;
  for (;;) {
    const periodo = `${String(anio).padStart(4, "0")}-${String(mes).padStart(2, "0")}`;
    if (periodo > fin) return salida;
    salida.push(periodo);
    if (mes === 12) {
      anio += 1;
      mes = 1;
    } else mes += 1;
  }
}

/** El primer día (`YYYY-MM-01`) del mes que sigue a `periodo` (`YYYY-MM`): el `occurred_on <` de un `to` inclusivo. */
export function primerDiaDelMesSiguiente(periodo: string): string {
  const [anio = 0, mes = 1] = periodo.split("-").map(Number);
  return mes === 12
    ? `${String(anio + 1).padStart(4, "0")}-01-01`
    : `${String(anio).padStart(4, "0")}-${String(mes + 1).padStart(2, "0")}-01`;
}
