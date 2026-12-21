// Tabla de comportamiento de Editar categoría (E-34) y renombrar subcategoría (E-38), como función pura.
import { textoDeProblema } from "../../../../_cliente/textos";
import { esDudosa, type Entidad, type ResultadoEscritura } from "./decision-crear";
import { TEXTO_CAMBIO_AJENO, TEXTO_NO_EXISTE, TEXTO_NOMBRE_TOMADO } from "./textos";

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
  if (r.ok) return { tipo: "guardada" };
  const p = r.problema;
  if (p.code === "name_taken") {
    return p.archivedId === undefined
      ? { tipo: "nombre_tomado", texto: TEXTO_NOMBRE_TOMADO[entidad] }
      : { tipo: "existe_archivada", archivedId: p.archivedId };
  }
  if (p.code === "version_conflict") return { tipo: "conflicto", texto: TEXTO_CAMBIO_AJENO };
  if (p.code === "resource_archived") return { tipo: "solo_lectura" };
  if (esDudosa(p)) return { tipo: "dudosa", texto: textoDeProblema(p) };
  if (p.code === "not_found") return { tipo: "no_existe", texto: TEXTO_NO_EXISTE };
  return { tipo: "error", texto: textoDeProblema(p) };
}
