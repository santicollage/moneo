// Tablas de comportamiento de archivar y desarchivar: categoría (E-35, E-36) y subcategoría (E-39, E-40).
import type { Problema } from "../../../../_cliente/api";
import { mostrarMonto } from "../../../../_cliente/dinero";
import { textoDeProblema } from "../../../../_cliente/textos";
import { esDudosa, type ResultadoEscritura } from "./decision-crear";
import {
  TEXTO_ARCHIVAR_FUERA_DE_RANGO,
  TEXTO_CAMBIO_AJENO,
  TEXTO_CATEGORIA_ARCHIVADA,
  TEXTO_NO_EXISTE,
  TEXTO_SOBREGIRO,
} from "./textos";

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

/** El aviso de una categoría archivada: lo que volvió a Por asignar, o el texto simple si fue `0.00` (c26). */
function textoArchivada(devuelto: string | undefined): string {
  return devuelto === undefined || devuelto === "0.00"
    ? TEXTO_CATEGORIA_ARCHIVADA
    : `${mostrarMonto(devuelto)} volvieron a Por asignar.`;
}

export function decidirArchivo(
  accion: "archivar" | "desarchivar",
  r: ResultadoArchivo,
): DecisionArchivo {
  if (r.ok) {
    return accion === "archivar"
      ? { tipo: "archivada", texto: textoArchivada(r.returnedToUnassigned) }
      : { tipo: "desarchivada" };
  }
  const p = r.problema;
  if (accion === "archivar" && p.code === "negative_available") {
    return { tipo: "rechazada", texto: TEXTO_SOBREGIRO };
  }
  if (accion === "archivar" && p.code === "amount_out_of_range") {
    return { tipo: "rechazada", texto: TEXTO_ARCHIVAR_FUERA_DE_RANGO };
  }
  if (p.code === "version_conflict") return { tipo: "recargar", texto: TEXTO_CAMBIO_AJENO };
  if (esDudosa(p)) return { tipo: "recargar", texto: textoDeProblema(p) };
  if (p.code === "not_found") return { tipo: "no_existe", texto: TEXTO_NO_EXISTE };
  return { tipo: "error", texto: textoDeProblema(p) };
}

export function decidirArchivoSub(r: ResultadoEscritura): DecisionArchivoSub {
  if (r.ok) return { tipo: "actualizar" };
  const p = r.problema;
  if (p.code === "version_conflict") return { tipo: "recargar", texto: TEXTO_CAMBIO_AJENO };
  if (p.code === "resource_archived") return { tipo: "solo_lectura" };
  if (esDudosa(p)) return { tipo: "recargar", texto: textoDeProblema(p) };
  if (p.code === "not_found") return { tipo: "no_existe", texto: TEXTO_NO_EXISTE };
  return { tipo: "error", texto: textoDeProblema(p) };
}
