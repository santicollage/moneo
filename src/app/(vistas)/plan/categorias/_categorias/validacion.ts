// Validación del nombre y cuerpos de E-34 y E-38 (F6-02c, c10, c19 y c34).
import { NombreCategoria } from "@/contracts/categories";
import type { GrupoDeCategoria } from "./etiquetas";

export type ResultadoNombre = { ok: true; nombre: string } | { ok: false; mensaje: string };
export type CuerpoEditarCategoria = { name?: string; group?: GrupoDeCategoria; version: number };
export type CuerpoRenombrar = { name: string; version: number };

export const MAXIMO_NOMBRE = 40;

function mensajeNombre(texto: string): string {
  const t = texto.trim();
  if (t === "") return "Escribe un nombre.";
  if (t.length > MAXIMO_NOMBRE) return `Usa ${MAXIMO_NOMBRE} caracteres o menos.`;
  return "El nombre tiene caracteres que no se pueden usar.";
}

/** El nombre se valida con `NombreCategoria` del contrato (se recorta antes de validar) y se envía recortado. */
export function validarNombre(texto: string): ResultadoNombre {
  const r = NombreCategoria.safeParse(texto);
  return r.success ? { ok: true, nombre: r.data } : { ok: false, mensaje: mensajeNombre(texto) };
}

/** El cuerpo de E-34: solo lo que cambió y la `version` vista (c19). Sin cambios, `null`: no se envía nada. */
export function cuerpoEditarCategoria(
  nuevo: { name: string; group: GrupoDeCategoria },
  original: { name: string; group: GrupoDeCategoria; version: number },
): CuerpoEditarCategoria | null {
  const name = nuevo.name.trim();
  const cuerpo: CuerpoEditarCategoria = { version: original.version };
  if (name !== original.name) cuerpo.name = name;
  if (nuevo.group !== original.group) cuerpo.group = nuevo.group;
  return cuerpo.name === undefined && cuerpo.group === undefined ? null : cuerpo;
}

/** El cuerpo de E-38 (c34). Sin cambios, `null`. */
export function cuerpoRenombrar(
  nombre: string,
  original: { name: string; version: number },
): CuerpoRenombrar | null {
  const name = nombre.trim();
  return name === original.name ? null : { name, version: original.version };
}
