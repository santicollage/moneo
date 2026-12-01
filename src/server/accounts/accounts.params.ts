/** Parámetro `:accountId` de las rutas de cuentas (F5-02). Un id mal formado es el mismo 404 que uno ajeno (S-5). */
import { z } from "zod";
import { ErrorApi } from "../shared/http/errores";

const IdCuenta = z.uuid();

export function idCuenta(crudo: string | undefined): string {
  const id = IdCuenta.safeParse(crudo);
  if (!id.success) throw new ErrorApi("not_found");
  return id.data.toLowerCase();
}
