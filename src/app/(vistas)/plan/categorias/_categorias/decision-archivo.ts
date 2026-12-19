// STUB (rojo)
import type { Problema } from "../../../../_cliente/api";
import type { ResultadoEscritura } from "./decision-crear";

export type ResultadoArchivo =
  { ok: true; returnedToUnassigned?: string } | { ok: false; problema: Problema };
export type DecisionArchivo =
  | { tipo: "archivada"; texto: string }
  | { tipo: "desarchivada" }
  | { tipo: "rechazada"; texto: string }
  | { tipo: "recargar"; texto: string }
  | { tipo: "no_existe"; texto: string }
  | { tipo: "error"; texto: string };
export type DecisionArchivoSub =
  | { tipo: "actualizar" }
  | { tipo: "recargar"; texto: string }
  | { tipo: "solo_lectura" }
  | { tipo: "no_existe"; texto: string }
  | { tipo: "error"; texto: string };

export function decidirArchivo(
  accion: "archivar" | "desarchivar",
  r: ResultadoArchivo,
): DecisionArchivo {
  void [accion, r];
  return { tipo: "error", texto: "" };
}
export function decidirArchivoSub(r: ResultadoEscritura): DecisionArchivoSub {
  void [r];
  return { tipo: "error", texto: "" };
}
