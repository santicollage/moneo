/**
 * STUB de F5-04a (commit de pruebas en rojo): las firmas que usan las pruebas; lanzan hasta que
 * llegue la implementación.
 */
import type { Actor } from "../shared/auth/politica";
import { withSpaceLock, withSpaceRead } from "../shared/db/locks";

export type Dependencias = {
  ahora: () => Date;
  withSpaceLock: typeof withSpaceLock;
  withSpaceRead: typeof withSpaceRead;
};

export const crearMovimiento: (
  actor: Actor,
  clave: string,
  entrada: unknown,
  d?: Dependencias,
) => Promise<{ creado: boolean; cuerpo: unknown }> = () => {
  throw new Error("no implementado (F5-04a)");
};
