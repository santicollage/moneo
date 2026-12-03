// E-32 · `GET /spaces/{spaceId}/categories` y E-33 · `POST /spaces/{spaceId}/categories` (perfil `member`).
import { CrearCategoria } from "@/contracts/categories";
import { crearCategoria, listarCategorias } from "@/server/categories/categories.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const GET = manejar(
  { ruta: "/api/v1/spaces/:spaceId/categories", metodo: "GET" },
  withPolicy("E-32", async ({ actor }) => Response.json(await listarCategorias(actor))),
);

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/categories", metodo: "POST" },
  withPolicy("E-33", async ({ actor, leerJson }) => {
    const entrada = validar(CrearCategoria, await leerJson());
    return Response.json(await crearCategoria(actor, entrada), { status: 201 });
  }),
);
