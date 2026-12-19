// STUB (commit de pruebas en rojo)
import type { Problema } from "../../../_cliente/api";

export type ResultadoEscritura = { ok: true } | { ok: false; problema: Problema };
export type DecisionCrear =
  | { tipo: "creada" }
  | { tipo: "campo"; campo: "openedOn"; texto: string }
  | { tipo: "titular_invalido"; texto: string; recargar: ["espacio"] }
  | { tipo: "dudosa"; texto: string; recargar: ["lista"] }
  | { tipo: "error"; texto: string };

export function decidirCrear(r: ResultadoEscritura): DecisionCrear {
  void r;
  return { tipo: "error", texto: "" };
}
