/** F5-04c · STUB del rojo: la implementación llega en el commit siguiente. */
import type { Derivados, EstadoEspacio } from "./estado";

export function saldoDe(estado: EstadoEspacio, cuentaId: string): bigint {
  void estado;
  void cuentaId;
  throw new Error("F5-04c: saldoDe pendiente");
}

export function derivados(estado: EstadoEspacio): Derivados {
  void estado;
  throw new Error("F5-04c: derivados pendiente");
}

/** El periodo actual (`YYYY-MM-01`) del estado. */
export function periodoActual(estado: EstadoEspacio): string {
  void estado;
  throw new Error("F5-04c: periodoActual pendiente");
}
