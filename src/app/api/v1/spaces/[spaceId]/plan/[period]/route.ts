// E-41 · `GET /spaces/{spaceId}/plan/{period}` (perfil `member`).
import { leerPeriodo } from "@/server/plan/plan.params";
import { leerPlan } from "@/server/plan/plan.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const GET = manejar(
  { ruta: "/api/v1/spaces/:spaceId/plan/:period", metodo: "GET" },
  // Después de la política (T-2): el periodo mal formado es 400 solo para quien ya es miembro.
  withPolicy("E-41", async ({ actor, params }) =>
    Response.json(await leerPlan(actor, leerPeriodo(params.period))),
  ),
);
