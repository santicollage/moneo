// E-17 · `POST /invitations/accept`: entrar al espacio como colaboradora (UC-05, perfil `invitation_token`).
import { EntradaToken } from "@/contracts/invitations";
import { aceptarInvitacion } from "@/server/invitations/invitations.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const POST = manejar(
  { ruta: "/api/v1/invitations/accept", metodo: "POST" },
  withPolicy("E-17", async ({ actor, leerJson }) => {
    const entrada = validar(EntradaToken, await leerJson());
    return Response.json(await aceptarInvitacion(actor, entrada));
  }),
);
