/**
 * Soporte común de las mediciones de F5-05d (`*.medicion.ts`). NO importa nada que cree un cliente de Prisma: cada medición llama
 * primero a `prepararEntorno` (la guardia de D10) y solo DESPUÉS importa `tests/integration/api/_servicios.ts` (que crea su cliente
 * al importarse). Todo cliente `pg` pasa por `conectar`, que vuelve a pasar por la guardia.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { freemem } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { exigirBaseLocal, exigirEntornoLocal, exigirInvarianteApagado } from "./guardia";

/** Donde van las salidas (fuera del repo: `Claude outputs/` está excluido de git). */
export const DIR_SALIDA = join(process.cwd(), "Claude outputs", "F5-05d", "mediciones");

/** F5-06b: las salidas de la medición de E-46. */
export const DIR_SALIDA_F506B = join(process.cwd(), "Claude outputs", "F5-06b", "mediciones");

export const SEMILLA_ESPACIO_1 = 1;
export const SEMILLA_ESPACIO_2 = 2;
export const nombreDelDR = (semilla: number) => `DR F5-05d · semilla ${semilla}`;

function variable(nombre: string): string {
  const v = process.env[nombre];
  if (!v)
    throw new Error(
      `${nombre} no está definida: corre con «node scripts-local/pruebas.mjs test:medicion <archivo>».`,
    );
  return v;
}

/**
 * La guardia de D10, ANTES de crear cualquier cliente: la URL de `moneo_app` (y la del dueño, si la medición la usa) tienen que ser
 * la base local, y el invariante tiene que estar apagado. Devuelve las URLs ya comprobadas.
 */
export function prepararEntorno(opciones: { dueno: boolean }): {
  app: string;
  dueno: string | null;
} {
  exigirEntornoLocal(); // C1: toda URL de base del entorno, antes de crear cualquier cliente
  const app = variable("TEST_APP_DATABASE_URL");
  exigirBaseLocal(app);
  let dueno: string | null = null;
  if (opciones.dueno) {
    dueno = variable("TEST_OWNER_DATABASE_URL");
    exigirBaseLocal(dueno);
  }
  exigirInvarianteApagado();
  return { app, dueno };
}

/** Un cliente `pg` conectado; la URL vuelve a pasar por la guardia aunque el llamador ya lo hiciera. */
export async function conectar(url: string): Promise<pg.Client> {
  exigirBaseLocal(url);
  const c = new pg.Client({ connectionString: url });
  // Un corte de conexión (R84) no debe tumbar el proceso con un evento sin atender: lo verá la siguiente consulta.
  c.on("error", (e) =>
    console.warn(
      `[medicion] error del cliente pg (se verá en la siguiente consulta): ${e.message}`,
    ),
  );
  await c.connect();
  return c;
}

export const memoriaLibreMB = (): number => Math.round(freemem() / 1_048_576);

/** Guarda una salida (por defecto en `Claude outputs/F5-05d/mediciones/`) (los `bigint` salen como texto). */
export function guardarSalida(
  nombre: string,
  contenido: unknown,
  /** Otra carpeta de salida (F5-06b: `Claude outputs/F5-06b/mediciones`); por defecto, la de F5-05d. */
  dir: string = DIR_SALIDA,
): string {
  mkdirSync(dir, { recursive: true });
  const texto =
    typeof contenido === "string"
      ? contenido
      : JSON.stringify(
          contenido,
          (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v),
          2,
        );
  const ruta = join(dir, nombre);
  writeFileSync(ruta, texto.endsWith("\n") ? texto : `${texto}\n`, "utf8");
  return ruta;
}

export const ahoraTexto = (): string => new Date().toISOString();

/** El actor (Ana, dueña) y el espacio de un DR ya cargado, buscado por su nombre. `null` si no existe. */
export async function buscarDR(
  dueno: pg.Client,
  semilla: number,
): Promise<{ spaceId: string; anaId: string } | null> {
  const r = await dueno.query<{ id: string; profile_id: string }>(
    `SELECT s.id, m.profile_id
       FROM space s JOIN membership m ON m.space_id = s.id AND m.role = 'owner' AND m.ended_at IS NULL
      WHERE s.name = $1 AND s.deleted_at IS NULL`,
    [nombreDelDR(semilla)],
  );
  if (r.rows.length === 0) return null;
  if (r.rows.length > 1)
    throw new Error(`Hay más de un espacio «${nombreDelDR(semilla)}»: no sé cuál usar.`);
  return { spaceId: r.rows[0]!.id, anaId: r.rows[0]!.profile_id };
}
