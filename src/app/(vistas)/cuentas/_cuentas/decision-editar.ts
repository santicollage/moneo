// Tablas de comportamiento de Editar (E-21) y Borrar (E-24), como funciones puras. Ninguna fila reenvía.
import { textoDeProblema } from "../../../_cliente/textos";
import { esDudosa, type ResultadoEscritura } from "./decision-crear";
import { TEXTO_CAMBIO_AJENO, TEXTO_CON_MOVIMIENTOS, TEXTO_NO_EXISTE } from "./textos";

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
  if (r.ok) return { tipo: "guardada" };
  const p = r.problema;
  if (p.code === "version_conflict") return { tipo: "conflicto", texto: TEXTO_CAMBIO_AJENO };
  if (p.code === "resource_archived") return { tipo: "archivada" };
  if (p.code === "not_found") return { tipo: "no_existe", texto: TEXTO_NO_EXISTE };
  if (esDudosa(p)) return { tipo: "dudosa", texto: textoDeProblema(p) };
  return { tipo: "error", texto: textoDeProblema(p) };
}

export function decidirBorrar(r: ResultadoEscritura): DecisionBorrar {
  if (r.ok) return { tipo: "borrada" };
  const p = r.problema;
  if (p.code === "has_movements") return { tipo: "con_movimientos", texto: TEXTO_CON_MOVIMIENTOS };
  if (p.code === "version_conflict") return { tipo: "conflicto", texto: TEXTO_CAMBIO_AJENO };
  // 404: ya no existía; el resultado que se buscaba (que no esté) ya se cumple.
  if (p.code === "not_found") return { tipo: "borrada" };
  if (esDudosa(p)) return { tipo: "dudosa", texto: textoDeProblema(p) };
  return { tipo: "error", texto: textoDeProblema(p) };
}
