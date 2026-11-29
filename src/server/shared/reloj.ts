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
