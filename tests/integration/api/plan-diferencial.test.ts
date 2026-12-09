/**
 * F5-05c [c58] · DIFERENCIAL ALEATORIO DEL PLAN: el plan que sale de Postgres (el servicio de E-41, `leerPlan`) contra el plan de
 * la gemela pura del dominio (`planDelPeriodo`), para CADA periodo, del primero con datos al actual, por id (sin depender del orden).
 *
 * Cada historia sale del generador único (`historiaArb` de `tests/generadores/operaciones.ts`: cuatro operaciones fijas que dejan
 * datos en dos meses y después 12 operaciones aleatorias con repetir mes incluido) y se escribe POR LOS SERVICIOS, igual que en
 * `propiedad-servicios.test.ts` (el runner es el mismo: `_servicios.ts`). El dominio recibe la misma operación y decide con la
 * suya; si servicio y dominio no coinciden en aceptar o rechazar, la historia falla antes de comparar.
 *
 * Reemplaza a los 3 historiales fijos de `plan.test.ts` como red principal; esos quedan como ejemplos. `PROP_DIF_RUNS` (25 por
 * defecto; la nocturna, 250) y `PROP_DIF_SEED` (la fija); la semilla se imprime SIEMPRE.
 *
 * NO VACUIDAD: la prueba falla si menos de la mitad de las historias termina con asignaciones y gastos en al menos dos periodos
 * distintos (entre las dos cosas): con un generador que solo tocara el mes actual, el diferencial compararía casi nada.
 */
import fc from "fast-check";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { aplicarOperacion, entradaDePlan, type EstadoEspacio } from "@/domain/espacio";
import { planDelPeriodo, type CategoriaPlan } from "@/domain/plan/plan";
import { formatCents } from "@/contracts/shared/money";
import type { SalidaPlan } from "@/contracts/plan";
import { leerPlan } from "@/server/plan/plan.service";
import { fijarReloj } from "@/server/shared/reloj";
import {
  concretar,
  estadoInicial,
  historiaArb,
  tieneAsignacionesYGastosEnDosPeriodos,
  type OpAbstracta,
} from "../../generadores/operaciones";
import { AHORA_APP, deps, ejecutar, p, sembrar, type Contexto } from "./_servicios";

const MES_ACTUAL = "2026-11";

beforeAll(async () => {
  expect(process.env.MONEO_INVARIANTE_TX).toBe("1");
  fijarReloj(() => AHORA_APP);
  // Calienta el pool de la app (R84: la primera conexión de un archivo a veces tarda más que el plazo).
  await p.$queryRaw`SELECT 1`;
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
});

const bigint = (_: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

/** Los meses (`YYYY-MM`) del primero con datos al actual, ambos incluidos. */
function mesesConDatos(estado: EstadoEspacio): string[] {
  const conDatos = [
    ...estado.asignaciones.map((a) => a.periodo.slice(0, 7)),
    ...estado.movimientos.map((m) => m.occurredOn.slice(0, 7)),
  ];
  const primero = conDatos.length === 0 ? MES_ACTUAL : conDatos.sort()[0]!;
  const meses: string[] = [];
  let [anio = 0, mes = 1] = primero.split("-").map(Number);
  for (;;) {
    const m = `${anio}-${String(mes).padStart(2, "0")}`;
    if (m > MES_ACTUAL) return meses;
    meses.push(m);
    [anio, mes] = mes === 12 ? [anio + 1, 1] : [anio, mes + 1];
  }
}

type SalidaCategoria = SalidaPlan["groups"][number]["categories"][number];

/** Lo que se compara de una categoría de E-41 y de la gemela, en texto (los dineros con el mismo formato). */
const cifrasSql = (c: SalidaCategoria) => ({
  archived: c.archived,
  carryover: c.carryover,
  allocated: c.allocated,
  spent: c.spent,
  available: c.available,
  funds: c.funds,
  status: c.status,
  allocationVersion: c.allocationVersion,
});
const cifrasDominio = (c: CategoriaPlan) => ({
  archived: c.archived,
  carryover: formatCents(c.carryover),
  allocated: formatCents(c.allocated),
  spent: formatCents(c.spent),
  available: formatCents(c.available),
  funds: formatCents(c.funds),
  status: c.status,
  allocationVersion: c.allocationVersion,
});

/** E-41 contra la gemela en UN periodo. Lanza con las dos salidas si algo no cuadra. */
async function compararPeriodo(ctx: Contexto, estado: EstadoEspacio, mes: string): Promise<void> {
  const inverso = new Map([...ctx.real].map(([dominio, real]) => [real, dominio]));
  const sql: SalidaPlan = await leerPlan(ctx.actores[0], mes, deps);
  const dom = planDelPeriodo(entradaDePlan(estado), `${mes}-01`);

  const sqlPorId = new Map(
    sql.groups.flatMap((g) =>
      g.categories.map((c) => [inverso.get(c.id) ?? `?${c.id}`, cifrasSql(c)] as const),
    ),
  );
  const domPorId = new Map(
    dom.grupos.flatMap((g) => g.categories.map((c) => [c.id, cifrasDominio(c)] as const)),
  );
  const resumen = {
    periodo: mes,
    unassigned: [sql.unassigned, formatCents(dom.porAsignar)],
    overspentCount: [sql.overspentCount, dom.overspentCount],
    categorias: [...new Set([...sqlPorId.keys(), ...domPorId.keys()])].sort().map((id) => ({
      id,
      sql: sqlPorId.get(id) ?? "no se ve",
      dominio: domPorId.get(id) ?? "no se ve",
    })),
    grupos: sql.groups.map((g, i) => {
      const d = dom.grupos[i]!;
      return {
        grupo: g.group,
        sql: [g.allocated, g.spent, g.available],
        dominio: [formatCents(d.allocated), formatCents(d.spent), formatCents(d.available)],
      };
    }),
  };
  const igual =
    sql.unassigned === formatCents(dom.porAsignar) &&
    sql.overspentCount === dom.overspentCount &&
    resumen.categorias.every((c) => JSON.stringify(c.sql) === JSON.stringify(c.dominio)) &&
    resumen.grupos.every((g) => JSON.stringify(g.sql) === JSON.stringify(g.dominio)) &&
    sql.groups.map((g) => g.group).join() === dom.grupos.map((g) => g.group).join();
  if (!igual) {
    throw new Error(`PLAN distinto en ${mes}: ${JSON.stringify(resumen, bigint)}`);
  }
}

type Resumen = { conDatos: boolean; periodos: number };

/** Una historia completa en un espacio nuevo: escribir por los servicios y comparar cada periodo. */
async function historia(
  secuencia: readonly OpAbstracta[],
  /** Opcional: deja aquí cómo respondieron el dominio y el servicio a cada operación (motivo, o null si aceptó). */
  traza?: { tipo: string; dominio: string | null; servicio: string | null }[],
): Promise<Resumen> {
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
  const meses = mesesConDatos(estado);
  for (const mes of meses) await compararPeriodo(ctx, estado, mes);
  return { conDatos: tieneAsignacionesYGastosEnDosPeriodos(estado), periodos: meses.length };
}

describe("F5-05c [c58] diferencial aleatorio del plan: E-41 (SQL) = planDelPeriodo (dominio), por id y por periodo", () => {
  it("[c58] PROP_DIF_RUNS historias: para cada periodo, del primero con datos al actual, el plan de Postgres es igual al del dominio; y la mitad o más de las historias tiene asignaciones y gastos en ≥ 2 periodos", async () => {
    const corridas = Number(process.env.PROP_DIF_RUNS ?? 25);
    const semilla = process.env.PROP_DIF_SEED
      ? Number(process.env.PROP_DIF_SEED)
      : Math.floor(Math.random() * 2 ** 31);
    // Esta línea queda guardada en las salidas de `corridas/`.
    // Con el reporter por defecto de Vitest un test que pasa no muestra su consola: las corridas guardadas y la nocturna usan `--reporter=verbose`.
    console.log(`[c58] PROP_DIF_SEED=${semilla} PROP_DIF_RUNS=${corridas}`);
    let conDatos = 0;
    let total = 0;
    let periodosComparados = 0;
    let primerFallo: number | null = null;
    let ultimoError = "";
    const inicio = performance.now();
    const propiedad = fc.asyncProperty(historiaArb(12), async (secuencia) => {
      // Reducción acotada: 20 s después del PRIMER fallo, las candidatas se dan por buenas y fast-check termina.
      if (primerFallo !== null && performance.now() - primerFallo > 20_000) return;
      try {
        const r = await historia(secuencia);
        total += 1;
        if (r.conDatos) conDatos += 1;
        periodosComparados += r.periodos;
      } catch (e) {
        primerFallo ??= performance.now();
        ultimoError = e instanceof Error ? e.message : String(e);
        throw e;
      }
    });
    const r = await fc.check(propiedad, { numRuns: corridas, seed: semilla });
    console.log(
      `[c58] tiempo=${Math.round(performance.now() - inicio)} ms · historias=${total} · con asignaciones y gastos en ≥ 2 periodos=${conDatos} · periodos comparados=${periodosComparados}`,
    );
    if (r.failed) {
      const mensaje = [
        `[c58] FALLÓ · PROP_DIF_SEED=${r.seed} · path=${r.counterexamplePath}`,
        `motivo: ${ultimoError}`,
        `historia (reducida): ${JSON.stringify(r.counterexample?.[0], bigint)}`,
      ].join("\n");
      console.error(mensaje);
      throw new Error(mensaje);
    }
    expect(r.numRuns).toBe(corridas);
    // No vacuidad: la mitad o más de las historias ejerció más de un periodo.
    expect(
      conDatos * 2,
      `[c58] vacuidad: solo ${conDatos} de ${total} historias tienen asignaciones y gastos en ≥ 2 periodos (PROP_DIF_SEED=${semilla})`,
    ).toBeGreaterThanOrEqual(total);
  }, 600_000);
});

/**
 * La historia reducida de PROP_DIF_SEED=1108950168 (el rojo conocido de c58: archivar con la celda del periodo actual sin lugar
 * para −D, que antes daba un 500 por `allocation_amount_bounded`). Los montos, en centavos como texto (JSON no lleva bigint).
 */
const HISTORIA_C58: readonly (Omit<OpAbstracta, "monto"> & { monto: string })[] = JSON.parse(
  String.raw`[{"tipo":"gasto","actor":0,"a":0,"b":0,"c":0,"d":0,"monto":"1","fecha":{"mes":0,"dia":"primero","modo":"normal","desp":0},"mala":false,"signo":false},{"tipo":"gasto","actor":0,"a":0,"b":0,"c":0,"d":0,"monto":"99","fecha":{"mes":1,"dia":"primero","modo":"normal","desp":0},"mala":false,"signo":false},{"tipo":"fijar_celda","actor":0,"a":0,"b":1,"c":0,"d":1,"monto":"99","fecha":{"mes":0,"dia":"primero","modo":"normal","desp":0},"mala":false,"signo":false},{"tipo":"fijar_celda","actor":0,"a":977,"b":1,"c":0,"d":0,"monto":"1","fecha":{"mes":1,"dia":"primero","modo":"normal","desp":0},"mala":false,"signo":false},{"tipo":"archivar_cuenta","actor":1,"a":971,"b":909,"c":216,"d":256,"monto":"75809266436","fecha":{"mes":1,"dia":"medio","modo":"normal","desp":24},"mala":true,"signo":true},{"tipo":"transferencia","actor":1,"a":797,"b":783,"c":321,"d":996,"monto":"1","fecha":{"mes":1,"dia":"primero","modo":"normal","desp":16},"mala":false,"signo":true},{"tipo":"gasto","actor":1,"a":533,"b":308,"c":670,"d":9,"monto":"43188699","fecha":{"mes":0,"dia":"ultimo","modo":"futura","desp":10},"mala":false,"signo":true},{"tipo":"mover","actor":0,"a":0,"b":572,"c":0,"d":859,"monto":"48076201","fecha":{"mes":5,"dia":"medio","modo":"normal","desp":2},"mala":true,"signo":false},{"tipo":"archivar_cuenta","actor":1,"a":719,"b":971,"c":999,"d":996,"monto":"99999999999","fecha":{"mes":3,"dia":"medio","modo":"normal","desp":15},"mala":false,"signo":false},{"tipo":"reembolso","actor":1,"a":662,"b":467,"c":244,"d":494,"monto":"99999999999","fecha":{"mes":1,"dia":"medio","modo":"normal","desp":2},"mala":false,"signo":true},{"tipo":"archivar_cuenta","actor":1,"a":9,"b":381,"c":903,"d":7,"monto":"3","fecha":{"mes":1,"dia":"primero","modo":"normal","desp":30},"mala":false,"signo":true},{"tipo":"editar","actor":1,"a":5,"b":8,"c":6,"d":599,"monto":"24207","fecha":{"mes":4,"dia":"primero","modo":"normal","desp":39},"mala":false,"signo":false},{"tipo":"ajustar","actor":1,"a":752,"b":991,"c":5,"d":106,"monto":"3","fecha":{"mes":1,"dia":"ultimo","modo":"normal","desp":38},"mala":false,"signo":false},{"tipo":"ingreso","actor":1,"a":248,"b":851,"c":109,"d":974,"monto":"399","fecha":{"mes":5,"dia":"ultimo","modo":"normal","desp":1},"mala":true,"signo":false},{"tipo":"archivar_categoria","actor":0,"a":155,"b":1,"c":796,"d":728,"monto":"98117","fecha":{"mes":2,"dia":"ultimo","modo":"normal","desp":6},"mala":false,"signo":false},{"tipo":"desarchivar_categoria","actor":0,"a":803,"b":403,"c":3,"d":0,"monto":"76222601","fecha":{"mes":2,"dia":"ultimo","modo":"normal","desp":18},"mala":false,"signo":true}]`,
);

describe("fix c58 [c58-cC] la historia reducida de la semilla 1108950168, como ejemplo fijo", () => {
  it("RN-21 + A-1 [c58-cC]: el dominio y el servicio rechazan archivar_categoria con amount_out_of_range (sin 500) y el plan de Postgres coincide con el del dominio en cada periodo", async () => {
    const secuencia = HISTORIA_C58.map((o) => ({ ...o, monto: BigInt(o.monto) })) as OpAbstracta[];
    const traza: { tipo: string; dominio: string | null; servicio: string | null }[] = [];
    await historia(secuencia, traza);
    const archivos = traza.filter((t) => t.tipo === "archivar_categoria");
    expect(archivos.length).toBeGreaterThan(0);
    for (const a of archivos) {
      expect(a).toEqual({
        tipo: "archivar_categoria",
        dominio: "amount_out_of_range",
        servicio: "amount_out_of_range",
      });
    }
  }, 60_000);
});
