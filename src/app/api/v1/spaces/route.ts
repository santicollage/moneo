// E-11 · `POST /spaces`: crear espacio compartido (UC-03, perfil `no_space`, S6).
import { CrearEspacio } from "@/contracts/spaces";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";
import { crearEspacio } from "@/server/spaces/spaces.service";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const POST = manejar(
  { ruta: "/api/v1/spaces", metodo: "POST" },
  withPolicy("E-11", async ({ actor, leerJson }) => {
    const entrada = validar(CrearEspacio, await leerJson());
    return Response.json(await crearEspacio(actor, entrada), { status: 201 });
  }),
);
