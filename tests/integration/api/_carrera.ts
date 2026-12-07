/**
 * Dos (o más) peticiones realmente simultáneas contra el mismo espacio (patrón de `cuentas.test.ts`,
 * F5-02): una conexión retiene el bloqueo del espacio, se lanzan las peticiones, se espera —medido en la
 * base, por pid— a que TODAS estén esperando ese bloqueo y solo entonces se suelta. Sin sleeps fijos; el
 * plazo (2 s, R83: ninguna prueba retiene un bloqueo más de 2 s reales) es menor que el `lock_timeout` (5 s).
 */
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { withSpaceLock } from "@/server/shared/db/locks";
import type { Mundo } from "./_mundo";

export const ORIGEN_CARRERA = "http://localhost:3000";

export type Manejador = (
  peticion: Request,
  args?: { params?: Promise<Record<string, string>> },
) => Promise<Response>;

/** Espera hasta que `cond` sea verdadera (sin sleeps fijos). */
export async function hasta(cond: () => Promise<boolean>, plazoMs: number): Promise<void> {
  const fin = Date.now() + plazoMs;
  while (!(await cond())) {
    if (Date.now() > fin) throw new Error("la condición no se cumplió a tiempo");
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** Sesiones esperando, directa o en cadena, el bloqueo que retiene la conexión `pid`. */
export async function esperandoA(p: PrismaClient, pid: number): Promise<number> {
  const filas = await p.$queryRaw<{ n: bigint }[]>`
    WITH RECURSIVE cadena(pid) AS (
      SELECT ${pid}::int
      UNION
      SELECT a.pid FROM pg_stat_activity a JOIN cadena c ON c.pid = ANY(pg_blocking_pids(a.pid))
    )
    SELECT count(*) - 1 AS n FROM cadena`;
  return Number(filas[0]?.n ?? 0n);
}

/** Cuántos ms de diferencia entre `Date.now()` y `performance.now()` se toman como un salto del reloj (R83). */
const SALTO_RELOJ_MS = 250;

/**
 * Diagnóstico cuando vence el plazo de `carrera()` (heredado del fix R84): el último `esperandoA`, el tiempo transcurrido con
 * `Date.now()` y con `performance.now()` (si difieren, `salto de reloj`) y, por cada `client backend` de la base, su pid,
 * estado, evento de espera y quién lo bloquea. Sin la columna `query` (no lleva montos ni textos de consultas). Si la consulta
 * falla, lo dice y deja el error original en el mensaje.
 */
async function diagnosticoDeVencimiento(
  p: PrismaClient,
  ultimo: number | null,
  inicio: { fecha: number; relojPerf: number },
  original: unknown,
): Promise<string> {
  const porFecha = Date.now() - inicio.fecha;
  const porPerf = Math.round(performance.now() - inicio.relojPerf);
  const lineas = [
    `carrera(): venció el plazo. Error original: ${original instanceof Error ? original.message : String(original)}`,
    `esperandoA = ${ultimo ?? "sin medir"}; transcurrido: Date.now() ${porFecha} ms, performance.now() ${porPerf} ms${
      Math.abs(porFecha - porPerf) > SALTO_RELOJ_MS ? " (salto de reloj)" : ""
    }`,
  ];
  try {
    const filas = await p.$queryRaw<
      {
        pid: number;
        state: string | null;
        wait_event_type: string | null;
        wait_event: string | null;
        bloqueado_por: number[];
      }[]
    >`
      SELECT pid, state, wait_event_type, wait_event, pg_blocking_pids(pid) AS bloqueado_por
        FROM pg_stat_activity
       WHERE backend_type = 'client backend' AND datname = current_database()
       ORDER BY pid`;
    for (const f of filas) {
      lineas.push(
        `  pid=${f.pid} state=${f.state ?? "-"} wait=${f.wait_event_type ?? "-"}/${f.wait_event ?? "-"} bloqueado_por=[${f.bloqueado_por.join(",")}]`,
      );
    }
  } catch (err) {
    lineas.push(
      `  (la consulta de diagnóstico falló: ${err instanceof Error ? err.message : String(err)})`,
    );
  }
  return lineas.join("\n");
}

export async function carrera(
  p: PrismaClient,
  mundo: Mundo,
  pedidos: ((quien: string) => Promise<Response>)[],
  sesiones: Record<string, Sesion>,
  /** R83: abre las conexiones de las peticiones ANTES de tomar el bloqueo, para que los 2 s midan solo la espera. */
  calentar?: () => Promise<unknown>,
): Promise<Response[]> {
  await calentar?.();
  let soltar!: () => void;
  const retenido = new Promise<void>((r) => (soltar = r));
  let entro!: (pid: number) => void;
  const dentro = new Promise<number>((r) => (entro = r));
  const bloqueo = withSpaceLock(
    { profileId: mundo.ana.id },
    mundo.X,
    async (tx) => {
      const filas = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      entro(filas[0]!.pid);
      await retenido;
    },
    p,
  );
  const pid = await dentro;
  // Cada petición lleva su sesión en una cabecera; `como()` global no sirve con varias a la vez.
  fijarVerificador((req) => Promise.resolve(sesiones[req.headers.get("x-quien") ?? ""] ?? null));
  const inicio = { fecha: Date.now(), relojPerf: performance.now() };
  const todas = Promise.all(pedidos.map((f, i) => f(`p${i}`)));
  let ultimo: number | null = null;
  try {
    await hasta(async () => {
      ultimo = await esperandoA(p, pid);
      return ultimo >= pedidos.length;
    }, 2_000);
  } catch (err) {
    // La consulta corre ANTES de soltar (el `finally` sigue soltando): aún se ve quién espera a quién.
    throw new Error(await diagnosticoDeVencimiento(p, ultimo, inicio, err), { cause: err });
  } finally {
    soltar();
    await bloqueo;
  }
  return todas;
}

/** Una petición (POST por defecto; PATCH para E-30; PUT para E-42) con la sesión del encabezado `x-quien` (la que fija `carrera`). */
export function conQuien(
  handler: Manejador,
  ruta: string,
  params: Record<string, string>,
  datos: unknown,
  metodo: "POST" | "PATCH" | "PUT" = "POST",
) {
  return (quien: string) =>
    handler(
      new Request(`${ORIGEN_CARRERA}${ruta}`, {
        method: metodo,
        headers: {
          origin: ORIGEN_CARRERA,
          "content-type": "application/json",
          "x-quien": quien,
        },
        body: JSON.stringify(datos),
      }),
      { params: Promise.resolve(params) },
    );
}
