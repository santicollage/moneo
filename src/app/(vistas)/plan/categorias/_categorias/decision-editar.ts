// STUB (rojo)
import type { Entidad, ResultadoEscritura } from "./decision-crear";

export type DecisionEditar =
  | { tipo: "guardada" }
  | { tipo: "nombre_tomado"; texto: string }
  | { tipo: "existe_archivada"; archivedId: string }
  | { tipo: "conflicto"; texto: string }
  | { tipo: "solo_lectura" }
  | { tipo: "dudosa"; texto: string }
  | { tipo: "no_existe"; texto: string }
  | { tipo: "error"; texto: string };

export function decidirEditar(r: ResultadoEscritura, entidad: Entidad): DecisionEditar {
  void [r, entidad];
  return { tipo: "error", texto: "" };
}
