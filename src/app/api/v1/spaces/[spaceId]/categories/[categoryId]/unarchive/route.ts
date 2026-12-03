// E-36 · `POST /spaces/{spaceId}/categories/{categoryId}/unarchive` (perfil `member`).
import { SoloVersion } from "@/contracts/categories";
import { idCategoria } from "@/server/categories/categories.params";
import { desarchivarCategoria } from "@/server/categories/categories.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/categories/:categoryId/unarchive", metodo: "POST" },
  withPolicy("E-36", async ({ actor, params, leerJson }) => {
    const id = idCategoria(params.categoryId);
    const entrada = validar(SoloVersion, await leerJson());
    return Response.json(await desarchivarCategoria(actor, id, entrada));
  }),
);
