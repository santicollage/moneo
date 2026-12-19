// STUB (commit de pruebas en rojo)
import type { ResultadoEscritura } from "./decision-crear";

export type DecisionArchivo =
  | { tipo: "actualizar" }
  | { tipo: "recargar"; texto: string }
  | { tipo: "no_existe"; texto: string }
  | { tipo: "error"; texto: string };

export function decidirCambioArchivo(r: ResultadoEscritura): DecisionArchivo {
  void r;
  return { tipo: "error", texto: "" };
}
