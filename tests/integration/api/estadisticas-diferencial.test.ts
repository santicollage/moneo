/**
 * F5-06b [c22] · DIFERENCIAL ALEATORIO DE ESTADÍSTICAS: lo que sale de Postgres (el servicio de E-46, `leerEstadisticas`) contra la
 * gemela pura del dominio (`estadisticas(estado, filtros, rango, catalogo)`), campo por campo y POR ID (sin depender del orden).
 *
 * Cada historia sale del generador único (`historiaArb`) y se escribe POR LOS SERVICIOS con el mismo runner que
 * `plan-diferencial.test.ts` (`_historia.ts` → `_servicios.ts`); el dominio recibe la misma operación y, si servicio y dominio no
 * coinciden en aceptar o rechazar, la historia falla antes de comparar. Después, 3 consultas por historia con filtros y rangos
 * aleatorios: la 1 sobre 24 meses (`2024-12`→`2026-11`) y la 2 y la 3 sobre 1 a 12 meses dentro de `2025-12`→`2026-11`.
 *
 * FILTROS: cada uno presente con probabilidad ≈ 1/3; presente, ≈ 80 % es un id que EXISTE en el estado final de la historia (cuentas,
 * categorías, subcategorías, `ana`, `beto`, `shared`, el grupo de las categorías) y ≈ 20 % uno inventado (`idReal` da un UUID nuevo y
 * estable). `trendCategoryId` va en al menos una de las 3 consultas. `subcategoryId` y `categoryId` salen de listas separadas: a veces
 * la subcategoría es de otra categoría (D7: vacío).
 *
 * CATÁLOGO (S3): nombre, `nameKey` y grupo de cada categoría y `displayName` de cada persona se LEEN de la base del espacio (como el
 * dueño, solo lectura); la gemela no inventa nombres. ORDEN (S2): `byCategory` se compara por id (el desempate por nombre usa la
 * colación de la base) y, aparte, se exige que el de Postgres venga con `expenses` no creciente.
 *
 * `PROP_DIF_RUNS` (25 por defecto; la nocturna, 250) y `PROP_DIF_SEED`; la semilla se imprime SIEMPRE (con `--reporter=verbose` en
 * las corridas guardadas). NO VACUIDAD: falla si menos de la mitad de las consultas tienen `byCategory` no vacío.
 */
import fc from "fast-check";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  estadisticas,
  GRUPOS,
  periodosDelRango,
  type CatalogoEstadisticas,
  type FiltrosEstadisticas,
  type RangoEstadisticas,
  type ResultadoEstadisticas,
} from "@/domain/estadisticas";
import type { EstadoEspacio } from "@/domain/espacio";
import { formatCents } from "@/contracts/shared/money";
import type { SalidaStats } from "@/contracts/stats";
import { fijarReloj } from "@/server/shared/reloj";
import { leerEstadisticas } from "@/server/stats/stats.service";
import { historiaArb, type OpAbstracta } from "../../generadores/operaciones";
import { escribirHistoria } from "./_historia";
import { AHORA_APP, deps, idReal, p, sembrar, type Contexto } from "./_servicios";

const URL_DUENO = process.env.TEST_OWNER_DATABASE_URL;
if (!URL_DUENO) throw new Error("Falta TEST_OWNER_DATABASE_URL (README, «Pruebas de la base»).");
let dueno: pg.Pool;

/** Los 24 meses de la consulta 1 y los 12 de las consultas 2 y 3 (el generador deja datos en `2026-06`→`2026-11`). */
const RANGO_LARGO: RangoEstadisticas = { from: "2024-12", to: "2026-11" };
const MESES_CORTOS = [
  "2025-12",
  "2026-01",
  "2026-02",
  "2026-03",
  "2026-04",
  "2026-05",
  "2026-06",
  "2026-07",
  "2026-08",
  "2026-09",
  "2026-10",
  "2026-11",
] as const;

beforeAll(async () => {
  expect(process.env.MONEO_INVARIANTE_TX).toBe("1");
  // El rango largo son 24 periodos, contados (no «dos años»): 1 de 2024 + 12 de 2025 + 11 de 2026.
  expect(periodosDelRango(RANGO_LARGO)).toHaveLength(24);
  fijarReloj(() => AHORA_APP);
  // Calienta el pool de la app y la conexión del dueño (R84: la primera conexión de un archivo a veces tarda más que el plazo).
  dueno = new pg.Pool({ connectionString: URL_DUENO, max: 1 });
  await p.$queryRaw`SELECT 1`;
  await dueno.query("SELECT 1");
  await sembrar();
}, 60_000);
beforeEach(() => {
  fijarReloj(() => AHORA_APP);
});
afterEach(() => {
  fijarReloj(undefined);
});
afterAll(async () => {
  await p.$disconnect();
  await dueno.end();
});

const bigint = (_: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

// ───────────────────────────── el azar de una consulta ─────────────────────────────

/** Un filtro: ¿está?, ¿existe?, y cuál de los candidatos. */
type AzarFiltro = { quiere: number; existe: number; pick: number };
type AzarConsulta = {
  desde: number;
  hasta: number;
  ancla: number;
  /** 0 → consulta «de inventados» (1 de cada 4): ahí casi todos los filtros presentes son ids inventados. */
  inventados: number;
  filtros: AzarFiltro[];
};

const azarFiltroArb: fc.Arbitrary<AzarFiltro> = fc.record({
  quiere: fc.nat(2), // 0 → presente (1/3)
  existe: fc.nat(4), // 0 → inventado (1/5)
  pick: fc.nat(1000),
});
const azarConsultaArb: fc.Arbitrary<AzarConsulta> = fc.record({
  desde: fc.nat(11),
  hasta: fc.nat(11),
  ancla: fc.nat(1000),
  inventados: fc.nat(3),
  filtros: fc.array(azarFiltroArb, { minLength: 6, maxLength: 6 }),
});
/** Las 3 consultas de una historia y cuál de ellas lleva SIEMPRE la tendencia (las otras, con probabilidad 1/3). */
const consultasArb: fc.Arbitrary<{ consultas: AzarConsulta[]; conTendencia: number }> = fc.record({
  consultas: fc.array(azarConsultaArb, { minLength: 3, maxLength: 3 }),
  conTendencia: fc.nat(2),
});

type Consulta = { filtros: FiltrosEstadisticas; rango: RangoEstadisticas; etiqueta: string };

/** El azar → la consulta, con los ids del DOMINIO. Los que existen salen del estado final; los inventados, de `zz<n>`. */
function armarConsulta(
  estado: EstadoEspacio,
  azar: AzarConsulta,
  indice: number,
  conTendencia: number,
): Consulta {
  const cuentas = estado.cuentas.map((c) => c.id);
  const categorias = estado.categorias.map((c) => c.id);
  const subcategorias = estado.categorias.flatMap((c) => c.subcategorias.map((s) => s.id));
  const titulares = ["shared", "ana", "beto"];
  // El ANCLA: un gasto o reembolso del estado final. Los ids que existen salen de él (cuenta, categoría, subcategoría y titular de
  // su cuenta), así la conjunción de varios filtros no queda vacía por azar (la vacuidad del primer intento: 20 % de las consultas
  // con datos). la subcategoría sale 1 de cada 8 veces de la lista completa (la de otra categoría): ahí caen los cruces de D7.
  const gastos = estado.movimientos.filter(
    (m) =>
      !m.voided &&
      (m.kind === "expense" || m.kind === "refund") &&
      estado.cuentas.some((c) => c.id === m.accountId && !c.deleted),
  );
  const conSub = gastos.filter((m) => m.subcategoryId !== null);
  const candidatos = conSub.length > 0 ? conSub : gastos;
  const ancla = candidatos.length === 0 ? undefined : candidatos[azar.ancla % candidatos.length]!;
  const titularDelAncla = (() => {
    const h = estado.cuentas.find((c) => c.id === ancla?.accountId)?.holder;
    return h === undefined ? undefined : h.kind === "shared" ? "shared" : h.profileId;
  })();
  // Inventado: en la consulta «de inventados» (1/4) lo son 4 de cada 5 de los filtros presentes; en las otras, ninguno. Cada filtro
  // presente es inventado el 20 % de las veces (1/4 × 4/5), pero juntos: así no se vacían 1 de cada 3 consultas por azar.
  const inventado = (f: AzarFiltro) => azar.inventados === 0 && f.existe !== 0;
  const elegir = (
    f: AzarFiltro,
    existentes: readonly string[],
    delAncla?: string | null,
    /** Elecciones (de 8) que salen de la lista completa y no del ancla. */
    cruce = 0,
  ): string =>
    inventado(f) || existentes.length === 0
      ? `zz${f.pick}`
      : delAncla && f.pick % 8 >= cruce
        ? delAncla
        : existentes[f.pick % existentes.length]!;
  const [fCuenta, fGrupo, fCategoria, fSubcategoria, fTitular, fTendencia] = azar.filtros as [
    AzarFiltro,
    AzarFiltro,
    AzarFiltro,
    AzarFiltro,
    AzarFiltro,
    AzarFiltro,
  ];
  const presente = (f: AzarFiltro) => f.quiere === 0;
  const filtros: Record<string, string> = {};
  if (presente(fCuenta)) filtros.accountId = elegir(fCuenta, cuentas, ancla?.accountId);
  // Todas las categorías de la historia son del grupo `needs` (el runner las siembra así): «existe» es ese grupo.
  if (presente(fGrupo)) {
    const otros = GRUPOS.filter((g) => g !== "needs");
    filtros.group = inventado(fGrupo) ? otros[fGrupo.pick % otros.length]! : "needs";
  }
  if (presente(fCategoria)) filtros.categoryId = elegir(fCategoria, categorias, ancla?.categoryId);
  if (presente(fSubcategoria))
    filtros.subcategoryId = elegir(fSubcategoria, subcategorias, ancla?.subcategoryId, 1);
  if (presente(fTitular)) filtros.holder = elegir(fTitular, titulares, titularDelAncla);
  if (presente(fTendencia) || indice === conTendencia) {
    filtros.trendCategoryId = elegir(fTendencia, categorias);
  }
  // Consultas 2 y 3: un rango aleatorio dentro de la ventana. Si hay ancla, se ensancha lo justo para incluir el mes del ancla
  // (el generador deja los gastos en los últimos meses: sin esto, la mayoría de los rangos cortos caería en meses vacíos).
  const a = Math.min(azar.desde, azar.hasta);
  const b = Math.max(azar.desde, azar.hasta);
  const mesAncla =
    ancla === undefined ? -1 : MESES_CORTOS.indexOf(ancla.occurredOn.slice(0, 7) as never);
  const ensanchar = mesAncla >= 0;
  const rango =
    indice === 0
      ? RANGO_LARGO
      : {
          from: MESES_CORTOS[ensanchar ? Math.min(a, mesAncla) : a]!,
          to: MESES_CORTOS[ensanchar ? Math.max(b, mesAncla) : b]!,
        };
  return { filtros: filtros as FiltrosEstadisticas, rango, etiqueta: `consulta ${indice + 1}` };
}

// ───────────────────────────── el catálogo (S3) y la comparación ─────────────────────────────

/** Nombre, `nameKey` y grupo de cada categoría y `displayName` de cada persona: de la base, como el dueño, solo lectura. */
async function leerCatalogo(ctx: Contexto): Promise<CatalogoEstadisticas> {
  const inverso = new Map([...ctx.real].map(([dominio, real]) => [real, dominio]));
  const categorias = await dueno.query<{ id: string; name: string; nk: string; grp: string }>(
    `SELECT id::text AS id, name, name_key AS nk, "group"::text AS grp FROM category WHERE space_id = $1::uuid`,
    [ctx.spaceId],
  );
  const personas = await dueno.query<{ id: string; nombre: string }>(
    `SELECT id::text AS id, display_name AS nombre FROM profile WHERE id = ANY($1::uuid[])`,
    [[ctx.real.get("ana"), ctx.real.get("beto")]],
  );
  const dominioDe = (real: string): string => {
    const d = inverso.get(real);
    if (d === undefined) throw new Error(`el id real ${real} no tiene id del dominio`);
    return d;
  };
  return {
    categorias: categorias.rows.map((c) => ({
      id: dominioDe(c.id),
      name: c.name,
      nameKey: c.nk,
      group: c.grp as FiltrosEstadisticas["group"] & string,
    })),
    nombres: Object.fromEntries(personas.rows.map((f) => [dominioDe(f.id), f.nombre])),
  };
}

/** Lo que se compara, en texto y con los ids del dominio; las listas con id van como mapas (sin orden). */
type Forma = {
  range: RangoEstadisticas;
  totals: { income: string | null; expenses: string; discrepancy: string | null };
  byCategory: Record<string, { name: string; group: string; archived: boolean; expenses: string }>;
  byGroup: [string, string][];
  byHolder: Record<string, { displayName: string | null; expenses: string }>;
  trend: { categoryId: string; series: [string, string][] } | null;
};

const ordenado = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

function formaSql(s: SalidaStats, inverso: ReadonlyMap<string, string>): Forma {
  const id = (real: string) => inverso.get(real) ?? `?${real}`;
  return {
    range: s.range,
    totals: s.totals,
    byCategory: ordenado(
      Object.fromEntries(
        s.byCategory.map((c) => [
          id(c.categoryId),
          { name: c.name, group: c.group, archived: c.archived, expenses: c.expenses },
        ]),
      ),
    ),
    byGroup: s.byGroup.map((g) => [g.group, g.expenses]),
    byHolder: ordenado(
      Object.fromEntries(
        s.byHolder.map((h) => [
          h.holder.kind === "shared" ? "shared" : id(h.holder.profileId),
          {
            displayName: h.holder.kind === "shared" ? null : h.holder.displayName,
            expenses: h.expenses,
          },
        ]),
      ),
    ),
    trend: s.trend && {
      categoryId: id(s.trend.categoryId),
      series: s.trend.series.map((x) => [x.period, x.expenses]),
    },
  };
}

function formaDominio(d: ResultadoEstadisticas): Forma {
  const dinero = (c: bigint | null) => (c === null ? null : formatCents(c));
  return {
    range: d.range,
    totals: {
      income: dinero(d.totals.incomeCents),
      expenses: formatCents(d.totals.expensesCents),
      discrepancy: dinero(d.totals.discrepancyCents),
    },
    byCategory: ordenado(
      Object.fromEntries(
        d.byCategory.map((c) => [
          c.categoryId,
          {
            name: c.name,
            group: c.group,
            archived: c.archived,
            expenses: formatCents(c.expensesCents),
          },
        ]),
      ),
    ),
    byGroup: d.byGroup.map((g) => [g.group, formatCents(g.expensesCents)]),
    byHolder: ordenado(
      Object.fromEntries(
        d.byHolder.map((h) => [
          h.holder.kind === "shared" ? "shared" : h.holder.profileId,
          {
            displayName: h.holder.kind === "shared" ? null : h.holder.displayName,
            expenses: formatCents(h.expensesCents),
          },
        ]),
      ),
    ),
    trend: d.trend && {
      categoryId: d.trend.categoryId,
      series: d.trend.series.map((x) => [x.period, formatCents(x.expensesCents)]),
    },
  };
}

/** Centavos de un `Dinero` con signo (`-12.34`). Solo para S2. */
const aCentavos = (s: string): bigint => BigInt(s.replace(".", ""));

/** Los filtros del dominio → los de la API: cada id del dominio pasa por `idReal` (los inventados, a un UUID nuevo y estable). */
function filtrosReales(ctx: Contexto, f: FiltrosEstadisticas): FiltrosEstadisticas {
  const real = (id: string | undefined) => (id === undefined ? undefined : idReal(ctx, id));
  return {
    ...(f.accountId !== undefined ? { accountId: real(f.accountId)! } : {}),
    ...(f.group !== undefined ? { group: f.group } : {}),
    ...(f.categoryId !== undefined ? { categoryId: real(f.categoryId)! } : {}),
    ...(f.subcategoryId !== undefined ? { subcategoryId: real(f.subcategoryId)! } : {}),
    ...(f.holder !== undefined
      ? { holder: f.holder === "shared" ? "shared" : real(f.holder)! }
      : {}),
    ...(f.trendCategoryId !== undefined ? { trendCategoryId: real(f.trendCategoryId)! } : {}),
  };
}

type Conteo = { byCategoryNoVacio: boolean; filtroDistintoDeTendencia: boolean };

/** E-46 contra la gemela en UNA consulta. Lanza con las dos salidas completas y la consulta si algo no cuadra. */
async function compararConsulta(
  ctx: Contexto,
  estado: EstadoEspacio,
  catalogo: CatalogoEstadisticas,
  q: Consulta,
): Promise<Conteo> {
  const sql = await leerEstadisticas(
    ctx.actores[0],
    { from: q.rango.from, to: q.rango.to, ...filtrosReales(ctx, q.filtros) },
    deps,
  );
  const dom = estadisticas(estado, q.filtros, q.rango, catalogo);
  // Real → dominio, también para los ids inventados (se crean al traducir los filtros; la tendencia devuelve el id pedido).
  const inverso = new Map(
    [...ctx.real, ...ctx.fantasmas].map(([dominio, real]) => [real, dominio]),
  );
  const delSql = formaSql(sql, inverso);
  const delDominio = formaDominio(dom);
  const falla = (motivo: string): never => {
    throw new Error(
      `ESTADÍSTICAS distintas (${motivo}) en la ${q.etiqueta}: ${JSON.stringify(
        { consulta: { rango: q.rango, filtros: q.filtros }, sql: delSql, dominio: delDominio },
        bigint,
      )}`,
    );
  };
  // Campo por campo (el mensaje dice cuál), por id.
  for (const campo of ["range", "totals", "byCategory", "byGroup", "byHolder", "trend"] as const) {
    if (JSON.stringify(delSql[campo]) !== JSON.stringify(delDominio[campo])) falla(campo);
  }
  // S2: de D2, la parte del orden que no depende de la colación.
  const gastos = sql.byCategory.map((c) => aCentavos(c.expenses));
  for (let i = 1; i < gastos.length; i++) {
    if (gastos[i]! > gastos[i - 1]!)
      falla("byCategory de Postgres no viene con expenses no creciente");
  }
  // D6: un periodo por cada mes del rango, con 0 donde no hay datos (24 para el rango largo).
  if (sql.trend && sql.trend.series.length !== periodosDelRango(q.rango).length) {
    falla("trend: no hay un periodo por mes del rango");
  }
  return {
    byCategoryNoVacio: sql.byCategory.length > 0,
    filtroDistintoDeTendencia: Object.keys(q.filtros).some((k) => k !== "trendCategoryId"),
  };
}

type Resumen = { consultas: number; conDatos: number; conFiltro: number; conFiltroYDatos: number };

/** Una historia completa en un espacio nuevo: escribir por los servicios y comparar las 3 consultas. */
async function historia(
  secuencia: readonly OpAbstracta[],
  azar: { consultas: AzarConsulta[]; conTendencia: number },
): Promise<Resumen> {
  const { ctx, estado } = await escribirHistoria(secuencia);
  const catalogo = await leerCatalogo(ctx);
  const r: Resumen = { consultas: 0, conDatos: 0, conFiltro: 0, conFiltroYDatos: 0 };
  for (const [i, a] of azar.consultas.entries()) {
    const q = armarConsulta(estado, a, i, azar.conTendencia);
    const c = await compararConsulta(ctx, estado, catalogo, q);
    r.consultas += 1;
    if (c.byCategoryNoVacio) r.conDatos += 1;
    if (c.filtroDistintoDeTendencia) {
      r.conFiltro += 1;
      if (c.byCategoryNoVacio) r.conFiltroYDatos += 1;
    }
  }
  return r;
}

describe("F5-06b [c22] diferencial aleatorio de Estadísticas: E-46 (SQL) = estadisticas (dominio), por id, con filtros y rangos aleatorios", () => {
  it("[c22] PROP_DIF_RUNS historias × 3 consultas (24 meses y dos rangos cortos): Postgres y la gemela dan lo mismo campo por campo; y la mitad o más de las consultas tiene byCategory no vacío", async () => {
    const corridas = Number(process.env.PROP_DIF_RUNS ?? 25);
    const semilla = process.env.PROP_DIF_SEED
      ? Number(process.env.PROP_DIF_SEED)
      : Math.floor(Math.random() * 2 ** 31);
    // Esta línea queda guardada en las salidas de `corridas/`.
    // Con el reporter por defecto de Vitest un test que pasa no muestra su consola: las corridas guardadas y la nocturna usan `--reporter=verbose`.
    console.log(`[c22] PROP_DIF_SEED=${semilla} PROP_DIF_RUNS=${corridas}`);
    const suma: Resumen = { consultas: 0, conDatos: 0, conFiltro: 0, conFiltroYDatos: 0 };
    let total = 0;
    let primerFallo: number | null = null;
    let ultimoError = "";
    const inicio = performance.now();
    const propiedad = fc.asyncProperty(historiaArb(12), consultasArb, async (secuencia, azar) => {
      // Reducción acotada: 20 s después del PRIMER fallo, las candidatas se dan por buenas y fast-check termina.
      if (primerFallo !== null && performance.now() - primerFallo > 20_000) return;
      try {
        const r = await historia(secuencia, azar);
        total += 1;
        suma.consultas += r.consultas;
        suma.conDatos += r.conDatos;
        suma.conFiltro += r.conFiltro;
        suma.conFiltroYDatos += r.conFiltroYDatos;
      } catch (e) {
        primerFallo ??= performance.now();
        ultimoError = e instanceof Error ? e.message : String(e);
        throw e;
      }
    });
    const r = await fc.check(propiedad, { numRuns: corridas, seed: semilla });
    const pct = (a: number, b: number) => (b === 0 ? "n/a" : `${((100 * a) / b).toFixed(1)} %`);
    console.log(
      `[c22] tiempo=${Math.round(performance.now() - inicio)} ms · historias=${total} · consultas=${suma.consultas} · con byCategory no vacío=${suma.conDatos} (${pct(suma.conDatos, suma.consultas)}) · con algún filtro distinto de la tendencia=${suma.conFiltro} y con datos=${suma.conFiltroYDatos} (${pct(suma.conFiltroYDatos, suma.conFiltro)})`,
    );
    if (r.failed) {
      const mensaje = [
        `[c22] FALLÓ · PROP_DIF_SEED=${r.seed} · path=${r.counterexamplePath}`,
        `motivo: ${ultimoError}`,
        `historia y consultas (reducidas): ${JSON.stringify(r.counterexample, bigint)}`,
      ].join("\n");
      console.error(mensaje);
      throw new Error(mensaje);
    }
    expect(r.numRuns).toBe(corridas);
    expect(suma.consultas).toBe(corridas * 3);
    // No vacuidad: la mitad o más de las consultas devolvió categorías con gasto.
    expect(
      suma.conDatos * 2,
      `[c22] vacuidad: solo ${suma.conDatos} de ${suma.consultas} consultas tienen byCategory no vacío (PROP_DIF_SEED=${semilla})`,
    ).toBeGreaterThanOrEqual(suma.consultas);
  }, 600_000);
});
