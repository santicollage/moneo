/**
 * Reloj de la app (EN-6, EN-27, F5-01b).
 *
 * «Ahora» se toma aquí, ANTES de abrir una transacción, y se pasa como parámetro a la base. Nunca
 * `now()` en una regla de negocio: el reloj de Postgres no se puede fijar en una prueba, y los
 * bordes (una invitación vale a las 71:59 y no a las 72:00, RNF-SEG-05) tienen que probarse
 * exactos. Las columnas `created_at` con `DEFAULT now()` siguen siendo de la base: son registro,
 * no regla.
 */
let fijo: (() => Date) | undefined;

/** Solo para las pruebas (y `undefined` para volver al reloj real). */
export function fijarReloj(reloj: (() => Date) | undefined): void {
  fijo = reloj;
}

export function ahora(): Date {
  return fijo ? fijo() : new Date();
}

/** «Hoy» en America/Bogota como `YYYY-MM-DD` (RN-15, M-19). Siempre sobre un `Date` del reloj de la app. */
export function fechaBogota(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}
