// E-25 · `POST /spaces/{spaceId}/accounts/{accountId}/balance-adjustments` (perfil `member`, EN-7).
// 201 con el movimiento creado; 200 con `movement: null` si el saldo ya era el objetivo.
import { AjustarSaldo } from "@/contracts/accounts";
import { idCuenta } from "@/server/accounts/accounts.params";
import { ajustarSaldo } from "@/server/accounts/accounts.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/accounts/:accountId/balance-adjustments", metodo: "POST" },
  withPolicy("E-25", async ({ actor, params, leerJson }) => {
    const id = idCuenta(params.accountId);
    const entrada = validar(AjustarSaldo, await leerJson());
    const { creado, cuerpo } = await ajustarSaldo(actor, id, entrada);
    return Response.json(cuerpo, { status: creado ? 201 : 200 });
  }),
);
