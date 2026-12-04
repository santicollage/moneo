// E-31 · `POST /spaces/{spaceId}/movements/{movementId}/void` (perfil `member`).
import { SoloVersion } from "@/contracts/accounts";
import { idMovimiento } from "@/server/movements/movements.params";
import { anularMovimiento } from "@/server/movements/movements.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/movements/:movementId/void", metodo: "POST" },
  withPolicy("E-31", async ({ actor, params, leerJson }) => {
    const id = idMovimiento(params.movementId);
    const entrada = validar(SoloVersion, await leerJson());
    return Response.json(await anularMovimiento(actor, id, entrada));
  }),
);
