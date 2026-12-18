import { SEMILLA } from "@/domain/categorias/semilla";

export const CLAVES_DE_LA_SEMILLA: readonly string[] = [];
export function clavesAEnviar(marcadas: ReadonlySet<string>): string[] {
  void marcadas;
  return ["stub"];
}
export function validarNombre(
  texto: string,
): { ok: true; nombre: string } | { ok: false; error: string } {
  void texto;
  return { ok: true, nombre: "" };
}
export function gruposDeLaSemilla(): {
  grupo: string;
  titulo: string;
  categorias: { clave: string; nombre: string }[];
}[] {
  void SEMILLA;
  return [];
}
