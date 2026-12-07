// E-44 · `GET /spaces/{spaceId}/plan/{period}/repeat-previous` y E-45 · `POST` (perfil `member`): repetir el mes anterior.
import { RepetirMes } from "@/contracts/plan";
import { leerPeriodo } from "@/server/plan/plan.params";
import { repetirMes, vistaPreviaRepetir } from "@/server/plan/plan.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const GET = manejar(
  { ruta: "/api/v1/spaces/:spaceId/plan/:period/repeat-previous", metodo: "GET" },
  // Después de la política (T-2): el periodo mal formado es 400 solo para quien ya es miembro.
  withPolicy("E-44", async ({ actor, params }) =>
    Response.json(await vistaPreviaRepetir(actor, leerPeriodo(params.period))),
  ),
);

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/plan/:period/repeat-previous", metodo: "POST" },
  withPolicy("E-45", async ({ actor, params, leerJson }) => {
    // Orden de la tabla: política → periodo mal formado (400) → esquema (400); el rango (422) lo decide el servicio.
    const periodo = leerPeriodo(params.period);
    const entrada = validar(RepetirMes, await leerJson());
    return Response.json(await repetirMes(actor, periodo, { fingerprint: entrada.fingerprint }));
  }),
);
