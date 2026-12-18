import { NombreEspacio, type SeedKey } from "@/contracts/spaces";
import { SEMILLA, type GrupoCategoria } from "@/domain/categorias/semilla";
import type { z } from "zod";

type Clave = z.output<typeof SeedKey>;

/** Las claves de la semilla en su orden: la lista de la pantalla sale de aquí (caso 33). */
export const CLAVES_DE_LA_SEMILLA: readonly string[] = SEMILLA.map((c) => c.clave);

/** Solo las marcadas, en el orden de la semilla (nunca todas: caso 3). `[]` es válido. */
export function clavesAEnviar(marcadas: ReadonlySet<string>): Clave[] {
  return SEMILLA.filter((c) => marcadas.has(c.clave)).map((c) => c.clave as Clave);
}

export function validarNombre(
  texto: string,
): { ok: true; nombre: string } | { ok: false; error: string } {
  const r = NombreEspacio.safeParse(texto);
  if (r.success) return { ok: true, nombre: r.data };
  return {
    ok: false,
    error:
      texto.trim().length === 0
        ? "Escribe un nombre."
        : "Usa 60 caracteres o menos, sin símbolos raros.",
  };
}

const TITULOS: Record<GrupoCategoria, string> = {
  needs: "Necesidades",
  wants: "Deseos",
  savings: "Ahorro",
  investment: "Inversión",
};
const ORDEN: readonly GrupoCategoria[] = ["needs", "wants", "savings", "investment"];

export function gruposDeLaSemilla() {
  return ORDEN.map((grupo) => ({
    grupo,
    titulo: TITULOS[grupo],
    categorias: SEMILLA.filter((c) => c.grupo === grupo).map(({ clave, nombre }) => ({
      clave,
      nombre,
    })),
  }));
}
