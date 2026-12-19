// STUB (commit de pruebas en rojo)
import type { ResultadoEscritura } from "./decision-crear";

export type DecisionEditar =
  | { tipo: "guardada" }
  | { tipo: "conflicto"; texto: string }
  | { tipo: "archivada" }
  | { tipo: "no_existe"; texto: string }
  | { tipo: "dudosa"; texto: string }
  | { tipo: "error"; texto: string };
export type DecisionBorrar =
  | { tipo: "borrada" }
  | { tipo: "con_movimientos"; texto: string }
  | { tipo: "conflicto"; texto: string }
  | { tipo: "dudosa"; texto: string }
  | { tipo: "error"; texto: string };

export function decidirEditar(r: ResultadoEscritura): DecisionEditar {
  void r;
  return { tipo: "error", texto: "" };
}
export function decidirBorrar(r: ResultadoEscritura): DecisionBorrar {
  void r;
  return { tipo: "error", texto: "" };
}
