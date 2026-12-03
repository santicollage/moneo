/** STUB del commit de pruebas (rojo) de F5-03: lo implementa el commit siguiente. */
import type { Tx } from "../shared/db/locks";

export const disponibleCategoria: (
  tx: Tx,
  spaceId: string,
  categoryId: string,
  periodo: string,
) => Promise<bigint> = () => {
  throw new Error("no implementado (F5-03)");
};
