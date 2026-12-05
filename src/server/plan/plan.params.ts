/** Parámetro `:period` de E-41 (D6 de F5-05, EN-29 punto 4). */
import { ErrorApi } from "../shared/http/errores";

const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * `YYYY-MM` bien formado (mes 01 a 12, solo dígitos ASCII). Cualquier otra cosa (`2026-13`, `2026-1`, `abc`, `2026-11-01`) es
 * 400 `invalid_request` con `field: period`; nunca se devuelve el valor recibido. El rango (≥ `2000-01` y ≤ mes actual) lo
 * decide el servicio con el reloj de la app: es 422, no 400.
 */
export function leerPeriodo(crudo: string | undefined): string {
  if (crudo === undefined || !PERIODO.test(crudo)) {
    throw new ErrorApi("invalid_request", {
      errors: [{ field: "period", rule: "invalid_period" }],
    });
  }
  return crudo;
}
