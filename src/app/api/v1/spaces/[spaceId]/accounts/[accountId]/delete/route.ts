// E-24 · `POST /spaces/{spaceId}/accounts/{accountId}/delete` (perfil `member`).
import { SoloVersion } from "@/contracts/accounts";
import { idCuenta } from "@/server/accounts/accounts.params";
import { borrarCuenta } from "@/server/accounts/accounts.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/accounts/:accountId/delete", metodo: "POST" },
  withPolicy("E-24", async ({ actor, params, leerJson }) => {
    const id = idCuenta(params.accountId);
    const entrada = validar(SoloVersion, await leerJson());
    await borrarCuenta(actor, id, entrada);
    return new Response(null, { status: 204 });
  }),
);
