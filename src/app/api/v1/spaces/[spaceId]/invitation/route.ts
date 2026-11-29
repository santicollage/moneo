// E-13 · `GET /spaces/{spaceId}/invitation`: la invitación vigente, sin el token (UC-04, perfil `owner`).
import { leerInvitacion } from "@/server/invitations/invitations.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const GET = manejar(
  { ruta: "/api/v1/spaces/:spaceId/invitation", metodo: "GET" },
  withPolicy("E-13", async ({ actor }) => Response.json(await leerInvitacion(actor))),
);
