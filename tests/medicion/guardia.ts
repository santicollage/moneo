/**
 * Guardia de la medición (F5-05d, D10): la carga y las mediciones corren SOLO contra la base local de Supabase (`127.0.0.1`,
 * `localhost` o `::1`, puerto 54322). Staging y prod nunca: cargar el DR allí dejaría perfiles sin usuario de Auth y rompería M-2
 * en F5-07. Cada `*.medicion.ts` la llama en `beforeAll`, ANTES de crear cualquier cliente, con cada URL que use.
 *
 * Los mensajes de error dicen el host y el puerto, nunca la URL completa (lleva la contraseña).
 */
const HOSTS_LOCALES = new Set(["127.0.0.1", "localhost", "[::1]"]);
const PUERTO_LOCAL = "54322";

export function exigirBaseLocal(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(
      "Guardia de la medición: la URL de la base no se puede leer (no se repite aquí).",
    );
  }
  if (u.search !== "") {
    throw new Error(
      "Guardia de la medición (D10): la URL de la base no puede llevar parámetros (?host=… cambiaría el destino).",
    );
  }
  if (!HOSTS_LOCALES.has(u.hostname)) {
    throw new Error(
      `Guardia de la medición (D10): el host «${u.hostname}» no es local; solo 127.0.0.1, localhost o ::1.`,
    );
  }
  if (u.port !== PUERTO_LOCAL) {
    throw new Error(
      `Guardia de la medición (D10): el puerto «${u.port || "(ninguno)"}» no es el de la base local (${PUERTO_LOCAL}).`,
    );
  }
}

/** La medición corre con el invariante APAGADO; solo R68 lo enciende, por su cuenta y lo restaura. */
export function exigirInvarianteApagado(
  env: Record<string, string | undefined> = process.env,
): void {
  if (env.MONEO_INVARIANTE_TX?.trim() === "1") {
    throw new Error(
      "Guardia de la medición: MONEO_INVARIANTE_TX está encendida; la medición la necesita apagada (solo R68 la enciende).",
    );
  }
}

/** Las variables del entorno que pueden llevar la URL de una base de datos (las de Prisma, el dueño y las de las pruebas). */
const VARIABLES_URL = [
  "DATABASE_URL",
  "DIRECT_URL",
  "DB_OWNER_URL",
  "TEST_APP_DATABASE_URL",
  "TEST_OWNER_DATABASE_URL",
  "SHADOW_DATABASE_URL",
];

/**
 * C1 (F5-05d): TODA URL de base presente en el entorno tiene que ser local, además de las que la medición use directamente. Una
 * variable ausente o vacía no es error. El error nombra la variable, nunca la URL.
 */
export function exigirEntornoLocal(env: Record<string, string | undefined> = process.env): void {
  for (const nombre of VARIABLES_URL) {
    const url = env[nombre];
    if (!url) continue;
    try {
      exigirBaseLocal(url);
    } catch (e) {
      throw new Error(`Variable ${nombre}: ${e instanceof Error ? e.message : "URL no local"}`, {
        cause: e,
      });
    }
  }
}
