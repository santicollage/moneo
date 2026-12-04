// E-28 · `GET /spaces/{spaceId}/movement-entry-context` (perfil `member`).
import { contextoRegistro } from "@/server/movements/movements.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const GET = manejar(
  { ruta: "/api/v1/spaces/:spaceId/movement-entry-context", metodo: "GET" },
  withPolicy("E-28", async ({ actor }) => Response.json(await contextoRegistro(actor))),
);
