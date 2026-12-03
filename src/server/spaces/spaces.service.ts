/**
 * Servicio de espacios (F5-01, UC-03, UC-04 p1, ADR-013, D-14).
 *
 * Recibe `actor` (nunca la petición ni la sesión). Abre la transacción con `locks.ts` y delega en el
 * repositorio. No sabe de HTTP salvo `ErrorApi`.
 */
import type { EntradaCrearEspacio, SalidaEspacio } from "@/contracts/spaces";
import type { Actor } from "../shared/auth/politica";
import { insertarSemilla } from "../categories/categories.repo";
import { withNewSpace, withSpaceRead } from "../shared/db/locks";
import { esViolacionUnica } from "../shared/db/violaciones";
import { ErrorApi } from "../shared/http/errores";
import { insertarEspacio, leerEspacio as leerEspacioRepo } from "./spaces.repo";

/** Índice parcial de M-18 (S6): una membresía activa por persona en v1. */
export const INDICE_UNA_MEMBRESIA = "membership_one_active_per_profile";

export type Transacciones = {
  withNewSpace: typeof withNewSpace;
  withSpaceRead: typeof withSpaceRead;
};
const porDefecto: Transacciones = { withNewSpace, withSpaceRead };

/**
 * E-11. La semilla de categorías (S8) se crea en la MISMA transacción: si falla algo, no queda ni el espacio,
 * ni la membresía, ni ninguna categoría. `withPolicy` (`no_space`) ya rechazó a quien tenía espacio; la carrera del doble toque
 * (dos peticiones que pasan la política a la vez) la resuelve el índice de M-18 → 409, no un 500.
 */
export async function crearEspacio(
  actor: Actor,
  entrada: EntradaCrearEspacio,
  t: Transacciones = porDefecto,
): Promise<{ spaceId: string }> {
  try {
    return await t.withNewSpace(async (tx, spaceId) => {
      await insertarEspacio(tx, spaceId, { creadorId: actor.profileId, nombre: entrada.name });
      await insertarSemilla(tx, spaceId, actor.profileId, entrada.seedCategories);
      return { spaceId };
    });
  } catch (e) {
    if (esViolacionUnica(e, INDICE_UNA_MEMBRESIA)) throw new ErrorApi("already_in_space");
    throw e;
  }
}

/** E-12. El `spaceId` es el que validó `withPolicy` (`member`); el repositorio filtra otra vez por él. */
export async function leerEspacio(
  actor: Actor,
  t: Transacciones = porDefecto,
): Promise<SalidaEspacio> {
  if (actor.spaceId === null) throw new Error("leerEspacio sin spaceId: la ruta no es `member`");
  const espacio = await t.withSpaceRead(actor.spaceId, (tx, spaceId) =>
    leerEspacioRepo(tx, spaceId),
  );
  if (!espacio) throw new ErrorApi("not_found");
  return espacio;
}
