import type { FiltrosEstadisticas } from "@/domain/estadisticas";
import type { Actor } from "../shared/auth/politica";
import type { withSpaceRead } from "../shared/db/locks";

export type ConsultaStats = FiltrosEstadisticas & { from?: string; to?: string };
export type Dependencias = { ahora: () => Date; withSpaceRead: typeof withSpaceRead };

/** E-46. STUB (F5-06a, rojo): se implementa en el commit siguiente. */
export function leerEstadisticas(
  _actor: Actor,
  _consulta: ConsultaStats,
  _d?: Dependencias,
): Promise<Record<string, unknown>> {
  void [_actor, _consulta, _d];
  throw new Error("leerEstadisticas: sin implementar");
}
