/**
 * Parámetros `:categoryId` y `:subcategoryId` de las rutas de categorías (F5-03). Un id mal formado es el
 * mismo 404 canónico que uno ajeno o inventado (S-5).
 */
import { z } from "zod";
import { ErrorApi } from "../shared/http/errores";

const Id = z.uuid();

function id(crudo: string | undefined): string {
  const r = Id.safeParse(crudo);
  if (!r.success) throw new ErrorApi("not_found");
  return r.data.toLowerCase();
}

export const idCategoria = id;
export const idSubcategoria = id;
