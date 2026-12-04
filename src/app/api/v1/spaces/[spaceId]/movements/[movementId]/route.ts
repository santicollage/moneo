// E-27 · `GET /spaces/{spaceId}/movements/{movementId}` y E-30 · `PATCH` (perfil `member`).
import { idMovimiento } from "@/server/movements/movements.params";
import { editarMovimiento, obtenerMovimiento } from "@/server/movements/movements.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const GET = manejar(
  { ruta: "/api/v1/spaces/:spaceId/movements/:movementId", metodo: "GET" },
  withPolicy("E-27", async ({ actor, params }) =>
    Response.json(await obtenerMovimiento(actor, idMovimiento(params.movementId))),
  ),
);

export const PATCH = manejar(
  { ruta: "/api/v1/spaces/:spaceId/movements/:movementId", metodo: "PATCH" },
  withPolicy("E-30", async ({ actor, params, leerJson }) => {
    // El id mal formado es 404 ANTES de leer el cuerpo; el esquema permisivo (400) corre en el servicio, antes del bloqueo.
    const id = idMovimiento(params.movementId);
    return Response.json(await editarMovimiento(actor, id, await leerJson()));
  }),
);
