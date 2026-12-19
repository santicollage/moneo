// Tabla de comportamiento de Ajustar al banco (E-25), como función pura. Ninguna fila reenvía.
import type { Problema } from "../../../_cliente/api";
import { textoDeProblema, TEXTOS } from "../../../_cliente/textos";
import { esDudosa } from "./decision-crear";
import { TEXTO_AJUSTADO, TEXTO_NO_EXISTE, TEXTO_SALDO_CAMBIO, TEXTO_YA_COINCIDIA } from "./textos";

export type ResultadoAjuste =
  { ok: true; status: number; datos: { difference: string } } | { ok: false; problema: Problema };
export type DecisionAjuste =
  | { tipo: "ajustado"; texto: string }
  | { tipo: "saldo_cambio"; texto: string }
  | { tipo: "campo"; campo: "targetBalance"; texto: string }
  | { tipo: "archivada" }
  | { tipo: "dudosa"; texto: string }
  | { tipo: "no_existe"; texto: string }
  | { tipo: "error"; texto: string };

export function decidirAjuste(r: ResultadoAjuste): DecisionAjuste {
  if (r.ok) {
    // 200 con diferencia 0: ya coincidía y no se creó nada (EN-7).
    return {
      tipo: "ajustado",
      texto: r.datos.difference === "0.00" ? TEXTO_YA_COINCIDIA : TEXTO_AJUSTADO,
    };
  }
  const p = r.problema;
  if (p.code === "balance_changed") return { tipo: "saldo_cambio", texto: TEXTO_SALDO_CAMBIO };
  if (p.code === "amount_out_of_range") {
    return { tipo: "campo", campo: "targetBalance", texto: TEXTOS.amount_out_of_range ?? "" };
  }
  if (p.code === "resource_archived") return { tipo: "archivada" };
  if (esDudosa(p)) return { tipo: "dudosa", texto: textoDeProblema(p) };
  if (p.code === "not_found") return { tipo: "no_existe", texto: TEXTO_NO_EXISTE };
  return { tipo: "error", texto: textoDeProblema(p) };
}
