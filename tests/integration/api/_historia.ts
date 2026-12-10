/**
 * El bucle COMÚN de los diferenciales por los servicios (F5-05c [c58], F5-06b [c22]): escribe una secuencia de operaciones abstractas en
 * un espacio nuevo por los servicios (`_servicios.ts`) y, antes de seguir, comprueba que el dominio y el servicio coinciden en aceptar
 * o rechazar cada una. Devuelve el contexto del espacio y el estado final del dominio.
 */
import { aplicarOperacion, type EstadoEspacio } from "@/domain/espacio";
import { concretar, estadoInicial, type OpAbstracta } from "../../generadores/operaciones";
import { ejecutar, sembrar, type Contexto } from "./_servicios";

export type TrazaOp = { tipo: string; dominio: string | null; servicio: string | null };

export async function escribirHistoria(
  secuencia: readonly OpAbstracta[],
  /** Opcional: deja aquí cómo respondieron el dominio y el servicio a cada operación (motivo, o null si aceptó). */
  traza?: TrazaOp[],
): Promise<{ ctx: Contexto; estado: EstadoEspacio }> {
  const ctx = await sembrar();
  let estado = estadoInicial();
  for (const [i, abstracta] of secuencia.entries()) {
    const c = concretar(estado, abstracta);
    if (!c) continue;
    const dominio = aplicarOperacion(estado, c.op);
    const servicio = await ejecutar(ctx, abstracta.actor, c.op);
    traza?.push({
      tipo: c.op.tipo,
      dominio: dominio.ok ? null : dominio.motivo,
      servicio: servicio.ok ? null : servicio.motivo,
    });
    if (servicio.ok !== dominio.ok) {
      throw new Error(
        `ACUERDO roto en la operación ${i} (${c.op.tipo}): dominio ${dominio.ok ? "acepta" : `rechaza (${dominio.motivo})`} ≠ servicio ${servicio.ok ? "acepta" : `rechaza (${servicio.motivo})`}`,
      );
    }
    estado = dominio.estado;
  }
  return { ctx, estado };
}
