/** Parámetro `:movementId` de las rutas de movimientos (F5-04b). Un id mal formado es el mismo 404 que uno ajeno (S-5). */
import { z } from "zod";
import { ErrorApi } from "../shared/http/errores";

const IdMovimiento = z.uuid();

export function idMovimiento(crudo: string | undefined): string {
  const id = IdMovimiento.safeParse(crudo);
  if (!id.success) throw new ErrorApi("not_found");
  return id.data.toLowerCase();
}
