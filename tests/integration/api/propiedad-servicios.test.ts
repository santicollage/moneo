/**
 * F5-04c [c61] · CT-08 con secuencias aleatorias, POR LOS SERVICIOS (no por HTTP: D-e) contra Postgres real como
 * `moneo_app`, con `withSpaceLock` y el invariante de saldos encendido (`MONEO_INVARIANTE_TX=1`). Lo que hace
 * verdadero «ninguna combinación de operaciones rompe los invariantes» para la base y no solo para el dominio.
 *
 * Cada operación del generador (`tests/generadores/operaciones.ts`, el MISMO de las propiedades del dominio) se
 * concreta contra el estado del DOMINIO (`src/domain/espacio`) y se ejecuta contra los servicios de
 * `src/server/{accounts,categories,movements}` con un `actor` al azar (Ana o Beto). Entre la petición y el
 * servicio se aplica la validación del CONTRATO Zod, igual que hace cada `route.ts` (`validar(...)`): origen =
 * destino, por ejemplo, la rechaza el contrato y no el servicio. Para cada operación se exige:
 *   (a) ACUERDO (D-f): el servicio acepta ⇔ el dominio acepta. Un rechazo del servicio es un `ErrorApi` 4xx; CUALQUIER
 *       otro error (un 500, un error de Postgres) falla la corrida. No se compara el código exacto; el reporte de una
 *       falla muestra los dos motivos.
 *   (b) P-13 por SQL (D-g): tras un rechazo, la huella del espacio (conteo por tabla, con `audit_event`, y las
 *       versiones y marcas de archivo de cada fila) y los derivados por SQL no cambian.
 *   (c) DERIVADOS tras CADA operación (D-h): saldo de cada cuenta no borrada, E, PA y D(c, 2026-11) de cada categoría
 *       por el SQL de referencia escrito AQUÍ (parametrizado por espacio; no comparte código con la app) = el dominio.
 * Más una secuencia FIJA de control (no aleatoria) con una operación inválida por cada fila de la tabla del dominio.
 *
 * F5-05b (c46): el mismo runner con las operaciones nuevas (fijar celda por E-42, mover por E-43 y categorías que nacen por
 * E-33). Las asignaciones ya NO se arman por SQL: van por los servicios. Los derivados de (c) ahora incluyen el PLAN del periodo
 * actual (A, G, D, arrastre y `version` de cada categoría, PA y sobregiros) por SQL escrito aquí = `planActualDe` del dominio,
 * y la secuencia fija suma una inválida por cada regla nueva.
 *
 * F5-05c (c57): suma `repetir_mes` (E-44 para leer la huella y E-45 para aplicarla) con su inválida a propósito (PA insuficiente),
 * en el generador, en `aplicar` y en la secuencia fija.
 *
 * Corridas: `PROP_API_RUNS` (10 por defecto) × 12 operaciones, cada una en su espacio nuevo. La semilla se imprime
 * SIEMPRE (`PROP_API_SEED` la fija). La reducción de una falla se acota a 20 s. La nocturna ×10 espera a Postgres en
 * `nightly.yml` (F5-05).
 */
import fc from "fast-check";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  aplicarOperacion,
  derivados,
  planActualDe,
  type Derivados,
  type EstadoEspacio,
  type OperacionEspacio,
} from "@/domain/espacio";
import { MAX_AMOUNT_CENTS } from "@/contracts/shared/money";
import { fijarReloj } from "@/server/shared/reloj";
import {
  concretar,
  estadoInicial,
  secuenciaArb,
  type OpAbstracta,
} from "../../generadores/operaciones";
import { AHORA_APP, ejecutar, idReal, p, sembrar, type Contexto } from "./_servicios";

const MAX = MAX_AMOUNT_CENTS as bigint;
const NOVIEMBRE = "2026-11-01";
const OCTUBRE = "2026-10-01";

beforeAll(() => {
  // El invariante de saldos dentro de la transacción es parte de la red de esta propiedad.
  expect(process.env.MONEO_INVARIANTE_TX).toBe("1");
  fijarReloj(() => AHORA_APP);
});
beforeEach(() => {
  fijarReloj(() => AHORA_APP);
});
afterEach(() => {
  fijarReloj(undefined);
});
afterAll(async () => {
  await p.$disconnect();
});

// ───────────────────────────── SQL de referencia (escrito AQUÍ; no comparte código con la app) ─────────────────────────────

/** Saldo de una cuenta = saldo inicial + Σ patas no anuladas (la de `account_id` y la de `counter_account_id`). */
async function saldoSql(cuenta: string): Promise<bigint> {
  const f = await p.$queryRaw<{ v: bigint }[]>`
    SELECT (a.opening_balance_cents
      + COALESCE((SELECT SUM(CASE WHEN x.kind = 'transfer' OR x.direction = 'outflow'
                                  THEN -x.amount_cents ELSE x.amount_cents END)
                    FROM movement x WHERE x.account_id = a.id AND x.voided_at IS NULL), 0)
      + COALESCE((SELECT SUM(x.amount_cents)
                    FROM movement x WHERE x.counter_account_id = a.id AND x.voided_at IS NULL), 0)
    )::bigint AS v FROM account a WHERE a.id = ${cuenta}::uuid`;
  return f[0]!.v;
}
/** E = Σ saldos iniciales de las cuentas no borradas + Σ ingresos + ajustes con signo (no anulados). */
async function eSql(spaceId: string): Promise<bigint> {
  const f = await p.$queryRaw<{ v: bigint }[]>`
    SELECT (
      COALESCE((SELECT SUM(opening_balance_cents) FROM account
                 WHERE space_id = ${spaceId}::uuid AND deleted_at IS NULL), 0)
      + COALESCE((SELECT SUM(CASE WHEN kind = 'income' OR direction = 'inflow' THEN amount_cents
                                  ELSE -amount_cents END)
                    FROM movement
                   WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL
                     AND kind IN ('income', 'balance_adjustment')), 0)
    )::bigint AS v`;
  return f[0]!.v;
}
/** PA = E − Σ de todas las asignaciones del espacio. */
async function paSql(spaceId: string): Promise<bigint> {
  const f = await p.$queryRaw<{ v: bigint }[]>`
    SELECT COALESCE(SUM(amount_cents), 0)::bigint AS v FROM allocation WHERE space_id = ${spaceId}::uuid`;
  return (await eSql(spaceId)) - f[0]!.v;
}
/** D(c, periodo) = Σ A(c, ≤ periodo) − Σ (gastos − reembolsos) de c con fecha < primer día del mes siguiente. */
async function dSql(spaceId: string, categoria: string, periodo: string): Promise<bigint> {
  const f = await p.$queryRaw<{ v: bigint }[]>`
    SELECT (
      COALESCE((SELECT SUM(amount_cents) FROM allocation
                 WHERE space_id = ${spaceId}::uuid AND category_id = ${categoria}::uuid
                   AND period <= ${periodo}::date), 0)
      - COALESCE((SELECT SUM(CASE WHEN kind = 'expense' THEN amount_cents ELSE -amount_cents END)
                    FROM movement
                   WHERE space_id = ${spaceId}::uuid AND category_id = ${categoria}::uuid
                     AND kind IN ('expense', 'refund') AND voided_at IS NULL
                     AND occurred_on < (${periodo}::date + INTERVAL '1 month')::date), 0)
    )::bigint AS v`;
  return f[0]!.v;
}

/** G(c, mes) = gastos − reembolsos de c con fecha dentro del mes de `periodo`, sin anulados ni cuentas borradas. */
async function gSql(spaceId: string, categoria: string, periodo: string): Promise<bigint> {
  const f = await p.$queryRaw<{ v: bigint }[]>`
    SELECT COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_cents ELSE -amount_cents END), 0)::bigint AS v
      FROM movement
     WHERE space_id = ${spaceId}::uuid AND category_id = ${categoria}::uuid
       AND kind IN ('expense', 'refund') AND voided_at IS NULL
       AND occurred_on >= ${periodo}::date AND occurred_on < (${periodo}::date + INTERVAL '1 month')::date
       AND account_id IN (SELECT id FROM account WHERE deleted_at IS NULL)`;
  return f[0]!.v;
}
/** La celda (c, periodo): monto y `version` (`null` si no hay fila). */
async function celdaSql(
  spaceId: string,
  categoria: string,
  periodo: string,
): Promise<{ monto: bigint; version: number | null }> {
  const f = await p.$queryRaw<{ monto: bigint; version: number }[]>`
    SELECT amount_cents::bigint AS monto, version FROM allocation
     WHERE space_id = ${spaceId}::uuid AND category_id = ${categoria}::uuid AND period = ${periodo}::date`;
  return f[0] ? { monto: f[0].monto, version: f[0].version } : { monto: 0n, version: null };
}

/**
 * El PLAN del periodo actual por SQL escrito aquí (F5-05b, c46): por categoría, si se ve (activa, o archivada con A, G o D
 * distintos de 0), A, G, D, arrastre D(mes anterior) y `version` de la celda; más PA y cuántas visibles están en sobregiro.
 * No comparte código con la app ni con `planDelPeriodo`.
 */
async function planSql(ctx: Contexto, estado: EstadoEspacio): Promise<unknown> {
  const porCategoria: Record<string, unknown> = {};
  let sobregiros = 0;
  for (const c of estado.categorias) {
    const id = idReal(ctx, c.id);
    const celda = await celdaSql(ctx.spaceId, id, NOVIEMBRE);
    const gastado = await gSql(ctx.spaceId, id, NOVIEMBRE);
    const disp = await dSql(ctx.spaceId, id, NOVIEMBRE);
    const visible = !c.archived || celda.monto !== 0n || gastado !== 0n || disp !== 0n;
    if (!visible) {
      porCategoria[c.id] = { visible };
      continue;
    }
    if (disp < 0n) sobregiros += 1;
    porCategoria[c.id] = {
      visible,
      allocated: celda.monto,
      spent: gastado,
      available: disp,
      carryover: await dSql(ctx.spaceId, id, OCTUBRE),
      version: celda.version,
    };
  }
  return { porCategoria, porAsignar: await paSql(ctx.spaceId), sobregiros };
}
/** Lo mismo, pero de `planActualDe` (la gemela pura del dominio). */
function planDominio(estado: EstadoEspacio): unknown {
  const plan = planActualDe(estado);
  const visibles = new Map(plan.grupos.flatMap((g) => g.categories).map((c) => [c.id, c]));
  const porCategoria: Record<string, unknown> = {};
  for (const c of estado.categorias) {
    const v = visibles.get(c.id);
    porCategoria[c.id] = v
      ? {
          visible: true,
          allocated: v.allocated,
          spent: v.spent,
          available: v.available,
          carryover: v.carryover,
          version: v.allocationVersion,
        }
      : { visible: false };
  }
  return { porCategoria, porAsignar: plan.porAsignar, sobregiros: plan.overspentCount };
}

/** Los derivados por SQL con los ids del DOMINIO (para compararlos con `derivados(estado)`). */
async function derivadosSql(ctx: Contexto, estado: EstadoEspacio): Promise<Derivados> {
  const saldos: Record<string, bigint> = {};
  for (const c of estado.cuentas.filter((x) => !x.deleted)) {
    saldos[c.id] = await saldoSql(idReal(ctx, c.id));
  }
  const disponibles: Record<string, bigint> = {};
  for (const c of estado.categorias) {
    disponibles[c.id] = await dSql(ctx.spaceId, idReal(ctx, c.id), NOVIEMBRE);
  }
  return {
    saldos,
    entradaCents: await eSql(ctx.spaceId),
    porAsignarCents: await paSql(ctx.spaceId),
    disponibles,
  };
}

/** Qué cuentas NO borradas hay en la base, con los ids del dominio. */
async function cuentasVivasSql(ctx: Contexto): Promise<string[]> {
  const inverso = new Map([...ctx.real].map(([d, r]) => [r, d]));
  const f = await p.$queryRaw<{ id: string }[]>`
    SELECT id::text AS id FROM account WHERE space_id = ${ctx.spaceId}::uuid AND deleted_at IS NULL`;
  return f.map((x) => inverso.get(x.id) ?? `?${x.id}`).sort();
}

/** Todo lo que una escritura podría tocar: conteo por tabla y versión / marcas de cada fila. */
async function huella(ctx: Contexto): Promise<string> {
  const s = ctx.spaceId;
  return JSON.stringify({
    conteos: {
      movement: await p.movement.count({ where: { spaceId: s } }),
      audit_event: await p.auditEvent.count({ where: { spaceId: s } }),
      allocation: await p.allocation.count({ where: { spaceId: s } }),
      account: await p.account.count({ where: { spaceId: s } }),
      category: await p.category.count({ where: { spaceId: s } }),
      subcategory: await p.subcategory.count({ where: { spaceId: s } }),
    },
    filas: {
      movimientos: (
        await p.movement.findMany({
          where: { spaceId: s },
          select: { id: true, version: true, voidedAt: true, amountCents: true, accountId: true },
          orderBy: { id: "asc" },
        })
      ).map((x) => [
        x.id,
        x.version,
        x.voidedAt?.getTime() ?? null,
        String(x.amountCents),
        x.accountId,
      ]),
      cuentas: (
        await p.account.findMany({
          where: { spaceId: s },
          select: { id: true, version: true, archivedAt: true, deletedAt: true },
          orderBy: { id: "asc" },
        })
      ).map((x) => [
        x.id,
        x.version,
        x.archivedAt?.getTime() ?? null,
        x.deletedAt?.getTime() ?? null,
      ]),
      categorias: (
        await p.category.findMany({
          where: { spaceId: s },
          select: { id: true, version: true, archivedAt: true },
          orderBy: { id: "asc" },
        })
      ).map((x) => [x.id, x.version, x.archivedAt?.getTime() ?? null]),
      asignaciones: (
        await p.allocation.findMany({
          where: { spaceId: s },
          select: { id: true, version: true, amountCents: true },
          orderBy: { id: "asc" },
        })
      ).map((x) => [x.id, x.version, String(x.amountCents)]),
    },
  });
}

// ───────────────────────────── la secuencia, paso a paso ─────────────────────────────

type Paso = {
  indice: number;
  tipo: string;
  actor: string;
  dominio: string;
  servicio: string;
};

/** Texto del resultado de un lado (para el reporte de una falla). */
const texto = (r: { ok: boolean; motivo?: string }) => (r.ok ? "acepta" : `rechaza (${r.motivo})`);

/**
 * Corre UNA operación contra el dominio y los servicios y comprueba (a), (b) y (c). Devuelve el estado nuevo del
 * dominio. Lanza `Error` con los dos motivos si algo no cuadra.
 */
async function paso(
  ctx: Contexto,
  estado: EstadoEspacio,
  op: OperacionEspacio,
  quien: 0 | 1,
  indice: number,
  esperado?: boolean,
): Promise<{ estado: EstadoEspacio; paso: Paso }> {
  const dominio = aplicarOperacion(estado, op);
  if (esperado !== undefined) {
    expect(
      dominio.ok,
      `[control] el dominio debía ${esperado ? "aceptar" : "rechazar"} el paso ${indice} (${op.tipo})`,
    ).toBe(esperado);
  }
  const antes = await huella(ctx);
  const sqlAntes = await derivadosSql(ctx, estado);
  const servicio = await ejecutar(ctx, quien, op);
  const resumen: Paso = {
    indice,
    tipo: op.tipo,
    actor: quien === 0 ? "ana" : "beto",
    dominio: texto(dominio.ok ? { ok: true } : { ok: false, motivo: dominio.motivo }),
    servicio: texto(servicio),
  };
  const contexto = JSON.stringify(resumen);
  // (a) acuerdo
  if (servicio.ok !== dominio.ok) {
    throw new Error(
      `ACUERDO roto en el paso ${indice}: dominio ${resumen.dominio} ≠ servicio ${resumen.servicio} · ${contexto}`,
    );
  }
  // (b) P-13 por SQL: un rechazo no deja rastro
  if (!servicio.ok) {
    const despues = await huella(ctx);
    if (despues !== antes)
      throw new Error(
        `P-13 roto en el paso ${indice}: el rechazo cambió la huella del espacio · ${contexto}`,
      );
    const sqlDespues = await derivadosSql(ctx, estado);
    expect(sqlDespues, `P-13: derivados por SQL tras el rechazo del paso ${indice}`).toEqual(
      sqlAntes,
    );
  }
  // (c) derivados por SQL = dominio, después de CADA operación
  const nuevo = dominio.estado;
  const sql = await derivadosSql(ctx, nuevo);
  const esperadoD = derivados(nuevo);
  if (JSON.stringify(sql, bigint) !== JSON.stringify(esperadoD, bigint)) {
    throw new Error(
      `DERIVADOS distintos tras el paso ${indice} (${op.tipo}): SQL ${JSON.stringify(sql, bigint)} ≠ dominio ${JSON.stringify(esperadoD, bigint)} · ${contexto}`,
    );
  }
  // c46: el plan del periodo actual (A, G, D, arrastre, version, PA, sobregiros) por SQL = dominio.
  const planSqlAhora = JSON.stringify(await planSql(ctx, nuevo), bigint);
  const planDom = JSON.stringify(planDominio(nuevo), bigint);
  if (planSqlAhora !== planDom) {
    throw new Error(
      `PLAN distinto tras el paso ${indice} (${op.tipo}): SQL ${planSqlAhora} ≠ dominio ${planDom} · ${contexto}`,
    );
  }
  expect(await cuentasVivasSql(ctx), `cuentas vivas tras el paso ${indice}`).toEqual(
    nuevo.cuentas
      .filter((c) => !c.deleted)
      .map((c) => c.id)
      .sort(),
  );
  return { estado: nuevo, paso: resumen };
}

const bigint = (_: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

/** Una secuencia abstracta completa en un espacio nuevo. */
async function correr(secuencia: readonly OpAbstracta[]): Promise<Paso[]> {
  const ctx = await sembrar();
  let estado = estadoInicial();
  const pasos: Paso[] = [];
  for (const [i, abstracta] of secuencia.entries()) {
    const c = concretar(estado, abstracta);
    if (!c) continue;
    const r = await paso(ctx, estado, c.op, abstracta.actor, i);
    estado = r.estado;
    pasos.push(r.paso);
  }
  return pasos;
}

// ───────────────────────────── la propiedad ─────────────────────────────

describe("F5-04c CT-08 [c61] propiedad por los servicios: acuerdo con el dominio, P-13 y derivados por SQL", () => {
  it("[c61] PROP_API_RUNS corridas × 12 operaciones aleatorias: sin ningún 500, acuerdo dominio ↔ servicio, rechazos sin rastro y derivados por SQL = dominio tras cada operación", async () => {
    const corridas = Number(process.env.PROP_API_RUNS ?? 10);
    const semilla = process.env.PROP_API_SEED
      ? Number(process.env.PROP_API_SEED)
      : Math.floor(Math.random() * 2 ** 31);
    // Esta línea queda guardada en las salidas de `corridas/`.
    console.log(`[c61] semilla=${semilla} corridas=${corridas} operaciones=12`);
    const inicio = performance.now();
    // Reducción acotada (D-i): 20 s después del PRIMER fallo, las candidatas se dan por buenas y fast-check termina.
    let primerFallo: number | null = null;
    let ultimoError = "";
    const propiedad = fc.asyncProperty(secuenciaArb(12), async (secuencia) => {
      if (primerFallo !== null && performance.now() - primerFallo > 20_000) return;
      try {
        await correr(secuencia);
      } catch (e) {
        primerFallo ??= performance.now();
        ultimoError = e instanceof Error ? e.message : String(e);
        throw e;
      }
    });
    const r = await fc.check(propiedad, { numRuns: corridas, seed: semilla });
    const ms = Math.round(performance.now() - inicio);
    console.log(`[c61] tiempo=${ms} ms (${corridas} corridas × 12 operaciones)`);
    if (r.failed) {
      const mensaje = [
        `[c61] FALLÓ · semilla=${r.seed} · path=${r.counterexamplePath}`,
        `motivo: ${ultimoError}`,
        `secuencia (reducida): ${JSON.stringify(r.counterexample?.[0], bigint)}`,
      ].join("\n");
      console.error(mensaje);
      throw new Error(mensaje);
    }
    expect(r.numRuns).toBe(corridas);
  }, 300_000);
});

// ───────────────────────────── la secuencia fija de control ─────────────────────────────

describe("F5-04c CT-08 [c61] secuencia FIJA de control: una operación inválida por cada fila de la tabla del dominio", () => {
  type Paso0 = { op: OperacionEspacio; ok: boolean; nota: string };
  const crear = (
    id: string,
    kind: "income" | "expense" | "refund" | "transfer",
    c: Partial<Extract<OperacionEspacio, { tipo: "crear_movimiento" }>> = {},
  ): OperacionEspacio => ({
    tipo: "crear_movimiento",
    id,
    kind,
    amountCents: 10_000n,
    accountId: "a1",
    counterAccountId: kind === "transfer" ? "a2" : null,
    categoryId: kind === "expense" || kind === "refund" ? "c1" : null,
    subcategoryId: null,
    occurredOn: "2026-11-10",
    ...c,
  });
  const editar = (movementId: string, cambios: object): OperacionEspacio => ({
    tipo: "editar_movimiento",
    movementId,
    cambios,
  });
  const ajuste = (
    id: string,
    accountId: string,
    objetivo: bigint,
    esperado: bigint,
  ): OperacionEspacio => ({
    tipo: "ajustar_saldo",
    id,
    accountId,
    objetivoCents: objetivo,
    esperadoCents: esperado,
  });

  const fijar = (
    categoryId: string,
    centavos: bigint,
    version: number | null,
    periodo = NOVIEMBRE,
  ): OperacionEspacio => ({ tipo: "fijar_celda", categoryId, periodo, centavos, version });
  const mover = (
    from: string,
    to: string,
    centavos: bigint,
    fromVersion: number | null,
    toVersion: number | null,
  ): OperacionEspacio => ({
    tipo: "mover_asignacion",
    fromCategoryId: from,
    toCategoryId: to,
    periodo: NOVIEMBRE,
    centavos,
    fromVersion,
    toVersion,
  });

  const repetir = (periodo: string): OperacionEspacio => ({ tipo: "repetir_mes", periodo });

  /**
   * Cada paso dice qué decide el DOMINIO (`ok`); el runner exige que el servicio coincida y que el resto de
   * invariantes se cumpla. Ids del dominio: cuentas a1–a3 (sembradas), a4 y a5 (creadas aquí); categorías c1–c3
   * con s1, s2 | s3 | —; movimientos m1… (los pone esta lista).
   */
  const CONTROL: Paso0[] = [
    // La asignación de partida va por E-42 (antes, por SQL): c1 en 300,00 (version 1).
    { op: fijar("c1", 30_000n, null), ok: true, nota: "fijar celda: crea la de c1" },
    // crear cuenta: apertura fuera de rango
    {
      op: {
        tipo: "crear_cuenta",
        id: "a4",
        holder: { kind: "member", profileId: "beto" },
        openedOn: "2026-11-21",
        openingBalanceCents: 0n,
      },
      ok: false,
      nota: "apertura futura",
    },
    {
      op: {
        tipo: "crear_cuenta",
        id: "a4",
        holder: { kind: "member", profileId: "beto" },
        openedOn: "1999-12-31",
        openingBalanceCents: 0n,
      },
      ok: false,
      nota: "apertura < 2000-01-01",
    },
    {
      op: {
        tipo: "crear_cuenta",
        id: "a4",
        holder: { kind: "member", profileId: "beto" },
        openedOn: "2026-09-01",
        openingBalanceCents: -2_500n,
      },
      ok: true,
      nota: "apertura pasada con saldo inicial negativo",
    },
    // ingreso, gasto, reembolso, transferencia: referencias (A-10), subcategoría, misma cuenta, fechas
    {
      op: crear("m1", "expense", { amountCents: 20_000n, subcategoryId: "s1" }),
      ok: true,
      nota: "gasto",
    },
    { op: crear("m2", "income", { accountId: "zzz" }), ok: false, nota: "cuenta que no existe" },
    {
      op: crear("m2", "expense", { categoryId: "zzz" }),
      ok: false,
      nota: "categoría que no existe",
    },
    {
      op: crear("m2", "expense", { subcategoryId: "s3" }),
      ok: false,
      nota: "subcategoría de otra categoría",
    },
    {
      op: crear("m2", "transfer", { counterAccountId: "a1" }),
      ok: false,
      nota: "origen = destino (lo rechaza el contrato)",
    },
    {
      op: crear("m2", "income", { accountId: "a3", occurredOn: "2026-05-31" }),
      ok: false,
      nota: "fecha antes de la apertura",
    },
    { op: crear("m2", "income", { occurredOn: "2026-11-21" }), ok: false, nota: "fecha futura" },
    {
      op: crear("m2", "transfer", { counterAccountId: "a4", occurredOn: "2026-08-31" }),
      ok: false,
      nota: "antes de la apertura del DESTINO",
    },
    {
      op: crear("m2", "transfer", {
        accountId: "a4",
        counterAccountId: "a1",
        occurredOn: "2026-08-31",
      }),
      ok: false,
      nota: "antes de la apertura del ORIGEN",
    },
    {
      op: crear("m2", "transfer", { amountCents: 3_000n, occurredOn: "2026-11-12" }),
      ok: true,
      nota: "transferencia",
    },
    {
      op: crear("m3", "refund", { amountCents: 500n, subcategoryId: "s2" }),
      ok: true,
      nota: "reembolso",
    },
    // ajustar a saldo objetivo
    { op: ajuste("m4", "a2", 10_000n, 3_000n), ok: true, nota: "ajuste que sube" },
    { op: ajuste("m5", "a2", 500n, 1n), ok: false, nota: "saldo esperado viejo (balance_changed)" },
    {
      op: ajuste("m5", "a2", -MAX, 10_000n),
      ok: false,
      nota: "diferencia mayor que el máximo (amount_out_of_range)",
    },
    {
      op: ajuste("m5", "a2", 10_000n, 10_000n),
      ok: true,
      nota: "objetivo = saldo: sin cambio, no escribe",
    },
    // editar
    { op: editar("m4", { amountCents: 5n }), ok: false, nota: "editar un ajuste (not_editable)" },
    { op: editar("m1", { occurredOn: "2026-11-21" }), ok: false, nota: "editar a fecha futura" },
    {
      op: editar("m1", { subcategoryId: "s3" }),
      ok: false,
      nota: "subcategoría que no es de la categoría",
    },
    { op: editar("m2", { counterAccountId: "a1" }), ok: false, nota: "editar a origen = destino" },
    {
      op: editar("m2", { counterAccountId: "a4", occurredOn: "2026-09-01" }),
      ok: true,
      nota: "editar el destino de una transferencia",
    },
    {
      op: editar("m1", { accountId: "a3", amountCents: 20_000n }),
      ok: true,
      nota: "editar la cuenta de un gasto",
    },
    // anular y editar un anulado
    { op: { tipo: "anular_movimiento", movementId: "m3" }, ok: true, nota: "anular" },
    { op: { tipo: "anular_movimiento", movementId: "m3" }, ok: false, nota: "anular un anulado" },
    { op: editar("m3", { amountCents: 1n }), ok: false, nota: "editar un anulado" },
    // cuentas: archivar, borrar, y lo que sigue a archivar
    {
      op: { tipo: "archivar_cuenta", accountId: "a1" },
      ok: false,
      nota: "archivar con saldo distinto de 0",
    },
    { op: ajuste("m6", "a3", 0n, -20_000n), ok: true, nota: "dejar a3 en 0" },
    { op: { tipo: "archivar_cuenta", accountId: "a3" }, ok: true, nota: "archivar con saldo 0" },
    {
      op: crear("m7", "income", { accountId: "a3" }),
      ok: false,
      nota: "ingreso a una cuenta archivada",
    },
    { op: ajuste("m7", "a3", 5n, 0n), ok: false, nota: "ajustar una cuenta archivada" },
    {
      op: editar("m1", { amountCents: 1n }),
      ok: false,
      nota: "RN-21: la cuenta guardada (a3) está archivada",
    },
    {
      op: { tipo: "anular_movimiento", movementId: "m6" },
      ok: false,
      nota: "anular un ajuste de una cuenta archivada (c48)",
    },
    {
      op: { tipo: "borrar_cuenta", accountId: "a3" },
      ok: false,
      nota: "borrar con movimientos (anulados o no)",
    },
    {
      op: { tipo: "borrar_cuenta", accountId: "a4" },
      ok: false,
      nota: "borrar una cuenta que recibe una transferencia (por counter_account_id)",
    },
    {
      op: { tipo: "desarchivar_cuenta", accountId: "a3" },
      ok: true,
      nota: "desarchivar la compartida",
    },
    {
      op: {
        tipo: "crear_cuenta",
        id: "a5",
        holder: { kind: "shared" },
        openedOn: "2026-06-01",
        openingBalanceCents: 0n,
      },
      ok: true,
      nota: "cuenta nueva sin movimientos",
    },
    { op: { tipo: "borrar_cuenta", accountId: "a5" }, ok: true, nota: "borrar sin movimientos" },
    {
      op: { tipo: "archivar_cuenta", accountId: "a5" },
      ok: false,
      nota: "archivar una cuenta borrada (not_found)",
    },
    {
      op: crear("m7", "income", { accountId: "a5" }),
      ok: false,
      nota: "ingreso a una cuenta borrada",
    },
    // borrar con SOLO un anulado que la toque (M-7)
    {
      op: {
        tipo: "crear_cuenta",
        id: "a6",
        holder: { kind: "shared" },
        openedOn: "2026-06-01",
        openingBalanceCents: 0n,
      },
      ok: true,
      nota: "otra cuenta nueva",
    },
    {
      op: crear("m8", "income", { accountId: "a6", amountCents: 700n }),
      ok: true,
      nota: "ingreso en a6",
    },
    { op: { tipo: "anular_movimiento", movementId: "m8" }, ok: true, nota: "anularlo" },
    {
      op: { tipo: "borrar_cuenta", accountId: "a6" },
      ok: false,
      nota: "borrar con solo un anulado que la toca (M-7)",
    },
    {
      op: ajuste("m9", "a4", 0n, 7_500n),
      ok: false,
      nota: "saldo esperado equivocado a propósito (a4 vale 5,00)",
    },
    {
      op: ajuste("m9", "a4", 0n, 500n),
      ok: true,
      nota: "ajuste de a4 a 0 con el esperado correcto",
    },
    {
      op: crear("m10", "transfer", { counterAccountId: "a5" }),
      ok: false,
      nota: "transferencia a una cuenta borrada (destino)",
    },
    {
      op: crear("m10", "refund", { categoryId: "zzz" }),
      ok: false,
      nota: "reembolso con categoría inexistente",
    },
    { op: ajuste("m10", "a5", 5n, 0n), ok: false, nota: "ajustar una cuenta borrada (not_found)" },
    {
      op: { tipo: "archivar_cuenta", accountId: "a6" },
      ok: true,
      nota: "archivar a6 (saldo 0; solo tiene un anulado)",
    },
    {
      op: crear("m10", "transfer", { counterAccountId: "a6" }),
      ok: false,
      nota: "transferencia a una cuenta archivada (destino)",
    },
    {
      op: editar("m2", { counterAccountId: "a6" }),
      ok: false,
      nota: "editar el destino a una cuenta archivada (referencia NUEVA)",
    },
    {
      op: editar("m2", { occurredOn: "2026-08-31" }),
      ok: false,
      nota: "editar a una fecha anterior a la apertura de a4",
    },
    {
      op: { tipo: "anular_movimiento", movementId: "m6" },
      ok: true,
      nota: "anular un ajuste (c48): se acepta",
    },
    // ── F5-05b (c46): una inválida por cada regla nueva de E-42 y E-43 ──
    { op: fijar("c2", 5_000n, null), ok: true, nota: "E-42: crea la celda de c2 (version 1)" },
    { op: fijar("c2", 7_000n, 1), ok: true, nota: "E-42: sube con PA suficiente" },
    {
      op: fijar("c2", 7_000n, 2),
      ok: true,
      nota: "E-42: mismo monto con la versión vigente (sin cambio)",
    },
    { op: fijar("c2", 2_000n, 2), ok: true, nota: "E-42: baja" },
    { op: fijar("c2", 0n, 3), ok: true, nota: "E-42: quitar deja la fila en 0 (version 4)" },
    { op: fijar("c2", 100n, null), ok: false, nota: "E-42: version null con la celda escrita" },
    { op: fijar("c2", 100n, 1), ok: false, nota: "E-42: versión vieja" },
    { op: fijar("c3", 100n, 1), ok: false, nota: "E-42: número sin celda" },
    {
      op: fijar("c3", 100n, null, "2026-12-01"),
      ok: false,
      nota: "E-42: periodo futuro (la base lo aceptaría)",
    },
    {
      op: fijar("c3", 100n, null, "1999-12-01"),
      ok: false,
      nota: "E-42: periodo anterior a 2000-01",
    },
    { op: fijar("c3", MAX, null), ok: false, nota: "E-42: subir sin PA (insufficient_unassigned)" },
    { op: fijar("zzz", 100n, null), ok: false, nota: "E-42: una categoría que no existe" },
    {
      op: mover("c2", "c2", 100n, 4, 4),
      ok: false,
      nota: "E-43: misma categoría (same_category, lo rechaza el contrato)",
    },
    { op: mover("c2", "zzz", 100n, 4, null), ok: false, nota: "E-43: destino que no existe" },
    { op: mover("zzz", "c2", 100n, null, 4), ok: false, nota: "E-43: origen que no existe" },
    { op: mover("c2", "c3", 100n, 1, null), ok: false, nota: "E-43: versión vieja del origen" },
    { op: mover("c2", "c3", 100n, 4, 1), ok: false, nota: "E-43: número del destino sin celda" },
    {
      op: mover("c2", "c3", 100n, 4, null),
      ok: true,
      nota: "E-43: mueve y crea la celda de c3 (c2 queda en −1,00)",
    },
    {
      op: mover("c2", "c3", 100n, 5, 1),
      ok: true,
      nota: "E-43: mueve con las dos celdas existentes",
    },
    {
      op: { tipo: "archivar_categoria", categoryId: "c3" },
      ok: true,
      nota: "archivar c3 con D > 0 (la devuelve)",
    },
    { op: fijar("c3", 5_000n, 3), ok: false, nota: "E-42: categoría archivada" },
    {
      op: fijar("c3", 0n, 3),
      ok: true,
      nota: "E-42: archivada con el mismo monto y la versión vigente: sin cambio",
    },
    { op: mover("c2", "c3", 100n, 6, 3), ok: false, nota: "E-43: destino archivado" },
    { op: mover("c3", "c2", 100n, 3, 6), ok: false, nota: "E-43: origen archivado" },
    {
      op: { tipo: "crear_categoria", id: "c4" },
      ok: true,
      nota: "una categoría que nace a mitad de la historia",
    },
    {
      op: fijar("c2", -MAX, 6),
      ok: true,
      nota: "E-42: una celda negativa grande (bajar no pide PA)",
    },
    {
      op: mover("c2", "c1", 100n, 7, 1),
      ok: false,
      nota: "E-43: el origen saldría de −MAX (amount_out_of_range)",
    },
    {
      op: crear("m11", "income", { amountCents: MAX }),
      ok: true,
      nota: "un ingreso grande: da PA para llegar a MAX",
    },
    { op: fijar("c1", MAX, 1), ok: true, nota: "E-42: una celda en exactamente MAX" },
    {
      op: mover("c4", "c1", 100n, null, 2),
      ok: false,
      nota: "E-43: el destino pasaría de MAX (amount_out_of_range)",
    },
    {
      op: mover("c4", "c1", 100n, null, 1),
      ok: false,
      nota: "E-43: versión vieja del destino, antes que el rango",
    },
    // ── F5-05c (c57): repetir mes (E-44 + E-45) ──
    {
      op: repetir("2026-12-01"),
      ok: false,
      nota: "E-45: un periodo futuro (la base lo aceptaría)",
    },
    {
      op: repetir("2000-01-01"),
      ok: false,
      nota: "E-45: 2000-01 no tiene periodo anterior",
    },
  ];

  it("[c61] cada paso: acuerdo, P-13 por SQL en cada rechazo y derivados por SQL = dominio", async () => {
    const ctx = await sembrar();
    let estado = estadoInicial();
    const motivos = new Set<string>();
    for (const [i, { op, ok, nota }] of CONTROL.entries()) {
      const r = await paso(ctx, estado, op, i % 2 === 0 ? 0 : 1, i, ok).catch((e: unknown) => {
        throw new Error(`paso ${i} («${nota}»): ${e instanceof Error ? e.message : String(e)}`, {
          cause: e,
        });
      });
      estado = r.estado;
      const mot = /rechaza \((\w+)\)/.exec(r.paso.dominio)?.[1];
      if (mot) motivos.add(mot);
    }
    // Cada motivo de rechazo de la tabla del dominio aparece en al menos un paso del control (`holder_inactive` lo cubre el
    // unitario: la API no quita miembros; `negative_available` y los de categoría, la otra prueba de control).
    for (const motivo of [
      "date_out_of_range",
      "invalid_reference",
      "same_account",
      "balance_changed",
      "amount_out_of_range",
      "not_editable",
      "already_voided",
      "resource_archived",
      "has_balance",
      "has_movements",
      "not_found",
      // F5-05b (c46): una por cada regla nueva.
      "period_out_of_range",
      "version_conflict",
      "insufficient_unassigned",
      "same_category",
    ]) {
      expect(motivos.has(motivo), `el control no ejerce el rechazo ${motivo}`).toBe(true);
    }
  }, 120_000);

  it("[c57] control de repetir mes: la inválida (PA insuficiente) no deja rastro; con PA se escribe una vez y repetir de nuevo no suma", async () => {
    const ctx = await sembrar();
    let estado = estadoInicial();
    // a1 abre con 500.000,00: PA parte en 50.000.000 centavos. Octubre usa 450.000,00 → PA 5.000.000.
    const pasos: [OperacionEspacio, boolean, string][] = [
      [fijar("c1", 20_000_000n, null, "2026-10-01"), true, "E-42: c1 en octubre"],
      [fijar("c2", 25_000_000n, null, "2026-10-01"), true, "E-42: c2 en octubre"],
      [
        repetir(NOVIEMBRE),
        false,
        "E-45: el total (450.000,00) no cabe en PA (50.000,00): insufficient_unassigned",
      ],
      [repetir("2026-12-01"), false, "E-45: periodo futuro"],
      [crear("m1", "income", { amountCents: 100_000_000n }), true, "un ingreso: PA ahora alcanza"],
      [repetir(NOVIEMBRE), true, "E-45: copia c1 y c2 a noviembre (version 1)"],
      [
        repetir(NOVIEMBRE),
        true,
        "E-45: otra vez, el conjunto es vacío: 200 { created: 0 } sin escribir",
      ],
      [repetir(OCTUBRE), true, "E-45: octubre copia septiembre, que no tiene nada: vacío"],
      [fijar("c1", 0n, 1), true, "E-42: c1 en noviembre queda en 0 (version 2)"],
      [
        repetir(NOVIEMBRE),
        true,
        "E-45: c1 (celda en 0) vuelve a recibir su neto de octubre (version 3)",
      ],
    ];
    for (const [i, [op, ok, nota]] of pasos.entries()) {
      const r = await paso(ctx, estado, op, i % 2 === 0 ? 0 : 1, i, ok).catch((e: unknown) => {
        throw new Error(`paso ${i} («${nota}»): ${e instanceof Error ? e.message : String(e)}`, {
          cause: e,
        });
      });
      estado = r.estado;
    }
    const c1 = estado.asignaciones.find((a) => a.categoryId === "c1" && a.periodo === NOVIEMBRE);
    expect(c1).toMatchObject({ centavos: 20_000_000n, version: 3 });
  }, 120_000);

  it("[c61] control de categorías: archivar con D > 0 devuelve D (asignación −D), con D = 0 archiva sin asignación, con D < 0 se rechaza; y lo guardado en una categoría archivada es de solo lectura", async () => {
    const ctx = await sembrar();
    let estado = estadoInicial();
    const pasos: [OperacionEspacio, boolean][] = [
      [fijar("c1", 30_000n, null), true], // por E-42 (antes, por SQL)
      [crear("m1", "expense", { amountCents: 20_000n }), true], // D(c1) = 100,00
      [crear("m2", "expense", { categoryId: "c2", amountCents: 50_000n }), true], // D(c2) = −500,00
      [{ tipo: "archivar_categoria", categoryId: "c2" }, false], // negative_available
      [{ tipo: "archivar_categoria", categoryId: "c3" }, true], // D = 0: sin asignación
      [{ tipo: "archivar_categoria", categoryId: "c1" }, true], // D > 0: asignación −100,00
      [{ tipo: "archivar_categoria", categoryId: "c1" }, true], // ya archivada: sin cambio
      [crear("m3", "expense", { amountCents: 100n }), false], // gasto en una categoría archivada
      [{ tipo: "anular_movimiento", movementId: "m1" }, false], // RN-21: categoría guardada archivada
      [editar("m1", { amountCents: 1n }), false], // RN-21
      [{ tipo: "desarchivar_categoria", categoryId: "c1" }, true],
      [{ tipo: "desarchivar_categoria", categoryId: "c1" }, true], // ya activa: sin cambio
      [{ tipo: "anular_movimiento", movementId: "m1" }, true],
      [{ tipo: "archivar_categoria", categoryId: "c1" }, true], // D = 0 otra vez
    ];
    for (const [i, [op, ok]] of pasos.entries()) {
      estado = (await paso(ctx, estado, op, 0, i, ok)).estado;
    }
    expect(derivados(estado).disponibles.c1).toBe(0n);
  }, 120_000);
});
