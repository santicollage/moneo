// STUB (rojo)
import type { GrupoDeCategoria } from "./etiquetas";

export type ResultadoNombre = { ok: true; nombre: string } | { ok: false; mensaje: string };
export type CuerpoEditarCategoria = { name?: string; group?: GrupoDeCategoria; version: number };
export type CuerpoRenombrar = { name: string; version: number };

export function validarNombre(texto: string): ResultadoNombre {
  return { ok: true, nombre: texto };
}
export function cuerpoEditarCategoria(
  nuevo: { name: string; group: GrupoDeCategoria },
  original: { name: string; group: GrupoDeCategoria; version: number },
): CuerpoEditarCategoria | null {
  void [nuevo, original];
  return null;
}
export function cuerpoRenombrar(
  nombre: string,
  original: { name: string; version: number },
): CuerpoRenombrar | null {
  void [nombre, original];
  return null;
}
