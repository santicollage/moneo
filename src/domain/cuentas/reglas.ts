/**
 * Reglas de ciclo de vida de una cuenta (F5-02, RN-13, RN-21, RN-23, A-10). TypeScript puro.
 * Cada función devuelve `null` si se puede, o el código del catálogo de errores que corresponde.
 */
import type { Titular } from "./saldo";

/** Primer día permitido como apertura: un tope bajo contra errores de tecleo (caso 12). */
export const APERTURA_MINIMA = "2000-01-01";

/** La apertura no es futura (según el reloj de la app) ni anterior al 2000-01-01. Fechas ISO: se comparan como texto. */
export function aperturaEnRango(openedOn: string, hoy: string): boolean {
  return openedOn >= APERTURA_MINIMA && openedOn <= hoy;
}

/** RN-13: solo con saldo exactamente 0 (un centavo, a favor o en contra, lo impide). */
export function puedeArchivar(saldoCents: bigint): null | "has_balance" {
  return saldoCents === 0n ? null : "has_balance";
}

/** RN-13: el titular debe seguir siendo miembro activo; la compartida siempre se puede. */
export function puedeDesarchivar(
  titular: Titular,
  miembrosActivos: ReadonlySet<string>,
): null | "holder_inactive" {
  if (titular.kind === "shared") return null;
  return miembrosActivos.has(titular.profileId) ? null : "holder_inactive";
}

/** RN-23 / M-20: ningún movimiento la toca, ni anulado, ni por `account_id` ni por `counter_account_id`. */
export function puedeBorrar(movimientosQueLaTocan: number): null | "has_movements" {
  return movimientosQueLaTocan === 0 ? null : "has_movements";
}

/** RN-21 + decisión del autor: una cuenta archivada se renombra solo después de desarchivarla. */
export function puedeEditar(archivada: boolean): null | "resource_archived" {
  return archivada ? "resource_archived" : null;
}
