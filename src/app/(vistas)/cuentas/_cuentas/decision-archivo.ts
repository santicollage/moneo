// Tabla de comportamiento de archivar y desarchivar (E-22, E-23), como función pura.
import { textoDeProblema } from "../../../_cliente/textos";
import { esDudosa, type ResultadoEscritura } from "./decision-crear";
import {
  TEXTO_CAMBIO_AJENO,
  TEXTO_NO_EXISTE,
  TEXTO_SOLO_SALDO_CERO,
  TEXTO_TITULAR_INACTIVO,
} from "./textos";

export type DecisionArchivo =
  | { tipo: "actualizar" }
  | { tipo: "recargar"; texto: string }
  | { tipo: "no_existe"; texto: string }
  | { tipo: "error"; texto: string };

const TEXTO_DE_CONFLICTO: Readonly<Record<string, string>> = {
  has_balance: TEXTO_SOLO_SALDO_CERO,
  version_conflict: TEXTO_CAMBIO_AJENO,
  holder_inactive: TEXTO_TITULAR_INACTIVO,
};

export function decidirCambioArchivo(r: ResultadoEscritura): DecisionArchivo {
  if (r.ok) return { tipo: "actualizar" };
  const p = r.problema;
  const texto = TEXTO_DE_CONFLICTO[p.code];
  if (texto !== undefined) return { tipo: "recargar", texto };
  if (esDudosa(p)) return { tipo: "recargar", texto: textoDeProblema(p) };
  if (p.code === "not_found") return { tipo: "no_existe", texto: TEXTO_NO_EXISTE };
  return { tipo: "error", texto: textoDeProblema(p) };
}
