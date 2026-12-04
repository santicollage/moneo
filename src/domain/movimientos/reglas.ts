/**
 * Reglas puras de un movimiento nuevo (F5-04a, RN-07, RN-08, RN-09, RN-06, RN-15, M-20). TypeScript puro.
 * Las fechas son `YYYY-MM-DD` y se comparan como texto.
 */
import type { Sentido } from "../cuentas/saldo";

export type TipoMovimientoNuevo = "income" | "expense" | "refund" | "transfer";

/** RN-07 / RN-08 / RN-09 / CT-06: el monto es siempre positivo; el sentido lo da el `kind`. */
export function sentidoDe(kind: TipoMovimientoNuevo): Sentido | null {
  switch (kind) {
    case "income":
    case "refund":
      return "inflow";
    case "expense":
      return "outflow";
    case "transfer":
      return null;
  }
}

/** RN-15: el periodo (mes) de una fecha y su primer día, que es la clave de las asignaciones. */
export function periodoDe(fecha: string): { mes: string; primerDia: string } {
  const mes = fecha.slice(0, 7);
  return { mes, primerDia: `${mes}-01` };
}

/**
 * RN-06 / RN-15 / M-20: la fecha no es futura (según «hoy» de la app) ni anterior a la apertura de NINGUNA
 * de las cuentas que toca el movimiento (las dos en una transferencia).
 */
export function fechaEnRango(
  occurredOn: string,
  hoy: string,
  aperturas: readonly string[],
): boolean {
  return occurredOn <= hoy && aperturas.every((apertura) => occurredOn >= apertura);
}
