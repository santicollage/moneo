// E-15 · `POST /spaces/{spaceId}/invitations/{invitationId}/revoke` (UC-04 A3, perfil `owner`).
import { z } from "zod";
import { CuerpoVacio } from "@/contracts/invitations";
import { revocarInvitacion } from "@/server/invitations/invitations.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { ErrorApi } from "@/server/shared/http/errores";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

const IdInvitacion = z.uuid();

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/invitations/:invitationId/revoke", metodo: "POST" },
  withPolicy("E-15", async ({ actor, params, leerJson }) => {
    // Un id mal formado es el mismo 404 que uno ajeno (S-5), sin llegar a la base.
    const id = IdInvitacion.safeParse(params.invitationId);
    if (!id.success) throw new ErrorApi("not_found");
    // Sin cuerpo es lo mismo que `{}`; `null` o un campo desconocido siguen siendo 400.
    const cuerpo = await leerJson();
    validar(CuerpoVacio, cuerpo === undefined ? {} : cuerpo);
    await revocarInvitacion(actor, id.data.toLowerCase());
    return new Response(null, { status: 204 });
  }),
);
