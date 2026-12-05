// E-43 · `POST /spaces/{spaceId}/plan/{period}/allocation-moves` (perfil `member`).
import { MoverAsignacion } from "@/contracts/plan";
import { leerPeriodo } from "@/server/plan/plan.params";
import { moverAsignacion } from "@/server/plan/plan.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/plan/:period/allocation-moves", metodo: "POST" },
  withPolicy("E-43", async ({ actor, params, leerJson }) => {
    const periodo = leerPeriodo(params.period);
    const entrada = validar(MoverAsignacion, await leerJson());
    return Response.json(await moverAsignacion(actor, periodo, entrada));
  }),
);
