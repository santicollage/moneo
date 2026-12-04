/**
 * ¿Este error es la violación de un índice ÚNICO concreto? (F5-01, M-18, `12-diseno-api.md` §1.6).
 *
 * Una violación de constraint que llega a la base es un 500 a propósito, salvo las que el diseño
 * traduce a propósito (M-18 → 409 `already_in_space`). Para esa, el servicio pregunta aquí por el NOMBRE
 * del índice: nunca se traduce «cualquier 23505». El UNIQUE de la clave de idempotencia
 * (`movement_space_id_created_by_id_client_request_id_key`, A-4) NO se traduce: la clave repetida se detecta
 * BUSCÁNDOLA bajo `withSpaceLock`, y su violación solo puede venir de un bug de bloqueo → 500 (EN-28, D3 de F5-04).
 *
 * Forma con Prisma 7 + @prisma/adapter-pg (como en `errores.ts`): `code` P2002 y la causa del
 * adaptador en `meta.driverAdapterError.cause` (`originalCode` 23505 y `constraint`). Con `pg`
 * directo: `code` 23505 y `constraint`. Leído en @prisma/adapter-pg 7.10.1 (`dist/index.mjs`, caso
 * "23505"): si Postgres trae el nombre de la restricción, el adaptador da `constraint: { index }`;
 * solo sin nombre cae a `{ fields }` (y entonces esto da `false` → 500, a propósito). La prueba de
 * integración de E-11 (carrera del caso 4) lo verifica contra PG 17.
 * No se importan las clases de Prisma: basta la forma, y nunca se lee el mensaje.
 */

type Forma = {
  code?: unknown;
  constraint?: unknown;
  meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; constraint?: unknown } } };
};

/** Junta los textos de `constraint`, sea un string o un objeto `{ index }` / `{ fields }`. */
function nombres(c: unknown): string[] {
  if (typeof c === "string") return [c];
  if (typeof c !== "object" || c === null) return [];
  return Object.values(c as Record<string, unknown>).flatMap((v) =>
    typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === "string") : [],
  );
}

export function esViolacionUnica(err: unknown, indice: string): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as Forma;
  const causa = e.meta?.driverAdapterError?.cause;
  const unica = e.code === "P2002" || e.code === "23505" || causa?.originalCode === "23505";
  if (!unica) return false;
  return [...nombres(causa?.constraint), ...nombres(e.constraint)].includes(indice);
}
