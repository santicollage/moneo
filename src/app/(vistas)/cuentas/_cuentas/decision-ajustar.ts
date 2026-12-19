// STUB (commit de pruebas en rojo)
import type { Problema } from "../../../_cliente/api";

export type ResultadoAjuste =
  { ok: true; status: number; datos: { difference: string } } | { ok: false; problema: Problema };
export type DecisionAjuste =
  | { tipo: "ajustado"; texto: string }
  | { tipo: "saldo_cambio"; texto: string }
  | { tipo: "campo"; campo: "targetBalance"; texto: string }
  | { tipo: "archivada" }
  | { tipo: "dudosa"; texto: string }
  | { tipo: "no_existe"; texto: string }
  | { tipo: "error"; texto: string };

export function decidirAjuste(r: ResultadoAjuste): DecisionAjuste {
  void r;
  return { tipo: "error", texto: "" };
}
