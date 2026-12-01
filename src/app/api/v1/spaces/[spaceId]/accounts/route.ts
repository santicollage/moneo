// E-18 · `GET /spaces/{spaceId}/accounts` y E-20 · `POST /spaces/{spaceId}/accounts` (perfil `member`).
import { CrearCuenta } from "@/contracts/accounts";
import { crearCuenta, listarCuentas } from "@/server/accounts/accounts.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const GET = manejar(
  { ruta: "/api/v1/spaces/:spaceId/accounts", metodo: "GET" },
  withPolicy("E-18", async ({ actor }) => Response.json(await listarCuentas(actor))),
);

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/accounts", metodo: "POST" },
  withPolicy("E-20", async ({ actor, leerJson }) => {
    const entrada = validar(CrearCuenta, await leerJson());
    return Response.json(await crearCuenta(actor, entrada), { status: 201 });
  }),
);
