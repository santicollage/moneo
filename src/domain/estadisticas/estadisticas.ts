import type { EstadoEspacio } from "../espacio/estado";
import type {
  CatalogoEstadisticas,
  FiltrosEstadisticas,
  RangoEstadisticas,
  ResultadoEstadisticas,
} from "./tipos";

/** La gemela pura de E-46 (UC-21). STUB (F5-06a, rojo). */
export function estadisticas(
  _estado: EstadoEspacio,
  _filtros: FiltrosEstadisticas,
  _rango: RangoEstadisticas,
  _catalogo: CatalogoEstadisticas,
): ResultadoEstadisticas {
  void [_estado, _filtros, _rango, _catalogo];
  throw new Error("estadisticas: sin implementar");
}
