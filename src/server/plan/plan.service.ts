/** Servicio del plan (E-41, F5-05a). STUB del commit de pruebas en rojo. */
import type { SalidaPlan } from "@/contracts/plan";
import type { Actor } from "../shared/auth/politica";
import { withSpaceRead } from "../shared/db/locks";
import { ahora as relojApp } from "../shared/reloj";

export type Dependencias = {
  ahora: () => Date;
  withSpaceRead: typeof withSpaceRead;
};

export async function leerPlan(
  _actor: Actor,
  _periodo: string,
  d: Dependencias = { ahora: relojApp, withSpaceRead },
): Promise<SalidaPlan> {
  void d;
  throw new Error("F5-05a: leerPlan pendiente");
}
