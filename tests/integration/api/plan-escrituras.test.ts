/**
 * F5-05b · E-42 (fijar una celda de asignación) y E-43 (mover entre categorías) por su route.ts de verdad (manejar +
 * withPolicy + servicio + repositorio) contra Postgres real como `moneo_app`. Casos 23 a 40 y el 46b (parte de integración) de
 * `Claude outputs/F5-05b/casos.md`; los 41 a 45 son del dominio (`src/domain/espacio/*.test.ts`) y el 46, de
 * `propiedad-servicios.test.ts`. Cada título lleva su origen y su número de caso: `RN-16 [c24] …`.
 *
 * Reloj de la app fijado en 2026-11-20 (Bogotá); se suelta en `afterEach`. Ingresos, gastos y anulaciones por la API (E-29,
 * E-31); categorías nuevas por E-33 y archivadas por E-35; **las asignaciones, por E-42**. Por SQL solo lo que la API no
 * produce (celdas en ±MAX del caso 40), marcado donde ocurre. PA, D y saldos se comprueban con el SQL de referencia escrito
 * AQUÍ (nunca solo con la respuesta ni con `disponibleCategoria`). La sesión es un doble (`fijarVerificador`); la membresía, el
 * bloqueo y los índices son reales.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import type { Actor } from "@/server/shared/auth/politica";
import { withSpaceLock, type Tx } from "@/server/shared/db/locks";
import { esViolacionUnica } from "@/server/shared/db/violaciones";
import { clasificar, ErrorApi } from "@/server/shared/http/errores";
import { CUERPO_404 } from "@/server/shared/http/problem";
import { fijarReloj } from "@/server/shared/reloj";
import { fijarCelda } from "@/server/plan/plan.service";
import { RUTAS, type DefinicionRuta } from "@/contracts/shared/routes";
import { formatCents, MAX_AMOUNT_CENTS } from "@/contracts/shared/money";
import { carrera, conQuien } from "./_carrera";
import { asignacion, buildWorld, clientePrueba, URL_APP, type Mundo } from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");
const CABECERA = ["Idempotency", "Key"].join("-");
const INDICE_CELDA = "allocation_category_id_period_key";
/** El reloj de la app: 2026-11-20 12:00 en Bogotá. */
const AHORA_APP = new Date("2026-11-20T17:00:00.000Z");
const OCT = "2026-10-01";
const NOV = "2026-11-01";
const MAX = MAX_AMOUNT_CENTS as bigint;

const URL_DUENO = process.env.TEST_OWNER_DATABASE_URL;
if (!URL_DUENO) throw new Error("Falta TEST_OWNER_DATABASE_URL (README, «Pruebas de la base»).");

type Args = { params?: Promise<Record<string, string>> };
type Ruta = (peticion: Request, args?: Args) => Promise<Response>;
type Rutas = {
  plan: { GET: Ruta };
  celda: { PUT: Ruta; maxDuration: number };
  mover: { POST: Ruta; maxDuration: number };
  movimientos: { POST: Ruta };
  anular: { POST: Ruta };
  categorias: { GET: Ruta; POST: Ruta };
  archivar: { POST: Ruta };
};
let R: Rutas;
let p: PrismaClient;
let dueno: pg.Pool;
let m: Mundo;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", URL_APP);
  vi.stubEnv("APP_ORIGIN", ORIGEN);
  vi.stubEnv("RATE_LIMIT_HASH_KEY", LLAVE);
  vi.stubEnv("SUPABASE_URL", "http://supa.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", CLAVE_PUBLICA);
  const base = "@/app/api/v1/spaces/[spaceId]";
  R = {
    plan: await import(`${base}/plan/[period]/route`),
    celda: await import(`${base}/plan/[period]/allocations/[categoryId]/route`),
    mover: await import(`${base}/plan/[period]/allocation-moves/route`),
    movimientos: await import(`${base}/movements/route`),
    anular: await import(`${base}/movements/[movementId]/void/route`),
    categorias: await import(`${base}/categories/route`),
    archivar: await import(`${base}/categories/[categoryId]/archive/route`),
  };
  p = clientePrueba();
  dueno = new pg.Pool({ connectionString: URL_DUENO, max: 1 });
  // Calienta el pool de la app y la conexión del dueño (R84: la primera conexión de un archivo a veces tarda más que el plazo).
  m = await buildWorld(p);
  await plan(m.ana.sesion, "2026-11");
  await dueno.query("SELECT 1");
}, 60_000);
beforeEach(() => {
  fijarReloj(() => AHORA_APP);
});
afterEach(() => {
  fijarReloj(undefined);
});
afterAll(async () => {
  fijarVerificador(undefined);
  vi.unstubAllEnvs();
  await Promise.all([p.$disconnect(), dueno.end()]);
});

// ───────────────────────────── ayudantes ─────────────────────────────

type Quien = Sesion | null;
const como = (s: Quien) => fijarVerificador(() => Promise.resolve(s));

type CeldaJ = { categoryId: string; period: string; amount: string; version: number | null };
type AfterJ = { categoryId: string; period: string; available: string; status: string };
type FijadaJ = { cell: CeldaJ; unassigned: string; categoryAfter: AfterJ };
type MovidaJ = { from: CeldaJ; to: CeldaJ };
type ProblemaJ = {
  code: string;
  status: number;
  field?: string;
  maxAssignable?: string;
  errors?: { field: string; rule: string }[];
};
type CategoriaPlanJ = { id: string; name: string; available: string; status: string };
type PlanJ = { unassigned: string; groups: { group: string; categories: CategoriaPlanJ[] }[] };

const cuerpo = async <T>(res: Response) => (await res.json()) as T;
const centavos = (pesos: number) => BigInt(Math.round(pesos * 100));

function llamar(
  s: Quien,
  handler: Ruta,
  metodo: "GET" | "POST" | "PUT",
  ruta: string,
  params: Record<string, string>,
  datos?: unknown,
  cabeceras: Record<string, string> = {},
) {
  como(s);
  return handler(
    new Request(`${ORIGEN}${ruta}`, {
      method: metodo,
      headers:
        metodo === "GET"
          ? cabeceras
          : { origin: ORIGEN, "content-type": "application/json", ...cabeceras },
      body: datos === undefined ? undefined : JSON.stringify(datos),
    }),
    { params: Promise.resolve(params) },
  );
}

const B = (X: string) => `/api/v1/spaces/${X}`;
/** E-41. */
const plan = (s: Quien, period: string, spaceId = m?.X ?? "") =>
  llamar(s, R.plan.GET, "GET", `${B(spaceId)}/plan/${period}`, { spaceId, period });
async function planOk(period: string, spaceId = m.X): Promise<PlanJ> {
  const res = await plan(m.ana.sesion, period, spaceId);
  expect(res.status, `E-41 de ${period}`).toBe(200);
  return cuerpo<PlanJ>(res);
}
const rutaCelda = (X: string, period: string, categoryId: string) =>
  `${B(X)}/plan/${period}/allocations/${categoryId}`;
/** E-42. */
const fijar = (
  s: Quien,
  categoryId: string,
  datos: unknown,
  period = "2026-11",
  X = m.X,
  idRuta = categoryId,
) =>
  llamar(
    s,
    R.celda.PUT,
    "PUT",
    rutaCelda(X, period, idRuta),
    {
      spaceId: X,
      period,
      categoryId: idRuta,
    },
    datos,
  );
/** E-42 que debe responder 200. */
async function fijarOk(
  categoryId: string,
  amount: string,
  version: number | null,
  period = "2026-11",
  quien: Quien = m.ana.sesion,
): Promise<FijadaJ> {
  const res = await fijar(quien, categoryId, { amount, version }, period);
  expect(res.status, `E-42 ${amount} (v${version})`).toBe(200);
  return cuerpo<FijadaJ>(res);
}
/** E-43. */
const mueve = (s: Quien, datos: unknown, period = "2026-11", X = m.X) =>
  llamar(
    s,
    R.mover.POST,
    "POST",
    `${B(X)}/plan/${period}/allocation-moves`,
    { spaceId: X, period },
    datos,
  );
const movimiento = (
  from: string,
  to: string,
  amount: string,
  fromVersion: number | null,
  toVersion: number | null,
) => ({
  fromCategoryId: from,
  toCategoryId: to,
  amount,
  fromVersion,
  toVersion,
});
async function mueveOk(datos: ReturnType<typeof movimiento>, period = "2026-11"): Promise<MovidaJ> {
  const res = await mueve(m.ana.sesion, datos, period);
  expect(res.status, JSON.stringify(datos)).toBe(200);
  return cuerpo<MovidaJ>(res);
}
/** E-29, E-31, E-33 y E-35. */
async function nuevoMov(datos: unknown): Promise<{ id: string; version: number }> {
  const res = await llamar(
    m.ana.sesion,
    R.movimientos.POST,
    "POST",
    `${B(m.X)}/movements`,
    { spaceId: m.X },
    datos,
    {
      [CABECERA]: randomUUID(),
    },
  );
  expect(res.status, JSON.stringify(datos)).toBe(201);
  return (await cuerpo<{ movement: { id: string; version: number } }>(res)).movement;
}
const ingreso = (monto: string, fecha = "2026-11-02") =>
  nuevoMov({ kind: "income", amount: monto, accountId: m.cuentas.conjunta, occurredOn: fecha });
const gasto = (categoryId: string, monto: string, fecha: string) =>
  nuevoMov({
    kind: "expense",
    amount: monto,
    accountId: m.cuentas.nequiAna,
    categoryId,
    occurredOn: fecha,
  });
const anularMov = (id: string, version: number) =>
  llamar(
    m.ana.sesion,
    R.anular.POST,
    "POST",
    `${B(m.X)}/movements/${id}/void`,
    { spaceId: m.X, movementId: id },
    { version },
  );
async function nuevaCategoria(name: string, group: string): Promise<string> {
  const res = await llamar(
    m.ana.sesion,
    R.categorias.POST,
    "POST",
    `${B(m.X)}/categories`,
    { spaceId: m.X },
    { name, group },
  );
  expect(res.status).toBe(201);
  return (await cuerpo<{ id: string }>(res)).id;
}
const archivarCategoria = (id: string, version = 1) =>
  llamar(
    m.ana.sesion,
    R.archivar.POST,
    "POST",
    `${B(m.X)}/categories/${id}/archive`,
    { spaceId: m.X, categoryId: id },
    { version },
  );

// ───────── SQL de referencia, escrito AQUÍ (`11-…` §4); independiente de `plan.repo.ts` ─────────

/** E = aperturas de cuentas no borradas + ingresos + ajustes con signo, sin anulados. */
async function refE(spaceId: string): Promise<bigint> {
  const [f] = await p.$queryRaw<{ e: bigint }[]>`
    SELECT ((SELECT COALESCE(SUM(opening_balance_cents), 0) FROM account
              WHERE space_id = ${spaceId}::uuid AND deleted_at IS NULL)
          + (SELECT COALESCE(SUM(amount_cents), 0) FROM movement
              WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL AND kind = 'income')
          + (SELECT COALESCE(SUM(CASE WHEN direction = 'outflow' THEN -amount_cents ELSE amount_cents END), 0)
               FROM movement WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL
                AND kind IN ('balance_adjustment', 'closing_adjustment')))::bigint AS e`;
  return f!.e;
}
/** PA = E − Σ de TODAS las asignaciones (RN-03). */
async function refPA(spaceId: string): Promise<bigint> {
  const [f] = await p.$queryRaw<{ a: bigint }[]>`
    SELECT COALESCE(SUM(amount_cents), 0)::bigint AS a FROM allocation WHERE space_id = ${spaceId}::uuid`;
  return (await refE(spaceId)) - f!.a;
}
const SIGUIENTE: Record<string, string> = { [OCT]: NOV, [NOV]: "2026-12-01" };
/** D(c, p) con `siguiente` = primer día del mes que sigue a `periodo`. */
async function refD(spaceId: string, cat: string, periodo: string): Promise<bigint> {
  const siguiente = SIGUIENTE[periodo] ?? "2099-01-01";
  const [f] = await p.$queryRaw<{ d: bigint }[]>`
    SELECT ((SELECT COALESCE(SUM(a.amount_cents), 0) FROM allocation a
              WHERE a.space_id = ${spaceId}::uuid AND a.category_id = ${cat}::uuid AND a.period <= ${periodo}::date)
          - (SELECT COALESCE(SUM(CASE WHEN m.kind = 'expense' THEN m.amount_cents ELSE -m.amount_cents END), 0)
               FROM movement m
              WHERE m.space_id = ${spaceId}::uuid AND m.category_id = ${cat}::uuid
                AND m.kind IN ('expense', 'refund') AND m.voided_at IS NULL AND m.occurred_on < ${siguiente}::date))::bigint AS d`;
  return f!.d;
}
/** Σ D(c, p) de todas las categorías del espacio, archivadas incluidas. */
async function refSumaD(spaceId: string, periodo: string): Promise<bigint> {
  const cats = await p.category.findMany({ where: { spaceId }, select: { id: true } });
  let t = 0n;
  for (const c of cats) t += await refD(spaceId, c.id, periodo);
  return t;
}
/** Saldo total de las cuentas del espacio (no borradas): saldo inicial + patas. */
async function refSaldoTotal(spaceId: string): Promise<bigint> {
  const [f] = await p.$queryRaw<{ s: bigint }[]>`
    SELECT ((SELECT COALESCE(SUM(opening_balance_cents), 0) FROM account
              WHERE space_id = ${spaceId}::uuid AND deleted_at IS NULL)
          + (SELECT COALESCE(SUM(CASE WHEN m.kind = 'transfer' OR m.direction = 'outflow'
                                      THEN -m.amount_cents ELSE m.amount_cents END), 0)
               FROM movement m WHERE m.space_id = ${spaceId}::uuid AND m.voided_at IS NULL)
          + (SELECT COALESCE(SUM(m.amount_cents), 0)
               FROM movement m WHERE m.space_id = ${spaceId}::uuid AND m.voided_at IS NULL
                AND m.counter_account_id IS NOT NULL))::bigint AS s`;
  return f!.s;
}
/** La celda (categoría, periodo) tal como está en la base, o `null`. */
async function celdaSql(cat: string, periodo: string) {
  const f = await p.allocation.findFirst({
    where: { categoryId: cat, period: new Date(`${periodo}T00:00:00.000Z`) },
    select: { id: true, amountCents: true, version: true, updatedById: true },
  });
  return f;
}
/** Las auditorías de `allocation` del espacio, en el orden en que se escribieron. */
async function auditorias(spaceId: string) {
  const filas = await p.auditEvent.findMany({
    where: { spaceId, entity: "allocation" },
    orderBy: { occurredAt: "asc" },
    select: { id: true, entityId: true, action: true, changes: true, actorId: true },
  });
  return filas;
}
/** Resumen de auditorías sin depender del orden (las de una misma transacción comparten `occurred_at`). */
const resumen = (filas: Awaited<ReturnType<typeof auditorias>>) =>
  filas.map((a) => `${a.action} ${JSON.stringify(a.changes)}`).sort();
/** Todo lo que una escritura podría tocar: conteos y las celdas con su versión y monto. */
async function huella(spaceId: string): Promise<string> {
  const celdas = await p.allocation.findMany({
    where: { spaceId },
    select: { id: true, version: true, amountCents: true },
    orderBy: { id: "asc" },
  });
  const [audit, movs, cats] = await Promise.all([
    p.auditEvent.count({ where: { spaceId } }),
    p.movement.count({ where: { spaceId } }),
    p.category.count({ where: { spaceId } }),
  ]);
  return JSON.stringify({
    celdas: celdas.map((c) => [c.id, c.version, String(c.amountCents)]),
    audit,
    movs,
    cats,
  });
}

// ───────────────────────────── 3. fijar una celda (E-42) ─────────────────────────────

describe("F5-05b E-42 · fijar una celda (UC-19, RN-16, EN-8)", () => {
  it("UC-19 [c23]: con PA 1000, poner Mercado en 600 (version null) → 200 con cell, unassigned 400.00 y categoryAfter; el saldo total no cambia; una auditoría allocation/create", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await ingreso("1000.00");
    const saldoAntes = await refSaldoTotal(m.X);
    const res = await fijar(m.ana.sesion, mercado, { amount: "600.00", version: null });
    expect(res.status).toBe(200);
    expect(await cuerpo<FijadaJ>(res)).toEqual({
      cell: { categoryId: mercado, period: "2026-11", amount: "600.00", version: 1 },
      unassigned: "400.00",
      categoryAfter: {
        categoryId: mercado,
        period: "2026-11",
        available: "600.00",
        status: "normal",
      },
    });
    // El SQL de referencia, no solo la respuesta.
    expect(await refPA(m.X)).toBe(centavos(400));
    expect(await refD(m.X, mercado, NOV)).toBe(centavos(600));
    expect(await refSaldoTotal(m.X)).toBe(saldoAntes);
    expect(await refSaldoTotal(m.X)).toBe((await refPA(m.X)) + (await refSumaD(m.X, NOV)));
    const celda = await celdaSql(mercado, NOV);
    expect(celda).toMatchObject({ amountCents: centavos(600), version: 1, updatedById: m.ana.id });
    const audit = await auditorias(m.X);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      entityId: celda!.id,
      action: "create",
      actorId: m.ana.id,
      changes: { amount_cents: [null, "60000"] },
    });
  });

  it("RN-16 [c24]: con PA 400, poner Mercado en 600 → 409 insufficient_unassigned con maxAssignable 400.00 y nada escrito; con 400.00 → 200 y PA 0", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await ingreso("400.00");
    const antes = await huella(m.X);
    const res = await fijar(m.ana.sesion, mercado, { amount: "600.00", version: null });
    expect(res.status).toBe(409);
    const j = await cuerpo<ProblemaJ>(res);
    expect(j.code).toBe("insufficient_unassigned");
    expect(j.maxAssignable).toBe("400.00");
    expect(await huella(m.X)).toBe(antes);
    expect(await celdaSql(mercado, NOV)).toBeNull();
    const ok = await fijarOk(mercado, "400.00", null);
    expect(ok.unassigned).toBe("0.00");
    expect(await refPA(m.X)).toBe(0n);
  });

  it("D3 [c25]: con la celda en 100 y PA −150 (tras anular un ingreso): subirla a 101 → 409 con maxAssignable 100.00; bajarla a 50 → 200 y PA −100", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("100.00");
    const anulable = await ingreso("150.00");
    await fijarOk(mercado, "100.00", null);
    await fijarOk(gatos, "150.00", null);
    expect(await refPA(m.X)).toBe(0n);
    expect((await anularMov(anulable.id, anulable.version)).status).toBe(200);
    expect(await refPA(m.X)).toBe(centavos(-150));
    const antes = await huella(m.X);
    const sube = await fijar(m.ana.sesion, mercado, { amount: "101.00", version: 1 });
    expect(sube.status).toBe(409);
    const j = await cuerpo<ProblemaJ>(sube);
    expect([j.code, j.maxAssignable]).toEqual(["insufficient_unassigned", "100.00"]);
    expect(await huella(m.X)).toBe(antes);
    const baja = await fijarOk(mercado, "50.00", 1);
    expect(baja.unassigned).toBe("-100.00");
    expect(baja.cell).toMatchObject({ amount: "50.00", version: 2 });
    expect(await refPA(m.X)).toBe(centavos(-100));
  });

  it("D3 [c25]: con la celda en 100 y PA 30, maxAssignable es 130.00 (celda + PA); 130.00 se acepta y 130.01 no", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await ingreso("130.00");
    await fijarOk(mercado, "100.00", null);
    expect(await refPA(m.X)).toBe(centavos(30));
    const res = await fijar(m.ana.sesion, mercado, { amount: "130.01", version: 1 });
    expect(res.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(res)).maxAssignable).toBe("130.00");
    const ok = await fijarOk(mercado, "130.00", 1);
    expect(ok.unassigned).toBe("0.00");
  });

  it("RN-16 bajar [c26]: Mercado con A 600 y G 450; poner 100 → 200, con available −350 y status overspent", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await ingreso("1000.00");
    await fijarOk(mercado, "600.00", null);
    await gasto(mercado, "450.00", "2026-11-05");
    const j = await fijarOk(mercado, "100.00", 1);
    expect(j.categoryAfter).toEqual({
      categoryId: mercado,
      period: "2026-11",
      available: "-350.00",
      status: "overspent",
    });
    expect(j.unassigned).toBe("900.00");
    expect(await refD(m.X, mercado, NOV)).toBe(centavos(-350));
    expect(await refPA(m.X)).toBe(centavos(900));
  });

  it("EN-8 / A-3 [c27]: version null con la celda ya escrita, version 1 sin celda y una version vieja → 409 version_conflict y no escriben nada", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("2000.00");
    await fijarOk(mercado, "600.00", null);
    const antes = await huella(m.X);
    const nula = await fijar(m.ana.sesion, mercado, { amount: "700.00", version: null });
    expect([nula.status, (await cuerpo<ProblemaJ>(nula)).code]).toEqual([409, "version_conflict"]);
    const sinCelda = await fijar(m.ana.sesion, gatos, { amount: "700.00", version: 1 });
    expect([sinCelda.status, (await cuerpo<ProblemaJ>(sinCelda)).code]).toEqual([
      409,
      "version_conflict",
    ]);
    expect(await huella(m.X)).toBe(antes);
    // Una versión vieja: la celda ya va en la 2.
    await fijarOk(mercado, "650.00", 1);
    const despuesDeLaSegunda = await huella(m.X);
    const vieja = await fijar(m.ana.sesion, mercado, { amount: "700.00", version: 1 });
    expect([vieja.status, (await cuerpo<ProblemaJ>(vieja)).code]).toEqual([
      409,
      "version_conflict",
    ]);
    expect(await huella(m.X)).toBe(despuesDeLaSegunda);
    expect(await refD(m.X, mercado, NOV)).toBe(centavos(650));
  });

  it("A-3 / c28: el mismo monto con la version vigente → 200 sin escribir (ni versión ni auditoría); version null y 0.00 sin celda → 200 sin crear la fila", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("1000.00");
    await fijarOk(mercado, "600.00", null);
    const antes = await huella(m.X);
    const igual = await fijarOk(mercado, "600.00", 1);
    expect(igual.cell).toEqual({
      categoryId: mercado,
      period: "2026-11",
      amount: "600.00",
      version: 1,
    });
    expect(igual.unassigned).toBe("400.00");
    expect(await huella(m.X)).toBe(antes);
    expect((await auditorias(m.X)).length).toBe(1);
    const sinFila = await fijarOk(gatos, "0.00", null);
    expect(sinFila.cell).toEqual({
      categoryId: gatos,
      period: "2026-11",
      amount: "0.00",
      version: null,
    });
    expect(sinFila.categoryAfter).toMatchObject({ categoryId: gatos, available: "0.00" });
    expect(await celdaSql(gatos, NOV)).toBeNull();
    expect(await huella(m.X)).toBe(antes);
  });

  it("M-10 [c29]: poner 0.00 con la version vigente → 200; la fila queda en 0 con version + 1 y no se borra", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await ingreso("1000.00");
    await fijarOk(mercado, "600.00", null);
    const j = await fijarOk(mercado, "0.00", 1);
    expect(j.cell).toEqual({ categoryId: mercado, period: "2026-11", amount: "0.00", version: 2 });
    expect(j.unassigned).toBe("1000.00");
    const celda = await celdaSql(mercado, NOV);
    expect(celda).toMatchObject({ amountCents: 0n, version: 2 });
    const audit = await auditorias(m.X);
    // Sin depender del orden de las filas (el `occurred_at` sale de la base).
    expect(resumen(audit)).toEqual(
      [
        `create ${JSON.stringify({ amount_cents: [null, "60000"] })}`,
        `update ${JSON.stringify({ amount_cents: ["60000", "0"] })}`,
      ].sort(),
    );
  });

  it("D9 [c30]: fijar octubre con el reloj en noviembre → 200; D de octubre y de noviembre cambian; categoryAfter.period es 2026-10; 2026-12 → 422 period_out_of_range", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await ingreso("1000.00", "2026-10-02");
    const dNovAntes = await refD(m.X, mercado, NOV);
    const dOctAntes = await refD(m.X, mercado, OCT);
    const j = await fijarOk(mercado, "300.00", null, "2026-10");
    expect(j.cell).toEqual({
      categoryId: mercado,
      period: "2026-10",
      amount: "300.00",
      version: 1,
    });
    expect(j.categoryAfter).toEqual({
      categoryId: mercado,
      period: "2026-10",
      available: "300.00",
      status: "normal",
    });
    expect([dOctAntes, dNovAntes]).toEqual([0n, 0n]);
    expect(await refD(m.X, mercado, OCT)).toBe(centavos(300));
    expect(await refD(m.X, mercado, NOV)).toBe(centavos(300));
    expect(await celdaSql(mercado, NOV)).toBeNull();
    // Diciembre es futuro para la app aunque la base lo aceptaría; antes de 2000-01 tampoco existe.
    const antes = await huella(m.X);
    for (const periodo of ["2026-12", "1999-12", "2027-01"]) {
      const res = await fijar(m.ana.sesion, mercado, { amount: "10.00", version: null }, periodo);
      expect([res.status, (await cuerpo<ProblemaJ>(res)).code], periodo).toEqual([
        422,
        "period_out_of_range",
      ]);
    }
    expect(await huella(m.X)).toBe(antes);
  });

  it("UC-18 / RN-21 [c31]: fijar una celda de Ropa (archivada) → 409 resource_archived con field categoryId; una categoría de Y, una inventada o una mal formada → el 404 canónico, idéntico", async () => {
    m = await buildWorld(p);
    const { ropa } = m.categorias;
    await ingreso("1000.00");
    await fijarOk(ropa, "200.00", null);
    expect((await archivarCategoria(ropa)).status).toBe(200);
    // Al archivarla, RN-21 devuelve D a PA: la celda actual queda en 0 con una versión nueva. Se lee, no se supone.
    const vigente = (await celdaSql(ropa, NOV))!;
    expect(vigente).toMatchObject({ amountCents: 0n });
    const antes = await huella(m.X);
    const res = await fijar(m.ana.sesion, ropa, { amount: "50.00", version: vigente.version });
    expect(res.status).toBe(409);
    const j = await cuerpo<ProblemaJ>(res);
    expect([j.code, j.field]).toEqual(["resource_archived", "categoryId"]);
    expect(await huella(m.X)).toBe(antes);
    // El orden de la tabla (consecuencias aceptadas): la versión vieja pesa más que «archivada»; y el mismo monto con la
    // versión vigente se acepta sin escribir aunque la categoría esté archivada («sin cambio» antes que «archivada»).
    const vieja = await fijar(m.ana.sesion, ropa, {
      amount: "50.00",
      version: vigente.version + 1,
    });
    expect([vieja.status, (await cuerpo<ProblemaJ>(vieja)).code]).toEqual([
      409,
      "version_conflict",
    ]);
    const igual = await fijarOk(ropa, "0.00", vigente.version);
    expect(igual.cell).toEqual({
      categoryId: ropa,
      period: "2026-11",
      amount: "0.00",
      version: vigente.version,
    });
    expect(await huella(m.X)).toBe(antes);
    const ajena = await fijar(m.ana.sesion, m.categorias.hogar, { amount: "5.00", version: null });
    const inventada = await fijar(m.ana.sesion, randomUUID(), { amount: "5.00", version: null });
    const malFormada = await fijar(m.ana.sesion, "no-es-un-uuid", {
      amount: "5.00",
      version: null,
    });
    for (const r of [ajena, inventada, malFormada]) expect(r.status).toBe(404);
    const textos = await Promise.all([ajena.text(), inventada.text(), malFormada.text()]);
    expect(textos).toEqual([CUERPO_404, CUERPO_404, CUERPO_404]);
    expect(await huella(m.X)).toBe(antes);
  });

  it("A-8 [c32]: amount «-0», 600 (número), «1000000000.00» o «600,00»; un campo extra o falta version → 400 sin escribir; «-150.00» es válido (celda negativa)", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await ingreso("1000.00");
    const antes = await huella(m.X);
    const malos: unknown[] = [
      { amount: "-0", version: null },
      // «600» (sin decimales) NO está aquí: `SignedMoney` lo acepta (0 o 2 decimales) y el caso 32 dice 400. Contradice el
      // contrato de la orden (`amount: SignedMoney`): queda sin hacer y va a «Para el chat» (reporte).
      { amount: 600, version: null },
      { amount: "1000000000.00", version: null },
      { amount: "600,00", version: null },
      { amount: "600.00", version: null, categoryId: mercado },
      { amount: "600.00", version: null, period: "2026-11" },
      { amount: "600.00", version: null, spaceId: m.X },
      { amount: "600.00" },
      { amount: "600.00", version: 0 },
      { amount: "600.00", version: "1" },
      { version: null },
    ];
    for (const cuerpoMalo of malos) {
      const res = await fijar(m.ana.sesion, mercado, cuerpoMalo);
      expect([res.status, (await cuerpo<ProblemaJ>(res)).code], JSON.stringify(cuerpoMalo)).toEqual(
        [400, "invalid_request"],
      );
    }
    expect(await huella(m.X)).toBe(antes);
    // Un periodo mal formado es 400 con `field: period` (después de la política), y no escribe.
    for (const periodo of ["2026-13", "2026-1", "abc", "2026-11-01"]) {
      const res = await fijar(m.ana.sesion, mercado, { amount: "5.00", version: null }, periodo);
      const j = await cuerpo<ProblemaJ>(res);
      expect([res.status, j.code, j.errors?.[0]?.field, j.errors?.[0]?.rule], periodo).toEqual([
        400,
        "invalid_request",
        "period",
        "invalid_period",
      ]);
    }
    expect(await huella(m.X)).toBe(antes);
    const negativa = await fijarOk(mercado, "-150.00", null);
    expect(negativa.cell).toEqual({
      categoryId: mercado,
      period: "2026-11",
      amount: "-150.00",
      version: 1,
    });
    expect(negativa.unassigned).toBe("1150.00");
    expect(negativa.categoryAfter.available).toBe("-150.00");
    expect(await refPA(m.X)).toBe(centavos(1150));
  });

  it("T-3 [c32]: sin sesión 401; sin espacio o de otro espacio 404 canónico; sin escribir", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    const antes = await huella(m.X);
    const cuerpoOk = { amount: "5.00", version: null };
    expect((await fijar(null, mercado, cuerpoOk)).status).toBe(401);
    for (const quien of [m.dani.sesion, m.carla.sesion]) {
      const res = await fijar(quien, mercado, cuerpoOk);
      expect([res.status, await res.text()]).toEqual([404, CUERPO_404]);
    }
    expect(await huella(m.X)).toBe(antes);
  });

  it("RN-16 [c33]: carrera · con PA 400, Ana pone Mercado en 300 y Beto pone Gatos en 300 a la vez → una 200 y la otra 409 insufficient_unassigned; PA 100 por SQL", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("400.00");
    const pedir = (categoria: string) =>
      conQuien(
        R.celda.PUT,
        rutaCelda(m.X, "2026-11", categoria),
        { spaceId: m.X, period: "2026-11", categoryId: categoria },
        { amount: "300.00", version: null },
        "PUT",
      );
    // R83: las conexiones de las rutas se abren ANTES de tomar el bloqueo, para que los 2 s midan solo la espera.
    const calentar = () =>
      Promise.all([plan(m.ana.sesion, "2026-11"), plan(m.beto.sesion, "2026-11")]);
    const [a, b] = await carrera(
      p,
      m,
      [pedir(mercado), pedir(gatos)],
      { p0: m.ana.sesion, p1: m.beto.sesion },
      calentar,
    );
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    const perdedora = [a!, b!].find((r) => r.status === 409)!;
    const j = await cuerpo<ProblemaJ>(perdedora);
    expect(j.code).toBe("insufficient_unassigned");
    expect(j.maxAssignable).toBe("100.00");
    expect(await refPA(m.X)).toBe(centavos(100));
    const filas = await p.allocation.count({ where: { spaceId: m.X } });
    expect(filas).toBe(1);
  });

  it("EN-8 [c34]: carrera · Ana y Beto ponen la misma celda con version null a la vez → una 200 y la otra 409 version_conflict (bajo el bloqueo); queda una sola fila", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await ingreso("1000.00");
    const pedir = (monto: string) =>
      conQuien(
        R.celda.PUT,
        rutaCelda(m.X, "2026-11", mercado),
        { spaceId: m.X, period: "2026-11", categoryId: mercado },
        { amount: monto, version: null },
        "PUT",
      );
    const calentar = () =>
      Promise.all([plan(m.ana.sesion, "2026-11"), plan(m.beto.sesion, "2026-11")]);
    const [a, b] = await carrera(
      p,
      m,
      [pedir("100.00"), pedir("200.00")],
      { p0: m.ana.sesion, p1: m.beto.sesion },
      calentar,
    );
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    const perdedora = [a!, b!].find((r) => r.status === 409)!;
    expect((await cuerpo<ProblemaJ>(perdedora)).code).toBe("version_conflict");
    expect(await p.allocation.count({ where: { spaceId: m.X, categoryId: mercado } })).toBe(1);
    const ganadora = [a!, b!].find((r) => r.status === 200)!;
    const j = await cuerpo<FijadaJ>(ganadora);
    expect((await celdaSql(mercado, NOV))!.amountCents).toBe(
      BigInt(j.cell.amount.replace(".", "")),
    );
    expect(j.cell.version).toBe(1);
  });

  it("EN-29 [c35]: un choque forzado con el UNIQUE (category_id, period) (un Proxy sobre tx que no deja ver la celda) → un error que NO es de la API y se clasifica 500; no se traduce; la fila queda intacta", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await ingreso("1000.00");
    await fijarOk(mercado, "600.00", null);
    const antes = await huella(m.X);
    const actor: Actor = { profileId: m.ana.id, spaceId: m.X, rol: "owner" };
    // El `Proxy`: la lectura de la celda (`allocation.findFirst`) dice «no hay» aunque la fila exista, así que el INSERT
    // llega al índice. Acopla la prueba al uso de `findFirst` en esa lectura (plan.repo.ts).
    const sinLectura = (tx: Tx): Tx =>
      new Proxy(tx, {
        get(obj, k) {
          if (k !== "allocation") return Reflect.get(obj, k) as unknown;
          return new Proxy(obj.allocation, {
            get(a, kk) {
              if (kk === "findFirst" || kk === "findUnique") return () => Promise.resolve(null);
              return Reflect.get(a, kk) as unknown;
            },
          });
        },
      });
    const err = await fijarCelda(
      actor,
      "2026-11",
      mercado,
      { amount: 40_000n, version: null },
      {
        ahora: () => AHORA_APP,
        withSpaceLock: (a, s, fn) => withSpaceLock(a, s, (tx) => fn(sinLectura(tx)), p),
      },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ErrorApi);
    expect(esViolacionUnica(err, INDICE_CELDA)).toBe(true);
    expect(clasificar(err).codigo).toBe("internal");
    expect(await huella(m.X)).toBe(antes);
  });
});

describe("F5-05b EN-8 · el UPDATE lleva WHERE version", () => {
  it("EN-8 [c35]: con una lectura de la celda que va una versión atrás (Proxy), el UPDATE … WHERE version no encuentra la fila → un error que NO es de la API (500) y la celda queda intacta", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await ingreso("1000.00");
    await fijarOk(mercado, "600.00", null);
    await fijarOk(mercado, "500.00", 1); // la celda ya va en la version 2
    const antes = await huella(m.X);
    const actor: Actor = { profileId: m.ana.id, spaceId: m.X, rol: "owner" };
    // El `Proxy`: la lectura devuelve la fila con la versión de antes (1). Si el UPDATE no lleva `WHERE version`, escribiría igual.
    const lecturaVieja = (tx: Tx): Tx =>
      new Proxy(tx, {
        get(obj, k) {
          if (k !== "allocation") return Reflect.get(obj, k) as unknown;
          return new Proxy(obj.allocation, {
            get(a, kk) {
              if (kk !== "findFirst") return Reflect.get(a, kk) as unknown;
              return async (...args: Parameters<typeof obj.allocation.findFirst>) => {
                const fila = await obj.allocation.findFirst(...args);
                return fila ? { ...fila, version: fila.version - 1 } : null;
              };
            },
          });
        },
      });
    const err = await fijarCelda(
      actor,
      "2026-11",
      mercado,
      { amount: 55_000n, version: 1 },
      {
        ahora: () => AHORA_APP,
        withSpaceLock: (a, s, fn) => withSpaceLock(a, s, (tx) => fn(lecturaVieja(tx)), p),
      },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ErrorApi);
    expect(clasificar(err).codigo).toBe("internal");
    expect(await huella(m.X)).toBe(antes);
    expect((await celdaSql(mercado, NOV))!.amountCents).toBe(centavos(500));
  });
});

// ───────────────────────────── 4. mover entre categorías (E-43) ─────────────────────────────

describe("F5-05b E-43 · mover entre categorías (UC-19, RN-16, RN-18)", () => {
  it("UC-19 [c36]: con Gatos A(nov) 100 y Mercado A(nov) 600, mover 100 de Gatos a Mercado con las dos versiones → 200; PA y ΣD no cambian; dos auditorías allocation/update", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("1000.00");
    await fijarOk(mercado, "600.00", null);
    await fijarOk(gatos, "100.00", null);
    const paAntes = await refPA(m.X);
    const sumaDAntes = await refSumaD(m.X, NOV);
    const vistas = new Set((await auditorias(m.X)).map((a) => a.id));
    const j = await mueveOk(movimiento(gatos, mercado, "100.00", 1, 1));
    expect(j).toEqual({
      from: { categoryId: gatos, period: "2026-11", amount: "0.00", version: 2 },
      to: { categoryId: mercado, period: "2026-11", amount: "700.00", version: 2 },
    });
    expect(await refPA(m.X)).toBe(paAntes);
    expect(await refSumaD(m.X, NOV)).toBe(sumaDAntes);
    expect(await refD(m.X, gatos, NOV)).toBe(0n);
    expect(await refD(m.X, mercado, NOV)).toBe(centavos(700));
    const nuevas = (await auditorias(m.X)).filter((a) => !vistas.has(a.id));
    expect(nuevas).toHaveLength(2);
    const celdaGatos = (await celdaSql(gatos, NOV))!;
    const celdaMercado = (await celdaSql(mercado, NOV))!;
    expect(
      nuevas.map((a) => [a.entityId, a.action, JSON.stringify(a.changes), a.actorId]).sort(),
    ).toEqual(
      [
        [celdaGatos.id, "update", JSON.stringify({ amount_cents: ["10000", "0"] }), m.ana.id],
        [celdaMercado.id, "update", JSON.stringify({ amount_cents: ["60000", "70000"] }), m.ana.id],
      ].sort(),
    );
  });

  it("c37: con fromVersion null y sin celda se crea la de origen en −100; con toVersion null y sin celda se crea la de destino", async () => {
    m = await buildWorld(p);
    const { mercado, gatos, motos } = m.categorias;
    await ingreso("1000.00");
    await fijarOk(mercado, "600.00", null);
    const vistas = new Set((await auditorias(m.X)).map((a) => a.id));
    // Origen sin celda (Gatos), destino con celda (Mercado).
    const a = await mueveOk(movimiento(gatos, mercado, "100.00", null, 1));
    expect(a.from).toEqual({ categoryId: gatos, period: "2026-11", amount: "-100.00", version: 1 });
    expect(a.to).toEqual({ categoryId: mercado, period: "2026-11", amount: "700.00", version: 2 });
    expect(await refD(m.X, gatos, NOV)).toBe(centavos(-100));
    // Destino sin celda (Motos), origen con celda (Mercado).
    const b = await mueveOk(movimiento(mercado, motos, "50.00", 2, null));
    expect(b.from).toEqual({
      categoryId: mercado,
      period: "2026-11",
      amount: "650.00",
      version: 3,
    });
    expect(b.to).toEqual({ categoryId: motos, period: "2026-11", amount: "50.00", version: 1 });
    expect(await refPA(m.X)).toBe(centavos(400));
    const nuevas = (await auditorias(m.X)).filter((a) => !vistas.has(a.id));
    expect(resumen(nuevas)).toEqual(
      [
        `create ${JSON.stringify({ amount_cents: [null, "-10000"] })}`,
        `update ${JSON.stringify({ amount_cents: ["60000", "70000"] })}`,
        `update ${JSON.stringify({ amount_cents: ["70000", "65000"] })}`,
        `create ${JSON.stringify({ amount_cents: [null, "5000"] })}`,
      ].sort(),
    );
  });

  it("RN-18 [c38]: mover y dejar el origen con D < 0 → 200 y el origen queda overspent; con PA −150 también pasa (mover nunca responde insufficient_unassigned) y PA no cambia", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("1000.00");
    await fijarOk(gatos, "50.00", null);
    await mueveOk(movimiento(gatos, mercado, "100.00", 1, null));
    expect(await refD(m.X, gatos, NOV)).toBe(centavos(-50));
    const j = await planOk("2026-11");
    const g = j.groups.flatMap((x) => x.categories).find((c) => c.id === gatos)!;
    expect([g.available, g.status]).toEqual(["-50.00", "overspent"]);
    // Con PA negativo: ingreso 100 y otro de 150 que se anula; las celdas suman 250.
    m = await buildWorld(p);
    await ingreso("100.00");
    const anulable = await ingreso("150.00");
    await fijarOk(m.categorias.mercado, "100.00", null);
    await fijarOk(m.categorias.gatos, "150.00", null);
    expect((await anularMov(anulable.id, anulable.version)).status).toBe(200);
    expect(await refPA(m.X)).toBe(centavos(-150));
    const r = await mueveOk(movimiento(m.categorias.mercado, m.categorias.motos, "10.00", 1, null));
    expect(r.from.amount).toBe("90.00");
    expect(await refPA(m.X)).toBe(centavos(-150));
  });

  it("D8 [c39]: origen = destino → 400 con rule same_category; amount 0.00 o negativo → 400; categoría de Y o inventada → 422 invalid_reference con su field (idénticos); archivada → 409 resource_archived con su field; version vieja de cualquiera → 409; periodo futuro → 422; en todos, nada cambia", async () => {
    m = await buildWorld(p);
    const { mercado, gatos, ropa, hogar } = m.categorias;
    await ingreso("1000.00");
    await fijarOk(mercado, "600.00", null);
    await fijarOk(gatos, "100.00", null);
    await fijarOk(ropa, "50.00", null);
    expect((await archivarCategoria(ropa)).status).toBe(200);
    const vRopa = (await celdaSql(ropa, NOV))!.version;
    const antes = await huella(m.X);
    const pide = async (datos: unknown, periodo = "2026-11") => {
      const res = await mueve(m.ana.sesion, datos, periodo);
      return { status: res.status, texto: await res.text() };
    };
    const j = (t: string) => JSON.parse(t) as ProblemaJ;
    // Los problemas llevan el `requestId` de cada petición: «idénticos» es sin él.
    const sinId = (t: string) => ({ ...(JSON.parse(t) as object), requestId: undefined });

    const misma = await pide(movimiento(mercado, mercado, "10.00", 1, 1));
    expect(misma.status).toBe(400);
    expect(j(misma.texto)).toMatchObject({
      code: "invalid_request",
      errors: [{ field: "toCategoryId", rule: "same_category" }],
    });
    for (const monto of ["0.00", "-10.00", "0", "10,00"]) {
      const r = await pide(movimiento(gatos, mercado, monto, 1, 1));
      expect([r.status, j(r.texto).code], monto).toEqual([400, "invalid_request"]);
    }
    const extra = await pide({ ...movimiento(gatos, mercado, "10.00", 1, 1), period: "2026-11" });
    expect(extra.status).toBe(400);
    const sinVersion = await pide({
      fromCategoryId: gatos,
      toCategoryId: mercado,
      amount: "10.00",
      fromVersion: 1,
    });
    expect(sinVersion.status).toBe(400);

    const ajenaTo = await pide(movimiento(gatos, hogar, "10.00", 1, null));
    const inventadaTo = await pide(movimiento(gatos, randomUUID(), "10.00", 1, null));
    expect(ajenaTo.status).toBe(422);
    expect(j(ajenaTo.texto)).toMatchObject({ code: "invalid_reference", field: "toCategoryId" });
    expect(sinId(ajenaTo.texto)).toEqual(sinId(inventadaTo.texto));
    const ajenaFrom = await pide(movimiento(hogar, gatos, "10.00", null, 1));
    const inventadaFrom = await pide(movimiento(randomUUID(), gatos, "10.00", null, 1));
    expect(j(ajenaFrom.texto)).toMatchObject({
      code: "invalid_reference",
      field: "fromCategoryId",
    });
    expect(sinId(ajenaFrom.texto)).toEqual(sinId(inventadaFrom.texto));

    const archivadaTo = await pide(movimiento(gatos, ropa, "10.00", 1, vRopa));
    expect(archivadaTo.status).toBe(409);
    expect(j(archivadaTo.texto)).toMatchObject({
      code: "resource_archived",
      field: "toCategoryId",
    });
    const archivadaFrom = await pide(movimiento(ropa, gatos, "10.00", vRopa, 1));
    expect(j(archivadaFrom.texto)).toMatchObject({
      code: "resource_archived",
      field: "fromCategoryId",
    });

    for (const datos of [
      movimiento(gatos, mercado, "10.00", 9, 1),
      movimiento(gatos, mercado, "10.00", 1, 9),
      movimiento(gatos, mercado, "10.00", null, 1),
      movimiento(gatos, mercado, "10.00", 1, null),
    ]) {
      const r = await pide(datos);
      expect([r.status, j(r.texto).code], JSON.stringify(datos)).toEqual([409, "version_conflict"]);
    }
    const futuro = await pide(movimiento(gatos, mercado, "10.00", 1, 1), "2026-12");
    expect([futuro.status, j(futuro.texto).code]).toEqual([422, "period_out_of_range"]);
    const malPeriodo = await pide(movimiento(gatos, mercado, "10.00", 1, 1), "2026-13");
    expect([malPeriodo.status, j(malPeriodo.texto).errors?.[0]?.field]).toEqual([400, "period"]);
    expect(await huella(m.X)).toBe(antes);
  });

  it("A-1 [c40]: con el destino en MAX − 50 (armado por SQL), mover 1.00 → 422 amount_out_of_range con field toCategoryId; con el origen en −MAX + 50 → field fromCategoryId", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    // SQL: una celda en ±MAX no se alcanza por la API (E-42 pide PA y A-1 corta en MAX): se inserta como `moneo_app`.
    await asignacion(p, m.X, m.ana, mercado, NOV, MAX - 50n);
    await asignacion(p, m.X, m.ana, gatos, OCT, -MAX + 50n);
    const antes = await huella(m.X);
    const destino = await mueve(m.ana.sesion, movimiento(gatos, mercado, "1.00", null, 1));
    expect(destino.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(destino)).toMatchObject({
      code: "amount_out_of_range",
      field: "toCategoryId",
    });
    const origen = await mueve(
      m.ana.sesion,
      movimiento(gatos, mercado, "1.00", 1, null),
      "2026-10",
    );
    expect(origen.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(origen)).toMatchObject({
      code: "amount_out_of_range",
      field: "fromCategoryId",
    });
    expect(await huella(m.X)).toBe(antes);
    // Llegar exacto a ±MAX sí se acepta.
    const exacto = await mueveOk(movimiento(gatos, mercado, "0.50", null, 1));
    expect(exacto.to.amount).toBe(formatCents(MAX));
  });

  it("T-3 [c39]: sin sesión 401; sin espacio o de otro espacio 404 canónico", async () => {
    m = await buildWorld(p);
    const datos = movimiento(m.categorias.gatos, m.categorias.mercado, "10.00", null, null);
    expect((await mueve(null, datos)).status).toBe(401);
    for (const quien of [m.dani.sesion, m.carla.sesion]) {
      const res = await mueve(quien, datos);
      expect([res.status, await res.text()]).toEqual([404, CUERPO_404]);
    }
  });
});

// ───────────────────────────── 46b · orden de E-41 = orden de E-32 ─────────────────────────────

describe("F5-05b E-41 · orden de las categorías (c46b, P1)", () => {
  it("D7c [c46b]: en X se crean por E-33 «Óptica» y «Zapatos» en el mismo grupo; el orden de ese grupo en E-41 (periodo actual) es exactamente el de E-32", async () => {
    m = await buildWorld(p);
    await nuevaCategoria("Zapatos", "needs");
    await nuevaCategoria("Óptica", "needs");
    await nuevaCategoria("árbol", "needs");
    const e32 = await llamar(m.ana.sesion, R.categorias.GET, "GET", `${B(m.X)}/categories`, {
      spaceId: m.X,
    });
    const lista = (await cuerpo<{ categories: { name: string; group: string }[] }>(e32)).categories;
    const ordenE32 = lista.filter((c) => c.group === "needs").map((c) => c.name);
    const j = await planOk("2026-11");
    const ordenE41 = j.groups.find((g) => g.group === "needs")!.categories.map((c) => c.name);
    expect(ordenE41).toEqual(ordenE32);
    expect(ordenE41).toEqual(
      expect.arrayContaining(["Mercado", "Gatos", "Óptica", "Zapatos", "árbol"]),
    );
  });
});

// ───────────────────────────── T-3 de E-42 y E-43 ─────────────────────────────

const registro = RUTAS as unknown as Record<string, DefinicionRuta | undefined>;

describe("F5-05b T-3 de E-42 y E-43", () => {
  it("T-3: E-42 y E-43 están en el registro con método, ruta, perfil member, errores propios y salida 200; maxDuration 25", () => {
    expect(registro["E-42"]).toMatchObject({
      id: "E-42",
      method: "PUT",
      path: "/api/v1/spaces/:spaceId/plan/:period/allocations/:categoryId",
      access: "member",
    });
    expect([...(registro["E-42"]?.errors ?? [])].sort()).toEqual([
      "insufficient_unassigned",
      "invalid_request",
      "period_out_of_range",
      "resource_archived",
      "version_conflict",
    ]);
    expect(Object.keys(registro["E-42"]?.output ?? {})).toEqual(["200"]);
    expect(registro["E-43"]).toMatchObject({
      id: "E-43",
      method: "POST",
      path: "/api/v1/spaces/:spaceId/plan/:period/allocation-moves",
      access: "member",
    });
    expect([...(registro["E-43"]?.errors ?? [])].sort()).toEqual([
      "amount_out_of_range",
      "invalid_reference",
      "invalid_request",
      "period_out_of_range",
      "resource_archived",
      "version_conflict",
    ]);
    expect(Object.keys(registro["E-43"]?.output ?? {})).toEqual(["200"]);
    expect(R.celda.maxDuration).toBe(25);
    expect(R.mover.maxDuration).toBe(25);
  });

  it("T-3: openapi.json publica E-42 (PUT) y E-43 (POST) con sus parámetros de ruta y los códigos 200, 400, 401, 404, 409 y 422", () => {
    const doc = JSON.parse(readFileSync("openapi.json", "utf8")) as {
      paths: Record<
        string,
        Record<
          string,
          {
            operationId?: string;
            parameters?: { name: string; in: string }[];
            responses?: Record<string, unknown>;
          }
        >
      >;
    };
    const put = doc.paths["/api/v1/spaces/{spaceId}/plan/{period}/allocations/{categoryId}"]?.put;
    expect(put?.operationId).toBe("E-42");
    expect(
      (put?.parameters ?? [])
        .filter((x) => x.in === "path")
        .map((x) => x.name)
        .sort(),
    ).toEqual(["categoryId", "period", "spaceId"]);
    expect(Object.keys(put?.responses ?? {})).toEqual(
      expect.arrayContaining(["200", "400", "401", "404", "409", "422"]),
    );
    const post = doc.paths["/api/v1/spaces/{spaceId}/plan/{period}/allocation-moves"]?.post;
    expect(post?.operationId).toBe("E-43");
    expect(
      (post?.parameters ?? [])
        .filter((x) => x.in === "path")
        .map((x) => x.name)
        .sort(),
    ).toEqual(["period", "spaceId"]);
    expect(Object.keys(post?.responses ?? {})).toEqual(
      expect.arrayContaining(["200", "400", "401", "404", "409", "422"]),
    );
  });
});
