// E-46 · `GET /spaces/{spaceId}/stats` (perfil `member`).
import { leerConsultaStats } from "@/server/stats/stats.params";
import { leerEstadisticas } from "@/server/stats/stats.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const GET = manejar(
  { ruta: "/api/v1/spaces/:spaceId/stats", metodo: "GET" },
  // Después de `withPolicy` (T-2): An, SE y Ot reciben su 401/404 aunque la consulta sea inválida.
  withPolicy("E-46", async ({ actor, peticion }) =>
    Response.json(await leerEstadisticas(actor, leerConsultaStats(new URL(peticion.url)))),
  ),
);
