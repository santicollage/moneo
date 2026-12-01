/**
 * Ajuste de saldo (F5-02, UC-16, RN-12, EN-7, A-1). TypeScript puro.
 *
 * El orden de las reglas es el de EN-7 y NO se puede cambiar sin cambiar las pruebas:
 *   archivada → saldo actual = objetivo → saldo actual ≠ esperado → |diferencia| > máximo → crear.
 */
import type { Sentido } from "./saldo";

export type DecisionAjuste =
  | { readonly tipo: "archivada" }
  | { readonly tipo: "sin_cambio" }
  | { readonly tipo: "conflicto" }
  | { readonly tipo: "fuera_de_rango" }
  | {
      readonly tipo: "crear";
      /** objetivo − saldo actual, con signo. */
      readonly diferenciaCents: bigint;
      readonly direction: Sentido;
      /** |diferencia|: el monto del movimiento (siempre > 0). */
      readonly montoCents: bigint;
    };

export function decidirAjuste(e: {
  readonly archivada: boolean;
  readonly saldoActualCents: bigint;
  readonly objetivoCents: bigint;
  readonly esperadoCents: bigint;
  readonly maximoCents: bigint;
}): DecisionAjuste {
  if (e.archivada) return { tipo: "archivada" };
  if (e.saldoActualCents === e.objetivoCents) return { tipo: "sin_cambio" };
  if (e.saldoActualCents !== e.esperadoCents) return { tipo: "conflicto" };
  const diferencia = e.objetivoCents - e.saldoActualCents;
  const monto = diferencia < 0n ? -diferencia : diferencia;
  if (monto > e.maximoCents) return { tipo: "fuera_de_rango" };
  return {
    tipo: "crear",
    diferenciaCents: diferencia,
    direction: diferencia > 0n ? "inflow" : "outflow",
    montoCents: monto,
  };
}
