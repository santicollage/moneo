// E-38 · `PATCH /spaces/{spaceId}/subcategories/{subcategoryId}` (perfil `member`).
import { RenombrarSubcategoria } from "@/contracts/categories";
import { idSubcategoria } from "@/server/categories/categories.params";
import { renombrarSubcategoria } from "@/server/categories/categories.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const PATCH = manejar(
  { ruta: "/api/v1/spaces/:spaceId/subcategories/:subcategoryId", metodo: "PATCH" },
  withPolicy("E-38", async ({ actor, params, leerJson }) => {
    const id = idSubcategoria(params.subcategoryId);
    const entrada = validar(RenombrarSubcategoria, await leerJson());
    return Response.json(await renombrarSubcategoria(actor, id, entrada));
  }),
);
