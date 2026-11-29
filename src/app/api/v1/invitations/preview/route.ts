// E-16 · `POST /invitations/preview`: a qué espacio invita el token (UC-05 p2, perfil `invitation_token`).
// Sin sesión → 401 (F5-01-D2): mientras el registro sea cerrado, nadie anónimo ve el nombre.
import { EntradaToken } from "@/contracts/invitations";
import { vistaPrevia } from "@/server/invitations/invitations.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const POST = manejar(
  { ruta: "/api/v1/invitations/preview", metodo: "POST" },
  withPolicy("E-16", async ({ actor, leerJson }) => {
    const entrada = validar(EntradaToken, await leerJson());
    return Response.json(await vistaPrevia(actor, entrada));
  }),
);
