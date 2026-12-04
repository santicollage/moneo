// E-29 · `POST /spaces/{spaceId}/movements` (perfil `member`). E-26 (GET) llega en F5-04c al mismo archivo.
import { ClaveIdempotencia, NuevoMovimiento } from "@/contracts/movements";
import { crearMovimiento } from "@/server/movements/movements.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { ErrorApi } from "@/server/shared/http/errores";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

const CABECERA_CLAVE = "Idempotency-Key";

export const POST = manejar(
  { ruta: "/api/v1/spaces/:spaceId/movements", metodo: "POST" },
  withPolicy("E-29", async ({ actor, peticion, leerJson }) => {
    // Después de `withPolicy` (T-2): An, SE y Ot reciben su 401/404 aunque falte la cabecera.
    const crudo = peticion.headers.get(CABECERA_CLAVE);
    if (crudo === null || crudo.trim() === "") throw new ErrorApi("idempotency_key_missing");
    const clave = ClaveIdempotencia.safeParse(crudo.trim());
    if (!clave.success) {
      throw new ErrorApi("invalid_request", {
        errors: [{ field: CABECERA_CLAVE, rule: "invalid_uuid" }],
      });
    }
    const entrada = validar(NuevoMovimiento, await leerJson());
    const { creado, cuerpo } = await crearMovimiento(actor, clave.data, entrada);
    return creado
      ? Response.json(cuerpo, { status: 201 })
      : Response.json(cuerpo, { status: 200, headers: { "Idempotent-Replayed": "true" } });
  }),
);
