/**
 * F5-06b [c23] · p95 de E-46 (`leerEstadisticas`, RNF-REN-02) sobre el espacio 1 del DR, con la conexión de `moneo_app` y el reloj de E3
 * (2026-11-20). SOLO LECTURA: este archivo no escribe nada en el DR.
 *
 * Rango `2024-12`→`2026-11` (24 periodos, contados: 1 de 2024 + 12 de 2025 + 11 de 2026). Dos variantes: SIN filtros y CON
 * `trendCategoryId` = la categoría con más gasto en ese rango (la elige una consulta previa, fuera del cronómetro). Por variante y
 * serie: 10 lecturas de calentamiento DESCARTADAS y 100 medidas con `performance.now()` alrededor de la llamada al servicio. Tres
 * series completas; la decisión usa el PEOR p95 de las tres. Una serie con un error se descarta entera, se anota aparte y se repite
 * (máx. 3 intentos): nunca se mezcla.
 *
 * Aparte, FUERA de las series cronometradas: N = número de sentencias SQL de una lectura de cada variante (con un `Proxy` sobre `tx`,
 * cruzado con lo que sale al cable) y el `EXPLAIN (ANALYZE, BUFFERS)` como `moneo_app` de cada sentencia de E-46 (variante con
 * tendencia), tres veces cada una; la tercera va completa en `explain-e46.txt`.
 *
 * Regla de D10: p95 < 250 ms → nada; 250–500 ms → repetir las 3 series una vez y parar y preguntar con las dos mediciones; > 500 ms →
 * parar y preguntar (va a un ADR). Ningún índice ni migración sin aprobación del chat, aunque el `EXPLAIN` lo sugiera.
 *
 *   node scripts-local/pruebas.mjs test:medicion tests/medicion/estadisticas.medicion.ts --reporter=verbose
 */
import { performance } from "node:perf_hooks";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { periodosDelRango } from "@/domain/estadisticas";
import type { Actor } from "@/server/shared/auth/politica";
import {
  capturarEnElCable,
  esEstructural,
  proxearTx,
  type LlamadaProxy,
  type Sentencia,
} from "./_captura";
import {
  DIR_SALIDA_F506B,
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
type StatsServicio = typeof import("@/server/stats/stats.service");

const RANGO = { from: "2024-12", to: "2026-11" } as const;
const CALENTAMIENTO = 10;
const MEDIDAS = 100;
const SERIES = 3;
const REINTENTOS_POR_SERIE = 3;
/** Los movimientos del espacio 1 del DR: los 18.000 de la carga más los 100 gastos de R68. */
const MOVIMIENTOS_ESPERADOS = 18_100;
const salida = (nombre: string, contenido: unknown) =>
  guardarSalida(nombre, contenido, DIR_SALIDA_F506B);

let S: Servicios;
let stats: StatsServicio;
let dueno: pg.Client;
let app: pg.Client | undefined;
let actor: Actor;
/** La categoría con más gasto en el rango (id y nombre), elegida antes de cronometrar. */
let tendencia: { categoryId: string; name: string };

type Variante = "sin filtros" | "con tendencia";
const VARIANTES: readonly Variante[] = ["sin filtros", "con tendencia"];
const consultaDe = (v: Variante) =>
  v === "sin filtros" ? { ...RANGO } : { ...RANGO, trendCategoryId: tendencia.categoryId };

type ResultadoVariante = {
  variante: Variante;
  p50: number;
  p95: number;
  max: number;
  lecturas: number;
  memoriaLibreAntesMB: number;
  memoriaLibreDespuesMB: number;
};
type Serie = { numero: number; intento: number; inicio: string; variantes: ResultadoVariante[] };
type Descartada = { serie: number; intento: number; momento: string; error: string };

const series: Serie[] = [];
const descartadas: Descartada[] = [];
const resultados: Record<string, unknown> = { inicio: ahoraTexto() };

async function medirVariante(variante: Variante): Promise<ResultadoVariante> {
  const consulta = consultaDe(variante);
  const antes = memoriaLibreMB();
  for (let i = 0; i < CALENTAMIENTO; i++) await stats.leerEstadisticas(actor, consulta, S.deps);
  const t: number[] = [];
  for (let i = 0; i < MEDIDAS; i++) {
    const a = performance.now();
    await stats.leerEstadisticas(actor, consulta, S.deps);
    t.push(performance.now() - a);
  }
  return {
    variante,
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
  // R84-D4: la conexión `pg` de `moneo_app` (para el EXPLAIN) se abre ANTES de importar `_servicios` (que crea el pool de Prisma): hecho al
  // revés, `conectar` daba ECONNRESET.
  app = await conectar(urlApp);
  S = await import("../integration/api/_servicios");
  stats = await import("@/server/stats/stats.service");
  const { fijarReloj } = await import("@/server/shared/reloj");
  fijarReloj(() => S.AHORA_APP);
  const dr = await buscarDR(dueno, SEMILLA_ESPACIO_1);
  if (!dr)
    throw new Error(`No existe «${nombreDelDR(SEMILLA_ESPACIO_1)}»: corre antes dr.medicion.ts.`);
  actor = { profileId: dr.anaId, spaceId: dr.spaceId, rol: "owner" };
  // Solo lectura: cuántos movimientos tiene el espacio 1 (se anota en el reporte).
  const n = await dueno.query<{ n: string }>(
    "SELECT count(*)::text AS n FROM movement WHERE space_id = $1::uuid",
    [dr.spaceId],
  );
  resultados.movimientosEspacio1 = Number(n.rows[0]!.n);
  resultados.movimientosEsperados = MOVIMIENTOS_ESPERADOS;
  await dueno.end(); // el dueño solo hacía falta para buscar el espacio y contar
  await S.p.$queryRaw`SELECT 1`; // calienta el pool
  // La categoría con más gasto en el rango: la primera de byCategory (orden: gasto descendente). Fuera del cronómetro.
  const previa = await stats.leerEstadisticas(actor, { ...RANGO }, S.deps);
  const primera = previa.byCategory[0];
  if (!primera) throw new Error("El rango no tiene gastos en el espacio 1 del DR.");
  tendencia = { categoryId: primera.categoryId, name: primera.name };
  resultados.espacio = dr.spaceId;
  resultados.rango = { ...RANGO, periodos: periodosDelRango(RANGO).length };
  resultados.categoriaDeLaTendencia = { ...tendencia, expenses: primera.expenses };
  resultados.memoriaLibreInicioMB = memoriaLibreMB();
}, 120_000);

afterAll(async () => {
  salida("e46-resultados.json", resultados);
  await app?.end();
  await S?.p.$disconnect();
});

describe("F5-06b [c23] E-46: p95 y EXPLAIN", () => {
  it("c23 el rango son 24 periodos contados y el espacio 1 tiene los 18.100 movimientos", () => {
    expect(periodosDelRango(RANGO)).toHaveLength(24);
    expect(resultados.movimientosEspacio1, "movimientos del espacio 1 (R68 incluido)").toBe(
      MOVIMIENTOS_ESPERADOS,
    );
  });

  it("c23 N = sentencias SQL de una lectura de cada variante (Proxy sobre tx + lo que sale al cable)", async () => {
    const n: Record<string, unknown> = {};
    for (const variante of VARIANTES) {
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
        stats.leerEstadisticas(actor, consultaDe(variante), depsConProxy),
      );
      const datos = sentencias.filter((s) => !esEstructural(s.texto));
      n[variante] = {
        sentenciasDelServicioPorProxy: registro.length,
        detalleProxy: registro.map((r) => r.detalle),
        sentenciasEnElCable: sentencias.length,
        sentenciasEnElCableSinEstructura: datos.length,
      };
      expect(
        registro.length,
        `el Proxy tiene que ver al menos una llamada en «${variante}»`,
      ).toBeGreaterThan(0);
    }
    resultados.sentencias = n;
    salida("e46-resultados.json", resultados);
    console.info(`[E-46] N de sentencias: ${JSON.stringify(n)}`);
  });

  it("c23 EXPLAIN (ANALYZE, BUFFERS) como moneo_app de cada sentencia de E-46 con tendencia, tres veces cada una (la tercera, completa)", async () => {
    const { sentencias } = await capturarEnElCable(() =>
      stats.leerEstadisticas(actor, consultaDe("con tendencia"), S.deps),
    );
    const datos: Sentencia[] = sentencias.filter(
      (s) => !esEstructural(s.texto) && /^\s*(SELECT|WITH)\b/i.test(s.texto),
    );
    expect(datos.length).toBeGreaterThan(0);
    const partes: string[] = [
      `# EXPLAIN (ANALYZE, BUFFERS) de E-46 (leerEstadisticas, con tendencia) en ${RANGO.from}→${RANGO.to}, espacio 1 del DR, como moneo_app`,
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
    const ruta = salida("explain-e46.txt", partes.join("\n"));
    resultados.explain = { archivo: ruta, sentencias: resumen };
    console.info(`[E-46] EXPLAIN guardado en ${ruta}: ${JSON.stringify(resumen)}`);
  });

  it(`c23 ${SERIES} series completas de ${CALENTAMIENTO} + ${MEDIDAS} lecturas por variante (una serie con error se descarta entera y se repite)`, async () => {
    for (let numero = 1; numero <= SERIES; numero++) {
      let hecha = false;
      for (let intento = 1; intento <= REINTENTOS_POR_SERIE && !hecha; intento++) {
        const inicio = ahoraTexto();
        try {
          const variantes: ResultadoVariante[] = [];
          for (const variante of VARIANTES) variantes.push(await medirVariante(variante));
          series.push({ numero, intento, inicio, variantes });
          hecha = true;
          console.info(`[E-46] serie ${numero} (intento ${intento}): ${JSON.stringify(variantes)}`);
        } catch (e) {
          descartadas.push({ serie: numero, intento, momento: ahoraTexto(), error: String(e) });
          console.warn(`[E-46] serie ${numero} intento ${intento} DESCARTADA: ${String(e)}`);
        }
      }
      resultados.series = series;
      resultados.seriesDescartadas = descartadas;
      expect(hecha, `la serie ${numero} falló ${REINTENTOS_POR_SERIE} veces`).toBe(true);
    }
    const peor: Record<string, number> = {};
    for (const variante of VARIANTES) {
      peor[variante] = Math.max(
        ...series.flatMap((s) =>
          s.variantes.filter((v) => v.variante === variante).map((v) => v.p95),
        ),
      );
    }
    resultados.series = series;
    resultados.seriesDescartadas = descartadas;
    resultados.peorP95Ms = peor;
    // D10: la decisión según el peor p95 de las dos variantes.
    const peorGlobal = Math.max(...Object.values(peor));
    resultados.decisionD10 =
      peorGlobal < 250
        ? "p95 < 250 ms: nada"
        : peorGlobal <= 500
          ? "250–500 ms: repetir las 3 series una vez y parar y preguntar con las dos mediciones"
          : "> 500 ms: parar y preguntar (va a un ADR)";
    resultados.fin = ahoraTexto();
    resultados.memoriaLibreFinMB = memoriaLibreMB();
    console.info(
      `[E-46] peor p95 de las ${SERIES} series: ${JSON.stringify(peor)} · descartadas: ${descartadas.length} · ${String(resultados.decisionD10)}`,
    );
  });
});
