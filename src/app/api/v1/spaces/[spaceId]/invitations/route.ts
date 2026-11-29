// E-14 · `POST /spaces/{spaceId}/invitations`: crear invitación; el token sale una sola vez (UC-04, `owner`).
import { CuerpoVacio } from "@/contracts/invitations";
import { crearInvitacion } from "@/server/invitations/invitations.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/invitations", metodo: "POST" },
  withPolicy("E-14", async ({ actor, leerJson }) => {
    // Sin cuerpo es lo mismo que `{}`; `null` o un campo desconocido siguen siendo 400.
    const cuerpo = await leerJson();
    validar(CuerpoVacio, cuerpo === undefined ? {} : cuerpo);
    // `manejar` ya pone `Cache-Control: no-store` en toda respuesta: el token no queda en cachés.
    return Response.json(await crearInvitacion(actor), { status: 201 });
  }),
);
