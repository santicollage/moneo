// E-19 · `GET /spaces/{spaceId}/accounts/{accountId}` y E-21 · `PATCH` (perfil `member`).
import { EditarCuenta } from "@/contracts/accounts";
import { idCuenta } from "@/server/accounts/accounts.params";
import { editarCuenta, leerCuenta } from "@/server/accounts/accounts.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const GET = manejar(
  { ruta: "/api/v1/spaces/:spaceId/accounts/:accountId", metodo: "GET" },
  withPolicy("E-19", async ({ actor, params }) =>
    Response.json(await leerCuenta(actor, idCuenta(params.accountId))),
  ),
);

export const PATCH = manejar(
  { ruta: "/api/v1/spaces/:spaceId/accounts/:accountId", metodo: "PATCH" },
  withPolicy("E-21", async ({ actor, params, leerJson }) => {
    const id = idCuenta(params.accountId);
    const entrada = validar(EditarCuenta, await leerJson());
    return Response.json(await editarCuenta(actor, id, entrada));
  }),
);
