// Tabla de decisión tras E-29 (F6-03a), como función pura. Se evalúa en el orden de la orden (filas 1 a 8).
// `huboDuda`: algún envío anterior con ESTA clave terminó en la fila 5, también los reintentos automáticos de `busy`.
import { textoDeProblema, type Problema } from "../../../_cliente/api";
import type { CampoRechazado } from "./formulario";
import {
  TEXTO_CATEGORIA_NO,
  TEXTO_CUENTA_NO,
  TEXTO_FECHA_RANGO,
  TEXTO_SUBCATEGORIA_NO,
} from "./textos";

export type ResultadoGuardar =
  | { ok: true; status: number; datos: { movement: { voided: boolean } } }
  | { ok: false; problema: Problema };
export type Decision =
  | { tipo: "guardado" }
  | { tipo: "anulado" }
  | { tipo: "guardado_sin_detalle" }
  | { tipo: "reusada"; movementId: string | undefined }
  /** `texto`: lo que se añade a la pantalla de duda (fila 8 con duda). */
  | { tipo: "duda"; texto: string | null }
  | { tipo: "campo"; campo: CampoRechazado; texto: string }
  | { tipo: "sesion"; duda: boolean }
  /** Se sabe que no se guardó y el formulario queda editable. */
  | { tipo: "error"; texto: string };

const TEXTO_REFERENCIA: ReadonlyMap<string, readonly [CampoRechazado, string]> = new Map([
  ["accountId", ["accountId", TEXTO_CUENTA_NO]],
  ["fromAccountId", ["fromAccountId", TEXTO_CUENTA_NO]],
  ["toAccountId", ["toAccountId", TEXTO_CUENTA_NO]],
  ["categoryId", ["categoryId", TEXTO_CATEGORIA_NO]],
  ["subcategoryId", ["subcategoryId", TEXTO_SUBCATEGORIA_NO]],
]);

const guardadoSinDetalle = (p: Problema) =>
  p.code === "respuesta_inesperada" && p.guardado === true;

/** Fila 5: el servidor pudo haber guardado y no lo sabemos. */
export function esDuda(p: Problema): boolean {
  if (guardadoSinDetalle(p)) return false;
  return p.code === "sin_respuesta" || p.code === "busy" || p.status >= 500;
}

export function decidirGuardar(r: ResultadoGuardar, huboDuda: boolean): Decision {
  if (r.ok) return r.datos.movement.voided ? { tipo: "anulado" } : { tipo: "guardado" };
  const p = r.problema;
  if (guardadoSinDetalle(p)) return { tipo: "guardado_sin_detalle" };
  if (p.code === "idempotency_key_reused") return { tipo: "reusada", movementId: p.movementId };
  if (esDuda(p)) return { tipo: "duda", texto: null };
  // El servidor busca la clave ANTES de validar referencias y fecha: estos dos prueban que no se guardó.
  if (p.code === "date_out_of_range") {
    return { tipo: "campo", campo: "occurredOn", texto: TEXTO_FECHA_RANGO };
  }
  if (p.code === "invalid_reference") {
    const campo = TEXTO_REFERENCIA.get(p.field ?? "");
    return campo
      ? { tipo: "campo", campo: campo[0], texto: campo[1] }
      : { tipo: "error", texto: textoDeProblema(p) };
  }
  if (p.code === "unauthenticated") return { tipo: "sesion", duda: huboDuda };
  const texto = textoDeProblema(p);
  return huboDuda ? { tipo: "duda", texto } : { tipo: "error", texto };
}
