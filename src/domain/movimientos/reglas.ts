/**
 * STUB de F5-04a (commit de pruebas en rojo): lanza hasta que llegue la implementación.
 */
import type { Sentido } from "../cuentas/saldo";

export type TipoMovimientoNuevo = "income" | "expense" | "refund" | "transfer";

const noImplementado = (): never => {
  throw new Error("no implementado (F5-04a)");
};

export const sentidoDe: (kind: TipoMovimientoNuevo) => Sentido | null = noImplementado;

export const periodoDe: (fecha: string) => { mes: string; primerDia: string } = noImplementado;

export const fechaEnRango: (
  occurredOn: string,
  hoy: string,
  aperturas: readonly string[],
) => boolean = noImplementado;
