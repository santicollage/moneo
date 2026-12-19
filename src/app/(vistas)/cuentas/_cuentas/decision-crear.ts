// Tabla de comportamiento de Crear (E-20), como función pura. Ninguna fila reenvía: una escritura dudosa solo recarga.
import type { Problema } from "../../../_cliente/api";
import { textoDeProblema, TEXTOS } from "../../../_cliente/textos";
import { TEXTO_NO_SABEMOS_SI_SE_CREO, TEXTO_TITULAR_YA_NO_ESTA } from "./textos";

export type ResultadoEscritura = { ok: true } | { ok: false; problema: Problema };
export type DecisionCrear =
  | { tipo: "creada" }
  | { tipo: "campo"; campo: "openedOn"; texto: string }
  | { tipo: "titular_invalido"; texto: string; recargar: ["espacio"] }
  | { tipo: "dudosa"; texto: string; recargar: ["lista"] }
  | { tipo: "error"; texto: string };

/** `sin_respuesta` (sin red o 5xx de la plataforma) y `busy` (la conexión pudo perderse al confirmar): no se sabe si se guardó. */
export const esDudosa = (p: Problema) => p.code === "sin_respuesta" || p.code === "busy";

export function decidirCrear(r: ResultadoEscritura): DecisionCrear {
  if (r.ok) return { tipo: "creada" };
  const p = r.problema;
  if (p.code === "date_out_of_range") {
    return { tipo: "campo", campo: "openedOn", texto: TEXTOS.date_out_of_range ?? "" };
  }
  if (p.code === "invalid_reference") {
    return { tipo: "titular_invalido", texto: TEXTO_TITULAR_YA_NO_ESTA, recargar: ["espacio"] };
  }
  if (esDudosa(p)) {
    return { tipo: "dudosa", texto: TEXTO_NO_SABEMOS_SI_SE_CREO, recargar: ["lista"] };
  }
  return { tipo: "error", texto: textoDeProblema(p) };
}
