/**
 * F5-05d [c62] · p95 de E-41 (`leerPlan`) sobre el espacio 1 del DR, con la conexión de `moneo_app` y el reloj de E3 (2026-11-20).
 * Periodos `2026-11` (el actual) y `2021-12` (el más viejo). Por periodo y por serie: 10 lecturas de calentamiento DESCARTADAS y
 * 100 medidas con `performance.now()` alrededor de la llamada. Tres series completas; la decisión usa el PEOR p95 de las tres.
 * Una serie con un error se descarta entera, se anota aparte y se repite: nunca se mezcla.
 *
 * Aparte, FUERA de las series cronometradas: N = número de sentencias SQL de una lectura de cada periodo (con un `Proxy` sobre `tx`,
 * como en c17, cruzado con lo que sale al cable), y el `EXPLAIN (ANALYZE, BUFFERS)` como `moneo_app` de cada sentencia de E-41 en
 * 2026-11, tres veces cada una; la tercera va completa en `explain-e41.txt`.
 *
 *   node scripts-local/pruebas.mjs test:medicion tests/medicion/e41.medicion.ts --reporter=verbose
 *
 * Corre DESPUÉS de `dr.medicion.ts` y ANTES de `r68.medicion.ts` (R68 escribe 100 gastos en el espacio 1).
 */
import { performance } from "node:perf_hooks";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/shared/auth/politica";
import {
  capturarEnElCable,
  esEstructural,
  proxearTx,
  type LlamadaProxy,
  type Sentencia,
} from "./_captura";
import {
  SEMILLA_ESPACIO_1,
  ahoraTexto,
  buscarDR,
  conectar,
  guardarSalida,
  memoriaLibreMB,
  nombreDelDR,
  prepararEntorno,
} from "./_entorno";
import { maximo, percentil } from "./estadistica";

type Servicios = typeof import("../integration/api/_servicios");
type PlanServicio = typeof import("@/server/plan/plan.service");

const PERIODOS = ["2026-11", "2021-12"] as const;
const CALENTAMIENTO = 10;
const MEDIDAS = 100;
const SERIES = 3;
const REINTENTOS_POR_SERIE = 3;

let S: Servicios;
let planes: PlanServicio;
let dueno: pg.Client;
let app: pg.Client | undefined;
let urlAppLocal = "";
let actor: Actor;

type ResultadoPeriodo = {
  periodo: string;
  p50: number;
  p95: number;
  max: number;
  lecturas: number;
  memoriaLibreAntesMB: number;
  memoriaLibreDespuesMB: number;
};
type Serie = { numero: number; intento: number; inicio: string; periodos: ResultadoPeriodo[] };
type Descartada = { serie: number; intento: number; momento: string; error: string };

const series: Serie[] = [];
const descartadas: Descartada[] = [];
const resultados: Record<string, unknown> = { inicio: ahoraTexto() };

async function medirPeriodo(periodo: string): Promise<ResultadoPeriodo> {
  const antes = memoriaLibreMB();
  for (let i = 0; i < CALENTAMIENTO; i++) await planes.leerPlan(actor, periodo, S.deps);
  const t: number[] = [];
  for (let i = 0; i < MEDIDAS; i++) {
    const a = performance.now();
    await planes.leerPlan(actor, periodo, S.deps);
    t.push(performance.now() - a);
  }
  return {
    periodo,
    p50: percentil(t, 50),
    p95: percentil(t, 95),
    max: maximo(t),
    lecturas: t.length,
    memoriaLibreAntesMB: antes,
    memoriaLibreDespuesMB: memoriaLibreMB(),
  };
}

beforeAll(async () => {
  // La guardia (D10) ANTES de crear cualquier cliente.
  const { app: urlApp, dueno: urlDueno } = prepararEntorno({ dueno: true });
  dueno = await conectar(urlDueno!);
  S = await import("../integration/api/_servicios");
  planes = await import("@/server/plan/plan.service");
  urlAppLocal = urlApp;
  const { fijarReloj } = await import("@/server/shared/reloj");
  fijarReloj(() => S.AHORA_APP);
  const dr = await buscarDR(dueno, SEMILLA_ESPACIO_1);
  if (!dr)
    throw new Error(`No existe «${nombreDelDR(SEMILLA_ESPACIO_1)}»: corre antes dr.medicion.ts.`);
  actor = { profileId: dr.anaId, spaceId: dr.spaceId, rol: "owner" };
  await dueno.end(); // el dueño solo hacía falta para buscar el espacio
  await S.p.$queryRaw`SELECT 1`; // calienta el pool
  resultados.espacio = dr.spaceId;
  resultados.memoriaLibreInicioMB = memoriaLibreMB();
}, 120_000);

afterAll(async () => {
  guardarSalida("e41-resultados.json", resultados);
  await app?.end();
  await S?.p.$disconnect();
});

describe("F5-05d [c62] E-41: p95 y EXPLAIN", () => {
  it("c62 N = sentencias SQL de una lectura de cada periodo (Proxy sobre tx + lo que sale al cable)", async () => {
    const n: Record<string, unknown> = {};
    for (const periodo of PERIODOS) {
      const registro: LlamadaProxy[] = [];
      const depsConProxy = {
        ...S.deps,
        withSpaceRead: <T>(
          spaceId: string,
          fn: (
            tx: Parameters<Parameters<typeof S.deps.withSpaceRead>[1]>[0],
            id: string,
          ) => Promise<T>,
        ) =>
          S.deps.withSpaceRead(spaceId, (tx, id) => fn(proxearTx(tx, registro) as typeof tx, id)),
      };
      const { sentencias } = await capturarEnElCable(() =>
        planes.leerPlan(actor, periodo, depsConProxy),
      );
      const datos = sentencias.filter((s) => !esEstructural(s.texto));
      n[periodo] = {
        sentenciasDelServicioPorProxy: registro.length,
        detalleProxy: registro.map((r) => r.detalle),
        sentenciasEnElCable: sentencias.length,
        sentenciasEnElCableSinEstructura: datos.length,
      };
      expect(
        registro.length,
        `el Proxy tiene que ver al menos una llamada en ${periodo}`,
      ).toBeGreaterThan(0);
    }
    resultados.sentencias = n;
    guardarSalida("e41-resultados.json", resultados);
    console.info(`[E-41] N de sentencias: ${JSON.stringify(n)}`);
  });

  it("c62 EXPLAIN (ANALYZE, BUFFERS) como moneo_app de cada sentencia de E-41 en 2026-11, tres veces cada una (la tercera, completa)", async () => {
    app = await conectar(urlAppLocal); // la guardia vuelve a correr en conectar()
    const { sentencias } = await capturarEnElCable(() => planes.leerPlan(actor, "2026-11", S.deps));
    const datos: Sentencia[] = sentencias.filter(
      (s) => !esEstructural(s.texto) && /^\s*(SELECT|WITH)\b/i.test(s.texto),
    );
    expect(datos.length).toBeGreaterThan(0);
    const partes: string[] = [
      `# EXPLAIN (ANALYZE, BUFFERS) de E-41 (leerPlan) en 2026-11, espacio 1 del DR, como moneo_app`,
      `# ${ahoraTexto()} · ${datos.length} sentencias · la tercera ejecución de cada una`,
      "# El reloj del Postgres local va ≈ 10 % adelantado (R83): el EXPLAIN sobrestima.",
      "",
    ];
    const resumen: unknown[] = [];
    for (const [i, s] of datos.entries()) {
      const valores = s.valores.map((v) => (typeof v === "bigint" ? v.toString() : v));
      const tiempos: number[] = [];
      let tercera = "";
      for (let k = 1; k <= 3; k++) {
        await app!.query("BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ");
        try {
          const r = await app!.query<{ "QUERY PLAN": string }>(
            `EXPLAIN (ANALYZE, BUFFERS) ${s.texto}`,
            valores as never[],
          );
          const texto = r.rows.map((f) => f["QUERY PLAN"]).join("\n");
          const ms = /Execution Time:\s*([\d.]+)\s*ms/.exec(texto);
          tiempos.push(ms ? Number(ms[1]) : Number.NaN);
          if (k === 3) tercera = texto;
        } finally {
          await app!.query("ROLLBACK");
        }
      }
      resumen.push({ sentencia: i + 1, executionTimeMs: tiempos });
      partes.push(
        `## Sentencia ${i + 1} de ${datos.length}`,
        `Execution Time de las tres ejecuciones (ms): ${tiempos.join(" · ")}`,
        "Texto:",
        s.texto.trim(),
        `Parámetros: ${JSON.stringify(valores)}`,
        "Plan (tercera ejecución):",
        tercera,
        "",
      );
    }
    const ruta = guardarSalida("explain-e41.txt", partes.join("\n"));
    resultados.explain = { archivo: ruta, sentencias: resumen };
    console.info(`[E-41] EXPLAIN guardado en ${ruta}: ${JSON.stringify(resumen)}`);
  });

  it(`c62 ${SERIES} series completas de ${CALENTAMIENTO} + ${MEDIDAS} lecturas por periodo (una serie con error se descarta entera y se repite)`, async () => {
    for (let numero = 1; numero <= SERIES; numero++) {
      let hecha = false;
      for (let intento = 1; intento <= REINTENTOS_POR_SERIE && !hecha; intento++) {
        const inicio = ahoraTexto();
        try {
          const periodos: ResultadoPeriodo[] = [];
          for (const periodo of PERIODOS) periodos.push(await medirPeriodo(periodo));
          series.push({ numero, intento, inicio, periodos });
          hecha = true;
          console.info(`[E-41] serie ${numero} (intento ${intento}): ${JSON.stringify(periodos)}`);
        } catch (e) {
          descartadas.push({ serie: numero, intento, momento: ahoraTexto(), error: String(e) });
          console.warn(`[E-41] serie ${numero} intento ${intento} DESCARTADA: ${String(e)}`);
        }
      }
      resultados.series = series;
      resultados.seriesDescartadas = descartadas;
      expect(hecha, `la serie ${numero} falló ${REINTENTOS_POR_SERIE} veces`).toBe(true);
    }
    const peor: Record<string, number> = {};
    for (const periodo of PERIODOS) {
      peor[periodo] = Math.max(
        ...series.flatMap((s) => s.periodos.filter((p) => p.periodo === periodo).map((p) => p.p95)),
      );
    }
    resultados.series = series;
    resultados.seriesDescartadas = descartadas;
    resultados.peorP95Ms = peor;
    resultados.fin = ahoraTexto();
    resultados.memoriaLibreFinMB = memoriaLibreMB();
    console.info(
      `[E-41] peor p95 de las ${SERIES} series: ${JSON.stringify(peor)} · descartadas: ${descartadas.length}`,
    );
  });
});
