// E-37 · `POST /spaces/{spaceId}/categories/{categoryId}/subcategories` (perfil `member`).
import { CrearSubcategoria } from "@/contracts/categories";
import { idCategoria } from "@/server/categories/categories.params";
import { crearSubcategoria } from "@/server/categories/categories.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/categories/:categoryId/subcategories", metodo: "POST" },
  withPolicy("E-37", async ({ actor, params, leerJson }) => {
    const id = idCategoria(params.categoryId);
    const entrada = validar(CrearSubcategoria, await leerJson());
    return Response.json(await crearSubcategoria(actor, id, entrada), { status: 201 });
  }),
);
