// E-12 · `GET /spaces/{spaceId}`: el espacio y sus miembros activos (perfil `member`).
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { leerEspacio } from "@/server/spaces/spaces.service";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const GET = manejar(
  { ruta: "/api/v1/spaces/:spaceId", metodo: "GET" },
  withPolicy("E-12", async ({ actor }) => Response.json(await leerEspacio(actor))),
);
