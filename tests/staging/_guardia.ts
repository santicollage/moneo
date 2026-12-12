/**
 * Guardia de la matriz contra staging (F5-07a, D1). El script solo puede hablar con el origen de staging que va escrito aquí:
 * `STAGING_ORIGIN` tiene que ser EXACTAMENTE ese texto. Producción se rechaza además de forma explícita, aunque alguien cambie
 * la constante. Todo `*.staging.ts` la llama ANTES de cualquier `fetch` (lo exige `tests/politicas/staging.test.ts`).
 *
 * Los mensajes dicen qué falló, nunca el valor recibido (podría llevar credenciales).
 */
export const ORIGEN_STAGING = "https://moneo-staging.vercel.app";

const ORIGEN_PRODUCCION = "https://moneo.vercel.app";

/** ¿Es producción, escrita como sea (mayúsculas, barra final, ruta)? */
function esProduccion(origen: string): boolean {
  try {
    return new URL(origen).origin === ORIGEN_PRODUCCION;
  } catch {
    return false;
  }
}

/** Devuelve el origen de staging, o lanza. `esperado` solo se cambia en las pruebas de la guardia. */
export function exigirStaging(
  env: Record<string, string | undefined> = process.env,
  esperado: string = ORIGEN_STAGING,
): string {
  const origen = env.STAGING_ORIGIN;
  if (origen === undefined || origen === "") {
    throw new Error("Guardia de staging: falta STAGING_ORIGIN (usa scripts-local/staging.mjs).");
  }
  if (esProduccion(origen) || esProduccion(esperado)) {
    throw new Error(
      "Guardia de staging: ese origen es el de producción; la matriz nunca corre allí.",
    );
  }
  if (origen !== esperado) {
    throw new Error("Guardia de staging: STAGING_ORIGIN no es exactamente el origen de staging.");
  }
  return origen;
}
