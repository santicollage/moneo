import type { RangoEstadisticas } from "./tipos";

export type ResultadoRango =
  | { readonly ok: true; readonly rango: RangoEstadisticas }
  | { readonly ok: false; readonly error: "period_out_of_range" | "range_too_large" };

/** D1 (A-7): los valores por defecto y los 422. STUB (F5-06a, rojo): se implementa en el commit siguiente. */
export function resolverRango(
  _from: string | undefined,
  _to: string | undefined,
  _hoy: string,
): ResultadoRango {
  void [_from, _to, _hoy];
  throw new Error("resolverRango: sin implementar");
}

/** Los periodos `YYYY-MM` del rango, ascendentes e inclusivos. STUB. */
export function periodosDelRango(_rango: RangoEstadisticas): string[] {
  void _rango;
  throw new Error("periodosDelRango: sin implementar");
}
