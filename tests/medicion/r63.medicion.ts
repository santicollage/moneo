/**
 * F5-05d [c64] · R63: ¿cuánto cuesta una política de RLS de LECTURA por espacio? Es SOLO un informe: no deja migración ni nada
 * escrito. Como `postgres` (dueño), SOLO contra la base local (guardia D10) y SOLO dentro de `BEGIN … ROLLBACK` (también la membresía que
 * permite `SET LOCAL ROLE moneo_app`, autorizada por el autor solo dentro de esa transacción):
 *
 *   · base (sin políticas),
 *   · variante A: política `AS RESTRICTIVE FOR SELECT TO moneo_app USING (space_id = current_setting('moneo.space_id')::uuid)`,
 *   · variante B: `USING (EXISTS (SELECT 1 FROM membership m WHERE m.space_id = <tabla>.space_id
 *                   AND m.profile_id = current_setting('moneo.profile_id')::uuid AND m.ended_at IS NULL))`.
 *
 * Todas las tablas ya traen la política permisiva `app_all … USING (true)`: por eso las de la medición son RESTRICTIVE (se combinan
 * con AND). En cada variante: `SET LOCAL ROLE moneo_app`, `moneo.space_id` y `moneo.profile_id` (Ana, espacio 1) y
 * `EXPLAIN (ANALYZE, BUFFERS)` de la consulta de cifras del plan (2026-11) y de la primera página de E-26 sin filtros, 5 veces cada
 * una. Reporta la mediana del Execution Time por variante y si el plan de ejecución cambió. Al terminar,
 * `pg_policies WHERE policyname LIKE 'medicion_%'` tiene que dar 0. TOPE: 1 h; al llegar, para y reporta lo que tenga.
 *
 * Las sentencias salen de lo que la app MANDA de verdad (se capturan en el cable al llamar a `leerPlan` y a `listarMovimientos`).
 * La tabla `membership` no se lee en ninguna de las dos consultas, así que no recibe política (la variante B sería recursiva en ella).
 *
 *   node scripts-local/pruebas.mjs test:medicion tests/medicion/r63.medicion.ts --reporter=verbose
 *
 * Corre DESPUÉS de `r68.medicion.ts`.
 */
import { performance } from "node:perf_hooks";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/shared/auth/politica";
import { capturarEnElCable, type Sentencia } from "./_captura";
import {
  SEMILLA_ESPACIO_1,
  ahoraTexto,
  buscarDR,
  conectar,
  guardarSalida,
  nombreDelDR,
  prepararEntorno,
} from "./_entorno";
import { percentil } from "./estadistica";

type Servicios = typeof import("../integration/api/_servicios");

const TOPE_MS = 60 * 60 * 1000;
const REPETICIONES = 5;
/** Las tablas con `space_id` que leen la consulta del plan o E-26. */
const TABLAS = ["account", "allocation", "category", "movement", "subcategory"] as const;
type Variante = "base" | "A" | "B";
type Consulta = "cifras_plan_2026-11" | "E-26_primera_pagina";

let S: Servicios;
let dueno: pg.Client;
let actor: Actor;
let inicio = 0;
const resultados: Record<string, unknown> = { inicio: ahoraTexto(), comprobaciones: {} };
const planes: string[] = [];

function condicion(variante: Exclude<Variante, "base">, tabla: string): string {
  if (variante === "A") return "space_id = current_setting('moneo.space_id')::uuid";
  return `EXISTS (SELECT 1 FROM membership m WHERE m.space_id = ${tabla}.space_id AND m.profile_id = current_setting('moneo.profile_id')::uuid AND m.ended_at IS NULL)`;
}

/** Solo la estructura del plan: los nodos y las relaciones/índices, sin costos, filas ni tiempos. */
function esqueleto(plan: string): string {
  return plan
    .split("\n")
    .filter((l) =>
      /->|SubPlan|InitPlan|^\s*(Limit|Sort|Aggregate|Result|Nested|Hash|Merge|Index|Seq|Bitmap|Gather|Append)/.test(
        l,
      ),
    )
    .map((l) =>
      l
        .replace(/\(cost=[^)]*\)/g, "")
        .replace(/\(actual[^)]*\)/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .join("\n");
}

async function capturar(): Promise<Record<Consulta, Sentencia>> {
  const planesSvc = await import("@/server/plan/plan.service");
  const movimientos = await import("@/server/movements/movements.service");
  const a = await capturarEnElCable(() => planesSvc.leerPlan(actor, "2026-11", S.deps));
  const b = await capturarEnElCable(() =>
    movimientos.listarMovimientos(actor, { limit: 50, includeVoided: false }, S.deps),
  );
  const cifras = a.sentencias.find((s) => s.texto.includes("AS asignado"));
  const e26 = b.sentencias.find((s) => /ORDER BY m\.occurred_on DESC/.test(s.texto));
  if (!cifras || !e26)
    throw new Error("No pude capturar la consulta de cifras del plan o la de E-26 en el cable.");
  return { "cifras_plan_2026-11": cifras, "E-26_primera_pagina": e26 };
}

type Medida = { tiemposMs: number[]; medianaMs: number; esqueleto: string };

/**
 * C3: lo que debe quedar IDÉNTICO antes, entre variantes y al terminar (fuera de toda transacción):
 *   · políticas `medicion_%` = 0;
 *   · la membresía de `postgres` en `moneo_app` (la trae Supabase: admin_option sí, inherit y set no) igual que al empezar.
 */
const MEMBRESIA_DE_SUPABASE = "grantor=supabase_admin admin=true inherit=false set=false";
let membresiaInicial = "";
async function comprobaciones(): Promise<{ politicas: number; membresia: string }> {
  const p = await dueno.query<{ n: string }>(
    "SELECT count(*)::text AS n FROM pg_policies WHERE policyname LIKE 'medicion_%'",
  );
  const m = await dueno.query<{ s: string }>(
    `SELECT g.rolname || ' ' AS g, m.admin_option, m.inherit_option, m.set_option
       FROM pg_auth_members m
       JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member JOIN pg_roles g ON g.oid = m.grantor
      WHERE r.rolname = 'moneo_app' AND u.rolname = 'postgres'`,
  );
  const filas = m.rows as unknown as {
    g: string;
    admin_option: boolean;
    inherit_option: boolean;
    set_option: boolean;
  }[];
  const membresia =
    filas.length === 0
      ? "ninguna"
      : filas
          .map(
            (x) =>
              `grantor=${x.g.trim()} admin=${x.admin_option} inherit=${x.inherit_option} set=${x.set_option}`,
          )
          .join(" | ");
  return { politicas: Number(p.rows[0]!.n), membresia };
}

/** Si algo no es lo esperado, se PARA y se pregunta: no se intenta otra vía (nada se deshace por fuera de la transacción). */
async function exigirIgual(momento: string): Promise<void> {
  const c = await comprobaciones();
  (resultados.comprobaciones as Record<string, unknown>)[momento] = c;
  if (momento === "antes") membresiaInicial = c.membresia;
  const mal =
    c.politicas !== 0 ||
    c.membresia !== membresiaInicial ||
    (momento === "antes" && c.membresia !== MEMBRESIA_DE_SUPABASE);
  if (mal) {
    throw new Error(
      `PARAR Y PREGUNTAR (${momento}): políticas medicion_% = ${c.politicas}; membresía postgres→moneo_app = «${c.membresia}» (esperada: «${membresiaInicial || MEMBRESIA_DE_SUPABASE}»).`,
    );
  }
}

async function medir(
  variante: Variante,
  consultas: Record<Consulta, Sentencia>,
): Promise<Record<Consulta, Medida> | null> {
  await dueno.query("BEGIN");
  try {
    // C3 (autorizado por el autor): la opción SET de la membresía vive SOLO dentro de esta transacción y el ROLLBACK la deshace. Si falla, se para.
    try {
      await dueno.query("GRANT moneo_app TO postgres WITH SET TRUE");
    } catch (e) {
      throw new Error(`PARAR Y PREGUNTAR: el GRANT de moneo_app a postgres falló: ${String(e)}`, {
        cause: e,
      });
    }
    if (variante !== "base") {
      for (const t of TABLAS) {
        await dueno.query(
          `CREATE POLICY medicion_${variante.toLowerCase()} ON public.${t} AS RESTRICTIVE FOR SELECT TO moneo_app USING (${condicion(variante, t)})`,
        );
      }
    }
    await dueno.query(
      "SELECT set_config('moneo.space_id', $1, true), set_config('moneo.profile_id', $2, true)",
      [actor.spaceId, actor.profileId],
    );
    await dueno.query("SET LOCAL ROLE moneo_app");
    const salida = {} as Record<Consulta, Medida>;
    for (const [nombre, s] of Object.entries(consultas) as [Consulta, Sentencia][]) {
      const valores = s.valores.map((v) => (typeof v === "bigint" ? v.toString() : v)) as never[];
      const tiempos: number[] = [];
      let ultimo = "";
      for (let k = 1; k <= REPETICIONES; k++) {
        if (performance.now() - inicio > TOPE_MS) {
          resultados.parcial = `Se llegó al tope de 1 h en ${variante} / ${nombre} (repetición ${k}).`;
          return null;
        }
        const r = await dueno.query<{ "QUERY PLAN": string }>(
          `EXPLAIN (ANALYZE, BUFFERS) ${s.texto}`,
          valores,
        );
        ultimo = r.rows.map((f) => f["QUERY PLAN"]).join("\n");
        const ms = /Execution Time:\s*([\d.]+)\s*ms/.exec(ultimo);
        tiempos.push(ms ? Number(ms[1]) : Number.NaN);
      }
      planes.push(
        `## Variante ${variante} · ${nombre} (la última de ${REPETICIONES} ejecuciones)\n${ultimo}\n`,
      );
      salida[nombre] = {
        tiemposMs: tiempos,
        medianaMs: percentil(tiempos, 50),
        esqueleto: esqueleto(ultimo),
      };
    }
    return salida;
  } finally {
    await dueno.query("ROLLBACK");
  }
}

beforeAll(async () => {
  // La guardia (D10) ANTES de crear cualquier cliente: este archivo conecta como el dueño.
  const { dueno: urlDueno } = prepararEntorno({ dueno: true });
  dueno = await conectar(urlDueno!);
  S = await import("../integration/api/_servicios");
  const { fijarReloj } = await import("@/server/shared/reloj");
  fijarReloj(() => S.AHORA_APP);
  const dr = await buscarDR(dueno, SEMILLA_ESPACIO_1);
  if (!dr)
    throw new Error(`No existe «${nombreDelDR(SEMILLA_ESPACIO_1)}»: corre antes dr.medicion.ts.`);
  actor = { profileId: dr.anaId, spaceId: dr.spaceId, rol: "owner" };
  await S.p.$queryRaw`SELECT 1`;
  await exigirIgual("antes");
  inicio = performance.now();
}, 120_000);

afterAll(async () => {
  try {
    // Pase lo que pase, la base no se queda con ninguna política de la medición.
    resultados.comprobacionesAlFinal = dueno ? await comprobaciones() : null;
  } finally {
    resultados.fin = ahoraTexto();
    guardarSalida("r63-resultados.json", resultados);
    guardarSalida("r63-explain.txt", planes.join("\n"));
    await dueno?.end();
    await S?.p.$disconnect();
  }
});

describe("F5-05d [c64] R63: costo de RLS de lectura por espacio (todo dentro de BEGIN … ROLLBACK)", () => {
  it("c64 base, variante A y variante B: mediana del Execution Time (5 EXPLAIN ANALYZE cada una) y si el plan cambió", async () => {
    const rls = await dueno.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1)",
      [[...TABLAS]],
    );
    resultados.rlsEnLasTablas = rls.rows;
    expect(
      rls.rows.every((t) => t.relrowsecurity),
      "RLS está habilitado en las tablas (si no, las políticas no harían nada)",
    ).toBe(true);

    const consultas = await capturar();
    resultados.consultas = Object.fromEntries(
      Object.entries(consultas).map(([k, s]) => [
        k,
        { texto: s.texto.trim(), parametros: "(los del espacio 1)" },
      ]),
    );
    const porVariante: Record<string, Record<Consulta, Medida> | null> = {};
    for (const v of ["base", "A", "B"] as const) {
      porVariante[v] = await medir(v, consultas);
      await exigirIgual(`despues_de_${v}`);
    }
    resultados.variantes = porVariante;

    const resumen: Record<string, unknown> = {};
    for (const nombre of Object.keys(consultas) as Consulta[]) {
      const base = porVariante.base?.[nombre];
      resumen[nombre] = Object.fromEntries(
        (["base", "A", "B"] as const).map((v) => {
          const m = porVariante[v]?.[nombre];
          return [
            v,
            m
              ? { medianaMs: m.medianaMs, planCambio: base ? m.esqueleto !== base.esqueleto : null }
              : "no medida (tope de 1 h)",
          ];
        }),
      );
    }
    resultados.resumen = resumen;
    console.info(`[R63] ${JSON.stringify(resumen)}`);
    expect(porVariante.base, "la variante base se midió").not.toBeNull();
  });

  it("c64 al terminar, políticas medicion_% = 0 y la membresía de postgres en moneo_app idéntica a la inicial (el ROLLBACK no dejó nada)", async () => {
    await exigirIgual("al_terminar");
    expect((resultados.comprobaciones as Record<string, unknown>).al_terminar).toEqual({
      politicas: 0,
      membresia: MEMBRESIA_DE_SUPABASE,
    });
  });
});
