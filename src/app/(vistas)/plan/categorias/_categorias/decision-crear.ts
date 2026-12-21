// Tabla de comportamiento de Crear categoría (E-33) y subcategoría (E-37), como función pura.
// Ninguna fila reenvía: una escritura dudosa solo recarga E-32 y lo dice.
import type { Problema } from "../../../../_cliente/api";
import { textoDeProblema } from "../../../../_cliente/textos";
import { TEXTO_NO_EXISTE, TEXTO_NO_SABEMOS_SI_SE_CREO, TEXTO_NOMBRE_TOMADO } from "./textos";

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

/** `sin_respuesta` (sin red o 5xx de la plataforma) y `busy` (la conexión pudo perderse al confirmar): no se sabe si se guardó. */
export const esDudosa = (p: Problema) => p.code === "sin_respuesta" || p.code === "busy";

export function decidirCrear(r: ResultadoEscritura, entidad: Entidad): DecisionCrear {
  if (r.ok) return { tipo: "creada" };
  const p = r.problema;
  if (p.code === "name_taken") {
    return p.archivedId === undefined
      ? { tipo: "nombre_tomado", texto: TEXTO_NOMBRE_TOMADO[entidad] }
      : { tipo: "existe_archivada", archivedId: p.archivedId };
  }
  // `resource_archived` solo lo da E-37: crear una categoría no depende de otra.
  if (p.code === "resource_archived" && entidad === "subcategoria") return { tipo: "solo_lectura" };
  if (esDudosa(p)) return { tipo: "dudosa", texto: TEXTO_NO_SABEMOS_SI_SE_CREO };
  if (p.code === "not_found") return { tipo: "no_existe", texto: TEXTO_NO_EXISTE };
  return { tipo: "error", texto: textoDeProblema(p) };
}
