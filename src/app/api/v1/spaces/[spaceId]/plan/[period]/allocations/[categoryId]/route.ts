// E-42 · `PUT /spaces/{spaceId}/plan/{period}/allocations/{categoryId}` (perfil `member`).
import { FijarCelda } from "@/contracts/plan";
import { idCategoria } from "@/server/categories/categories.params";
import { leerPeriodo } from "@/server/plan/plan.params";
import { fijarCelda } from "@/server/plan/plan.service";
import { withPolicy } from "@/server/shared/auth/politica";
import { manejar } from "@/server/shared/http/manejar";
import { validar } from "@/server/shared/http/validar";

export const dynamic = "force-dynamic";
// R68 (F4-06a-D2): tope propio; Hobby da 300 s por defecto.
export const maxDuration = 25;

export const PUT = manejar(
  { ruta: "/api/v1/spaces/:spaceId/plan/:period/allocations/:categoryId", metodo: "PUT" },
  withPolicy("E-42", async ({ actor, params, leerJson }) => {
    // Orden de la tabla: un `categoryId` mal formado es el 404 canónico; después el periodo (400) y el cuerpo (400).
    const categoryId = idCategoria(params.categoryId);
    const periodo = leerPeriodo(params.period);
    const entrada = validar(FijarCelda, await leerJson());
    return Response.json(
      await fijarCelda(actor, periodo, categoryId, {
        amount: entrada.amount,
        version: entrada.version,
      }),
    );
  }),
);
