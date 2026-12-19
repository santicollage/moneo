// STUB (rojo)
import type { Problema } from "../../../../_cliente/api";

export type Entidad = "categoria" | "subcategoria";
export type ResultadoEscritura = { ok: true } | { ok: false; problema: Problema };
export type DecisionCrear =
  | { tipo: "creada" }
  | { tipo: "nombre_tomado"; texto: string }
  | { tipo: "existe_archivada"; archivedId: string }
  | { tipo: "solo_lectura" }
  | { tipo: "dudosa"; texto: string }
  | { tipo: "no_existe"; texto: string }
  | { tipo: "error"; texto: string };

export const esDudosa = (p: Problema) => p.code === "sin_respuesta" || p.code === "busy";

export function decidirCrear(r: ResultadoEscritura, entidad: Entidad): DecisionCrear {
  void [r, entidad];
  return { tipo: "error", texto: "" };
}
