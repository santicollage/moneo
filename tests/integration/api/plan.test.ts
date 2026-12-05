/**
 * F5-05a · E-41 (leer el plan) y `status` de `categoryAfter` por su route.ts de verdad (manejar + withPolicy + servicio +
 * repositorio) contra Postgres real como `moneo_app`. Casos 5 a 22 de `Claude outputs/F5-05a/casos.md` (los 1 a 4 son del
 * dominio: `src/domain/plan/estado.test.ts`; el 18, `tests/politicas/categorias.test.ts`). Cada título lleva su origen y
 * su número de caso: `RN-04 [c5] …`.
 *
 * Reloj de la app fijado en 2026-11-20 (Bogotá); se suelta en `afterEach`. Ingresos, gastos, reembolsos y anulaciones se
 * crean por la API (E-29, E-31); las categorías nuevas por E-33 y se archivan por E-35. Las ASIGNACIONES van por SQL
 * (`asignacion()` de `_mundo.ts`) porque E-42 llega en F5-05b: cada una lleva su comentario. PA, D y saldos se comprueban
 * también con el SQL de referencia escrito AQUÍ (nunca con `disponibleCategoria` ni con la respuesta sola).
 * La sesión es un doble (`fijarVerificador`); la membresía, el bloqueo y los índices son reales.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { withSpaceRead } from "@/server/shared/db/locks";
import { CUERPO_404 } from "@/server/shared/http/problem";
import { fijarReloj } from "@/server/shared/reloj";
import { leerPlan } from "@/server/plan/plan.service";
import { planDelPeriodo, type EntradaPlan } from "@/domain/plan/plan";
import { RUTAS, type DefinicionRuta } from "@/contracts/shared/routes";
import { formatCents } from "@/contracts/shared/money";
import { asignacion, buildWorld, clientePrueba, nuevaPersona, URL_APP, type Mundo } from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");
const CABECERA = ["Idempotency", "Key"].join("-");
/** El reloj de la app: 2026-11-20 12:00 en Bogotá. */
const AHORA_APP = new Date("2026-11-20T17:00:00.000Z");
const HOY = "2026-11-20";

const SEP = "2026-09-01";
const OCT = "2026-10-01";
const NOV = "2026-11-01";

const URL_DUENO = process.env.TEST_OWNER_DATABASE_URL;
if (!URL_DUENO) throw new Error("Falta TEST_OWNER_DATABASE_URL (README, «Pruebas de la base»).");

type Args = { params?: Promise<Record<string, string>> };
type Ruta = (peticion: Request, args?: Args) => Promise<Response>;
type Rutas = {
  plan: { GET: Ruta; maxDuration: number };
  movimientos: { POST: Ruta };
  movimiento: { PATCH: Ruta };
  anular: { POST: Ruta };
  categorias: { POST: Ruta };
  archivar: { POST: Ruta };
  espacios: { POST: Ruta };
  cuentas: { POST: Ruta };
  archivarCuenta: { POST: Ruta };
  ajustar: { POST: Ruta };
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
    movimientos: await import(`${base}/movements/route`),
    movimiento: await import(`${base}/movements/[movementId]/route`),
    anular: await import(`${base}/movements/[movementId]/void/route`),
    categorias: await import(`${base}/categories/route`),
    archivar: await import(`${base}/categories/[categoryId]/archive/route`),
    espacios: await import("@/app/api/v1/spaces/route"),
    cuentas: await import(`${base}/accounts/route`),
    archivarCuenta: await import(`${base}/accounts/[accountId]/archive/route`),
    ajustar: await import(`${base}/accounts/[accountId]/balance-adjustments/route`),
  };
  p = clientePrueba();
  dueno = new pg.Pool({ connectionString: URL_DUENO, max: 1 });
  // Calienta el pool de la app (R84: la primera conexión de un archivo a veces tarda más que el plazo de 5 s).
  m = await buildWorld(p);
  await plan(m.ana.sesion, "2026-11");
  await dueno.query("SELECT 1"); // también la conexión del dueño (R84)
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

type CategoriaJ = {
  id: string;
  name: string;
  archived: boolean;
  carryover: string;
  allocated: string;
  spent: string;
  available: string;
  funds: string;
  status: string;
  allocationVersion: number | null;
};
type GrupoJ = {
  group: string;
  allocated: string;
  spent: string;
  available: string;
  categories: CategoriaJ[];
};
type PlanJ = {
  period: string;
  today: string;
  isCurrent: boolean;
  unassigned: string;
  overspentCount: number;
  consistency: { totalBalance: string; unassignedPlusAvailable: string; difference: string } | null;
  setup: {
    members: number;
    accounts: number;
    categories: number;
    hasIncome: boolean;
    hasAllocations: boolean;
  } | null;
  groups: GrupoJ[];
};
type ProblemaJ = { code: string; status: number; errors?: { field: string; rule: string }[] };
type CategoryAfterJ = { categoryId: string; period: string; available: string; status: string };
type MovJ = { id: string; version: number };

const cuerpo = async <T>(res: Response) => (await res.json()) as T;
const centavos = (pesos: number) => BigInt(Math.round(pesos * 100));
const dinero = (pesos: number) => formatCents(centavos(pesos));
/** `"-30.00"` → `-3000n`. */
const aCentavos = (s: string): bigint => {
  const neg = s.startsWith("-");
  const [e = "0", d = "00"] = (neg ? s.slice(1) : s).split(".");
  const v = BigInt(e) * 100n + BigInt(d);
  return neg ? -v : v;
};

function llamar(
  s: Quien,
  handler: Ruta,
  metodo: "GET" | "POST" | "PATCH",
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
async function planOk(period: string, spaceId = m.X, quien: Quien = m.ana.sesion): Promise<PlanJ> {
  const res = await plan(quien, period, spaceId);
  expect(res.status, `E-41 de ${period}`).toBe(200);
  return cuerpo<PlanJ>(res);
}
/** E-29 por la API. */
const crearMov = (s: Quien, datos: unknown, X = m.X) =>
  llamar(s, R.movimientos.POST, "POST", `${B(X)}/movements`, { spaceId: X }, datos, {
    [CABECERA]: randomUUID(),
  });
async function nuevo(datos: unknown, quien: Quien = m.ana.sesion, X = m.X) {
  const res = await crearMov(quien, datos, X);
  expect(res.status, JSON.stringify(datos)).toBe(201);
  return cuerpo<{ movement: MovJ; categoryAfter?: CategoryAfterJ }>(res);
}
/** E-30 y E-31. */
const editar = (s: Quien, id: string, datos: unknown) =>
  llamar(
    s,
    R.movimiento.PATCH,
    "PATCH",
    `${B(m.X)}/movements/${id}`,
    { spaceId: m.X, movementId: id },
    datos,
  );
const anular = (s: Quien, id: string, version: number) =>
  llamar(
    s,
    R.anular.POST,
    "POST",
    `${B(m.X)}/movements/${id}/void`,
    { spaceId: m.X, movementId: id },
    { version },
  );
/** E-33 y E-35. */
async function nuevaCategoria(name: string, group: string, X = m.X): Promise<string> {
  const res = await llamar(
    m.ana.sesion,
    R.categorias.POST,
    "POST",
    `${B(X)}/categories`,
    { spaceId: X },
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

const gasto = (
  categoryId: string,
  monto: string,
  fecha: string,
  c: Record<string, unknown> = {},
) => ({
  kind: "expense",
  amount: monto,
  accountId: m.cuentas.nequiAna,
  categoryId,
  occurredOn: fecha,
  ...c,
});
const ingreso = (monto: string, fecha: string, c: Record<string, unknown> = {}) => ({
  kind: "income",
  amount: monto,
  accountId: m.cuentas.conjunta,
  occurredOn: fecha,
  ...c,
});

const categoria = (j: PlanJ, id: string): CategoriaJ => {
  const c = j.groups.flatMap((g) => g.categories).find((x) => x.id === id);
  if (!c) throw new Error(`la categoría ${id} no está en el plan de ${j.period}`);
  return c;
};
const grupo = (j: PlanJ, nombre: string): GrupoJ => {
  const g = j.groups.find((x) => x.group === nombre);
  if (!g) throw new Error(`el grupo ${nombre} no está`);
  return g;
};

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
/** D(c, p): `siguiente` es el primer día del mes que sigue a `periodo`. */
async function refD(
  spaceId: string,
  cat: string,
  periodo: string,
  siguiente: string,
): Promise<bigint> {
  const [f] = await p.$queryRaw<{ d: bigint }[]>`
    SELECT ((SELECT COALESCE(SUM(a.amount_cents), 0) FROM allocation a
              WHERE a.space_id = ${spaceId}::uuid AND a.category_id = ${cat}::uuid AND a.period <= ${periodo}::date)
          - (SELECT COALESCE(SUM(CASE WHEN m.kind = 'expense' THEN m.amount_cents ELSE -m.amount_cents END), 0)
               FROM movement m
              WHERE m.space_id = ${spaceId}::uuid AND m.category_id = ${cat}::uuid
                AND m.kind IN ('expense', 'refund') AND m.voided_at IS NULL AND m.occurred_on < ${siguiente}::date
                AND m.account_id NOT IN (SELECT id FROM account WHERE deleted_at IS NOT NULL)
                AND COALESCE(m.counter_account_id, m.account_id)
                    NOT IN (SELECT id FROM account WHERE deleted_at IS NOT NULL)))::bigint AS d`;
  return f!.d;
}
const SIGUIENTE: Record<string, string> = {
  [SEP]: OCT,
  [OCT]: NOV,
  [NOV]: "2026-12-01",
};
const dRef = (spaceId: string, cat: string, periodo: string) =>
  refD(spaceId, cat, periodo, SIGUIENTE[periodo] ?? "2099-01-01");
/** Saldo total de las cuentas activas (no archivadas ni borradas): saldo inicial + patas, escrito aquí. */
async function refSaldoTotal(spaceId: string): Promise<bigint> {
  const [f] = await p.$queryRaw<{ s: bigint }[]>`
    SELECT ((SELECT COALESCE(SUM(opening_balance_cents), 0) FROM account
              WHERE space_id = ${spaceId}::uuid AND deleted_at IS NULL AND archived_at IS NULL)
          + (SELECT COALESCE(SUM(CASE WHEN m.kind = 'transfer' OR m.direction = 'outflow'
                                      THEN -m.amount_cents ELSE m.amount_cents END), 0)
               FROM movement m JOIN account a ON a.id = m.account_id
              WHERE m.space_id = ${spaceId}::uuid AND m.voided_at IS NULL
                AND a.deleted_at IS NULL AND a.archived_at IS NULL)
          + (SELECT COALESCE(SUM(m.amount_cents), 0)
               FROM movement m JOIN account a ON a.id = m.counter_account_id
              WHERE m.space_id = ${spaceId}::uuid AND m.voided_at IS NULL
                AND a.deleted_at IS NULL AND a.archived_at IS NULL))::bigint AS s`;
  return f!.s;
}

/** Todo lo que una lectura podría tocar, para comprobar «no cambió nada». */
async function huella(spaceId: string): Promise<string> {
  const filas = await p.$queryRaw<{ t: string; n: bigint }[]>`
    SELECT 'category' AS t, count(*) AS n FROM category WHERE space_id = ${spaceId}::uuid
    UNION ALL SELECT 'allocation', count(*) FROM allocation WHERE space_id = ${spaceId}::uuid
    UNION ALL SELECT 'movement', count(*) FROM movement WHERE space_id = ${spaceId}::uuid
    UNION ALL SELECT 'audit', count(*) FROM audit_event WHERE space_id = ${spaceId}::uuid
    UNION ALL SELECT 'account', count(*) FROM account WHERE space_id = ${spaceId}::uuid`;
  return JSON.stringify(filas.map((f) => [f.t, f.n.toString()]));
}

/** El historial del caso 12 por la API: Viajes y Cine con A y G en septiembre, archivadas en noviembre por E-35. */
async function historiaDel12(): Promise<{ viajes: string; cine: string }> {
  m = await buildWorld(p);
  const viajes = await nuevaCategoria("Viajes", "wants");
  const cine = await nuevaCategoria("Cine", "wants");
  await nuevo(ingreso("1000.00", "2026-09-01"));
  await asignacion(p, m.X, m.ana, viajes, SEP, centavos(100)); // SQL: E-42 llega en F5-05b
  await asignacion(p, m.X, m.ana, cine, SEP, centavos(100)); // SQL
  await nuevo(gasto(viajes, "100.00", "2026-09-10"));
  await nuevo(gasto(cine, "30.00", "2026-09-11"));
  expect((await archivarCategoria(viajes)).status).toBe(200);
  expect((await archivarCategoria(cine)).status).toBe(200);
  return { viajes, cine };
}

// ───────────────────────────── 2. leer el plan (E-41) ─────────────────────────────

describe("F5-05a E-41 · cifras de RN-04, RN-03, RN-17, RN-18", () => {
  it("RN-04 [c5]: Mercado A(oct) 600, G(oct) 450, A(nov) 600 → nov carryover 150 / available 750; oct carryover 0 / available 150; Gatos −30 en oct y 70 en nov", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await nuevo(ingreso("5000.00", "2026-10-01"));
    // Asignaciones por SQL (E-42 llega en F5-05b).
    await asignacion(p, m.X, m.ana, mercado, OCT, centavos(600));
    await asignacion(p, m.X, m.ana, mercado, NOV, centavos(600));
    await asignacion(p, m.X, m.ana, gatos, OCT, centavos(100));
    await asignacion(p, m.X, m.ana, gatos, NOV, centavos(100));
    await nuevo(gasto(mercado, "450.00", "2026-10-12"));
    await nuevo(gasto(gatos, "130.00", "2026-10-20"));

    const nov = await planOk("2026-11");
    expect(categoria(nov, mercado)).toEqual({
      id: mercado,
      name: "Mercado",
      archived: false,
      carryover: "150.00",
      allocated: "600.00",
      spent: "0.00",
      available: "750.00",
      funds: "750.00",
      status: "normal",
      allocationVersion: 1,
    });
    expect(categoria(nov, gatos)).toMatchObject({
      carryover: "-30.00",
      allocated: "100.00",
      spent: "0.00",
      available: "70.00",
      funds: "70.00",
      status: "normal",
    });
    const oct = await planOk("2026-10");
    expect(categoria(oct, mercado)).toMatchObject({
      carryover: "0.00",
      allocated: "600.00",
      spent: "450.00",
      available: "150.00",
      funds: "600.00",
      status: "normal",
    });
    expect(categoria(oct, gatos)).toMatchObject({
      carryover: "0.00",
      spent: "130.00",
      available: "-30.00",
      status: "overspent",
    });
    expect(oct.overspentCount).toBe(1);
    expect(nov.overspentCount).toBe(0);
    // El SQL de referencia, no solo la respuesta.
    expect(await dRef(m.X, mercado, OCT)).toBe(centavos(150));
    expect(await dRef(m.X, mercado, NOV)).toBe(centavos(750));
    expect(await dRef(m.X, gatos, OCT)).toBe(centavos(-30));
    expect(await dRef(m.X, gatos, NOV)).toBe(centavos(70));
  });

  it("RN-04 [c6]: con D(Mercado, oct) 150, una A(nov) de −150 deja D(nov) 0 (no_funds) y PA sube 150 frente al estado sin esa celda", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await nuevo(ingreso("1000.00", "2026-10-01"));
    await asignacion(p, m.X, m.ana, mercado, OCT, centavos(600)); // SQL: E-42 llega en F5-05b
    await nuevo(gasto(mercado, "450.00", "2026-10-12"));
    const antes = await refPA(m.X);
    expect(antes).toBe(centavos(400));
    await asignacion(p, m.X, m.ana, mercado, NOV, centavos(-150)); // SQL: celda negativa (RN-04)
    expect(await refPA(m.X)).toBe(antes + centavos(150));
    const j = await planOk("2026-11");
    expect(j.unassigned).toBe("550.00");
    expect(categoria(j, mercado)).toMatchObject({
      carryover: "150.00",
      allocated: "-150.00",
      available: "0.00",
      funds: "0.00",
      status: "no_funds",
    });
    expect(await dRef(m.X, mercado, NOV)).toBe(0n);
  });

  it("RN-03 [c7] [decide D7d]: 1.000 de ingreso y 600 asignados en oct → PA 400; con 1.000 más y 1.200 asignados en nov → PA 200, y unassigned es el mismo en oct y en nov", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await nuevo(ingreso("1000.00", "2026-10-05"));
    await asignacion(p, m.X, m.ana, mercado, OCT, centavos(600)); // SQL
    expect(await refPA(m.X)).toBe(centavos(400));
    expect((await planOk("2026-10")).unassigned).toBe("400.00");
    await nuevo(ingreso("1000.00", "2026-11-05"));
    await asignacion(p, m.X, m.ana, mercado, NOV, centavos(1200)); // SQL
    expect(await refPA(m.X)).toBe(centavos(200));
    const oct = await planOk("2026-10");
    const nov = await planOk("2026-11");
    expect([oct.unassigned, nov.unassigned]).toEqual(["200.00", "200.00"]);
  });

  it("RN-17 [c8]: con PA 50, anular por E-31 un ingreso de 200 → unassigned -150.00 (con su signo)", async () => {
    m = await buildWorld(p);
    await nuevo(ingreso("100.00", "2026-11-02"));
    const grande = await nuevo(ingreso("200.00", "2026-11-03"));
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOV, centavos(250)); // SQL
    expect(await refPA(m.X)).toBe(centavos(50));
    expect((await planOk("2026-11")).unassigned).toBe("50.00");
    expect((await anular(m.ana.sesion, grande.movement.id, 1)).status).toBe(200);
    expect(await refPA(m.X)).toBe(centavos(-150));
    expect((await planOk("2026-11")).unassigned).toBe("-150.00");
  });

  it("RN-18 [c9]: con D(Mercado) 50, un gasto de 80 por E-29 → available -30.00, overspent y overspentCount +1 frente a la lectura anterior", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await nuevo(ingreso("1000.00", "2026-11-02"));
    await asignacion(p, m.X, m.ana, mercado, NOV, centavos(50)); // SQL
    const antes = await planOk("2026-11");
    expect(categoria(antes, mercado)).toMatchObject({ available: "50.00", status: "normal" });
    const creado = await nuevo(gasto(mercado, "80.00", "2026-11-10"));
    expect(creado.categoryAfter).toMatchObject({ available: "-30.00", status: "overspent" });
    const despues = await planOk("2026-11");
    expect(categoria(despues, mercado)).toMatchObject({ available: "-30.00", status: "overspent" });
    expect(despues.overspentCount).toBe(antes.overspentCount + 1);
    expect(await dRef(m.X, mercado, NOV)).toBe(centavos(-30));
  });

  it("UC-20 [c10]: «Arriendo» con A 1.400 y G 1.400 → fully_spent; Mercado con A 600 y G 480 → threshold, y con G 479 → normal", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    const arriendo = await nuevaCategoria("Arriendo", "needs");
    await nuevo(ingreso("3000.00", "2026-11-02"));
    await asignacion(p, m.X, m.ana, arriendo, NOV, centavos(1400)); // SQL
    await asignacion(p, m.X, m.ana, mercado, NOV, centavos(600)); // SQL
    await nuevo(gasto(arriendo, "1400.00", "2026-11-05"));
    await nuevo(gasto(mercado, "479.00", "2026-11-06"));
    let j = await planOk("2026-11");
    expect(categoria(j, arriendo)).toMatchObject({
      allocated: "1400.00",
      spent: "1400.00",
      available: "0.00",
      status: "fully_spent",
    });
    expect(categoria(j, mercado)).toMatchObject({
      spent: "479.00",
      available: "121.00",
      status: "normal",
    });
    await nuevo(gasto(mercado, "1.00", "2026-11-07"));
    j = await planOk("2026-11");
    expect(categoria(j, mercado)).toMatchObject({
      spent: "480.00",
      available: "120.00",
      status: "threshold",
    });
  });
});

describe("F5-05a E-41 · grupos, archivadas y activas", () => {
  it("D7c [c11]: siempre los 4 grupos en el orden fijo; las categorías por name_key; las sumas de cada grupo son las de sus categorías", async () => {
    m = await buildWorld(p);
    const { mercado, gatos, motos } = m.categorias;
    const ahorro = await nuevaCategoria("Ahorro", "savings");
    await nuevo(ingreso("2000.00", "2026-11-02"));
    await asignacion(p, m.X, m.ana, mercado, NOV, centavos(600)); // SQL
    await asignacion(p, m.X, m.ana, gatos, NOV, centavos(100)); // SQL
    await asignacion(p, m.X, m.ana, motos, NOV, centavos(50)); // SQL
    await asignacion(p, m.X, m.ana, ahorro, NOV, centavos(30)); // SQL
    await nuevo(gasto(mercado, "100.00", "2026-11-03"));
    await nuevo(gasto(motos, "20.00", "2026-11-04"));
    const j = await planOk("2026-11");
    expect(j.groups.map((g) => g.group)).toEqual(["needs", "wants", "savings", "investment"]);
    expect(grupo(j, "needs").categories.map((c) => c.name)).toEqual(["Gatos", "Mercado"]);
    expect(grupo(j, "wants").categories.map((c) => c.name)).toEqual(["Motos", "Ropa"]);
    expect(grupo(j, "savings").categories.map((c) => c.name)).toEqual(["Ahorro"]);
    expect(grupo(j, "investment")).toEqual({
      group: "investment",
      allocated: "0.00",
      spent: "0.00",
      available: "0.00",
      categories: [],
    });
    expect(grupo(j, "needs")).toMatchObject({
      allocated: "700.00",
      spent: "100.00",
      available: "600.00",
    });
    expect(grupo(j, "wants")).toMatchObject({
      allocated: "50.00",
      spent: "20.00",
      available: "30.00",
    });
    expect(grupo(j, "savings")).toMatchObject({
      allocated: "30.00",
      spent: "0.00",
      available: "30.00",
    });
  });

  it("D7c [c11]: un espacio nuevo sin categorías (E-11 con []) → 4 grupos vacíos con sumas 0.00 y unassigned 0.00", async () => {
    const persona = await nuevaPersona(p, "Nuria");
    const res = await llamar(
      persona.sesion,
      R.espacios.POST,
      "POST",
      "/api/v1/spaces",
      {},
      { name: "Casa N", seedCategories: [] },
    );
    expect(res.status).toBe(201);
    const { spaceId } = await cuerpo<{ spaceId: string }>(res);
    const j = await planOk("2026-11", spaceId, persona.sesion);
    expect(j.unassigned).toBe("0.00");
    expect(j.overspentCount).toBe(0);
    expect(j.groups).toEqual(
      ["needs", "wants", "savings", "investment"].map((g) => ({
        group: g,
        allocated: "0.00",
        spent: "0.00",
        available: "0.00",
        categories: [],
      })),
    );
  });

  it("EN-12 [c12]: Viajes y Cine archivadas en nov → sep las dos; oct solo Cine (D 70); nov Cine con A −70 y D 0; las sumas de cada grupo cuadran en los tres periodos", async () => {
    const { viajes, cine } = await historiaDel12();
    // Viajes no deja asignación al archivarse; Cine deja −70 en noviembre (SQL de referencia).
    const celdas = await p.allocation.findMany({
      where: { categoryId: { in: [viajes, cine] }, period: new Date(NOV) },
    });
    expect(celdas.map((c) => [c.categoryId, c.amountCents])).toEqual([[cine, centavos(-70)]]);

    const sep = await planOk("2026-09");
    const wantsSep = grupo(sep, "wants");
    expect(wantsSep.categories.map((c) => c.name)).toEqual(["Cine", "Motos", "Ropa", "Viajes"]);
    expect(categoria(sep, viajes)).toMatchObject({
      archived: true,
      allocated: "100.00",
      spent: "100.00",
      available: "0.00",
    });
    expect(categoria(sep, cine)).toMatchObject({
      archived: true,
      allocated: "100.00",
      spent: "30.00",
      available: "70.00",
    });
    expect(wantsSep).toMatchObject({ allocated: "200.00", spent: "130.00", available: "70.00" });

    const oct = await planOk("2026-10");
    expect(grupo(oct, "wants").categories.map((c) => c.name)).toEqual(["Cine", "Motos", "Ropa"]);
    expect(categoria(oct, cine)).toMatchObject({
      archived: true,
      carryover: "70.00",
      allocated: "0.00",
      spent: "0.00",
      available: "70.00",
      funds: "70.00",
    });
    expect(grupo(oct, "wants")).toMatchObject({
      allocated: "0.00",
      spent: "0.00",
      available: "70.00",
    });

    const nov = await planOk("2026-11");
    expect(grupo(nov, "wants").categories.map((c) => c.name)).toEqual(["Cine", "Motos", "Ropa"]);
    expect(categoria(nov, cine)).toMatchObject({
      carryover: "70.00",
      allocated: "-70.00",
      spent: "0.00",
      available: "0.00",
      status: "no_funds",
      allocationVersion: 1,
    });
    expect(grupo(nov, "wants")).toMatchObject({
      allocated: "-70.00",
      spent: "0.00",
      available: "0.00",
    });
    expect(await dRef(m.X, cine, OCT)).toBe(centavos(70));
    expect(await dRef(m.X, viajes, OCT)).toBe(0n);
  });

  it("EN-12 [c12] y D7e: una archivada con D < 0 en un periodo pasado se muestra y entra en overspentCount", async () => {
    m = await buildWorld(p);
    const sobregiro = await nuevaCategoria("Sobregiro", "wants");
    await nuevo(ingreso("1000.00", "2026-09-01"));
    await nuevo(gasto(sobregiro, "40.00", "2026-09-10")); // D(sep) = −40 sin asignación
    // Estado que la API no produce (archivar con D < 0 la rechaza: negative_available): SQL como `postgres`.
    await dueno.query("UPDATE category SET archived_at = now() WHERE id = $1", [sobregiro]);
    const j = await planOk("2026-09");
    expect(categoria(j, sobregiro)).toMatchObject({
      archived: true,
      available: "-40.00",
      status: "overspent",
    });
    expect(j.overspentCount).toBe(1);
  });

  it("D7a [c13]: una categoría creada en la prueba aparece en E-41 de 2026-01 con todo en 0 y allocationVersion null", async () => {
    m = await buildWorld(p);
    const salud = await nuevaCategoria("Salud", "needs");
    const j = await planOk("2026-01");
    expect(j.isCurrent).toBe(false);
    expect(categoria(j, salud)).toEqual({
      id: salud,
      name: "Salud",
      archived: false,
      carryover: "0.00",
      allocated: "0.00",
      spent: "0.00",
      available: "0.00",
      funds: "0.00",
      status: "no_funds",
      allocationVersion: null,
    });
  });
});

describe("F5-05a E-41 · P-3, setup y periodo", () => {
  it("P-3 [c14]: en el mes actual consistency cuadra (difference 0.00); en un mes pasado consistency y setup son null", async () => {
    m = await buildWorld(p);
    await nuevo(ingreso("1000.00", "2026-11-02"));
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOV, centavos(600)); // SQL
    await nuevo(gasto(m.categorias.mercado, "100.00", "2026-11-03"));
    const j = await planOk("2026-11");
    expect(j.isCurrent).toBe(true);
    expect(j.today).toBe(HOY);
    expect(j.consistency).toEqual({
      totalBalance: "900.00",
      unassignedPlusAvailable: "900.00",
      difference: "0.00",
    });
    expect(await refSaldoTotal(m.X)).toBe(centavos(900));
    expect(await refPA(m.X)).toBe(centavos(400));
    const pasado = await planOk("2026-10");
    expect(pasado.isCurrent).toBe(false);
    expect(pasado.consistency).toBeNull();
    expect(pasado.setup).toBeNull();
  });

  it("RN-06 / P-3 [c14]: un ajuste de saldo por E-25 entra en E (PA sube 100) y consistency sigue en 0.00", async () => {
    m = await buildWorld(p);
    await nuevo(ingreso("1000.00", "2026-11-02"));
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOV, centavos(600)); // SQL
    await nuevo(gasto(m.categorias.mercado, "100.00", "2026-11-03"));
    expect((await planOk("2026-11")).unassigned).toBe("400.00");
    // Nequi Ana tiene −100 (el gasto); se ajusta a 0: un ajuste de entrada de +100 (E sube 100, ningún D cambia).
    const cuenta = m.cuentas.nequiAna;
    const res = await llamar(
      m.ana.sesion,
      R.ajustar.POST,
      "POST",
      `${B(m.X)}/accounts/${cuenta}/balance-adjustments`,
      { spaceId: m.X, accountId: cuenta },
      { targetBalance: "0.00", expectedBalance: "-100.00" },
    );
    expect(res.status).toBe(201);
    const j = await planOk("2026-11");
    expect(await refPA(m.X)).toBe(centavos(500));
    expect(j.unassigned).toBe("500.00");
    expect(j.consistency).toEqual({
      totalBalance: "1000.00",
      unassignedPlusAvailable: "1000.00",
      difference: "0.00",
    });
  });

  it("P-3 [c14]: se archiva por SQL (como postgres) una cuenta con saldo 300 (viola P-5) → difference -300.00: los dos lados salen de consultas distintas", async () => {
    m = await buildWorld(p);
    await nuevo(ingreso("1000.00", "2026-11-02"));
    await nuevo(ingreso("300.00", "2026-11-03", { accountId: m.cuentas.nequiAna }));
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOV, centavos(600)); // SQL
    const sano = await planOk("2026-11");
    expect(sano.consistency).toEqual({
      totalBalance: "1300.00",
      unassignedPlusAvailable: "1300.00",
      difference: "0.00",
    });
    // Estado que la API no produce (RN-13 exige saldo 0 para archivar): SQL como `postgres`.
    await dueno.query("UPDATE account SET archived_at = now() WHERE id = $1", [m.cuentas.nequiAna]);
    const roto = await planOk("2026-11");
    expect(roto.consistency).toEqual({
      totalBalance: "1000.00",
      unassignedPlusAvailable: "1300.00",
      difference: "-300.00",
    });
    expect(await refSaldoTotal(m.X)).toBe(centavos(1000));
    expect(await refE(m.X)).toBe(centavos(1300));
  });

  it("P-3 [c14]: una categoría ARCHIVADA con D 100 en el mes actual (archivada por SQL, la API no lo produce) entra en unassignedPlusAvailable", async () => {
    m = await buildWorld(p);
    const cine = await nuevaCategoria("Cine", "wants");
    await nuevo(ingreso("1000.00", "2026-11-02"));
    await asignacion(p, m.X, m.ana, cine, NOV, centavos(100)); // SQL
    // Estado que la API no produce (E-35 mueve el disponible al archivar): SQL como `postgres`.
    await dueno.query("UPDATE category SET archived_at = now() WHERE id = $1", [cine]);
    const j = await planOk("2026-11");
    expect(categoria(j, cine)).toMatchObject({ archived: true, available: "100.00" });
    expect(j.unassigned).toBe("900.00");
    expect(j.consistency).toEqual({
      totalBalance: "1000.00",
      unassignedPlusAvailable: "1000.00",
      difference: "0.00",
    });
  });

  it("W-8 [c15]: una cuenta borrada no cuenta y un gasto o un ajuste sin ingreso dan hasIncome false", async () => {
    m = await buildWorld(p);
    expect((await planOk("2026-11")).setup).toEqual({
      members: 2,
      accounts: 4,
      categories: 4,
      hasIncome: false,
      hasAllocations: false,
    });
    await p.account.create({
      data: {
        spaceId: m.X,
        name: "Borrada",
        type: "cash",
        holderKind: "shared",
        openedOn: new Date("2026-01-01T00:00:00.000Z"),
        openingBalanceCents: 0n,
        createdById: m.ana.id,
        updatedById: m.ana.id,
        deletedAt: new Date(), // SQL: una cuenta borrada sin movimientos sí la produce E-24
      },
    });
    await nuevo(gasto(m.categorias.mercado, "50.00", "2026-11-03"));
    const ajuste = await llamar(
      m.ana.sesion,
      R.ajustar.POST,
      "POST",
      `${B(m.X)}/accounts/${m.cuentas.conjunta}/balance-adjustments`,
      { spaceId: m.X, accountId: m.cuentas.conjunta },
      { targetBalance: "20.00", expectedBalance: "0.00" },
    );
    expect(ajuste.status).toBe(201);
    expect((await planOk("2026-11")).setup).toEqual({
      members: 2,
      accounts: 4,
      categories: 4,
      hasIncome: false,
      hasAllocations: false,
    });
  });

  it("W-8 [c15]: un espacio nuevo (E-11 con []) da {1, 0, 0, false, false} y cada valor cambia al crear su recurso", async () => {
    const persona = await nuevaPersona(p, "Nuria");
    const res = await llamar(
      persona.sesion,
      R.espacios.POST,
      "POST",
      "/api/v1/spaces",
      {},
      { name: "Casa S", seedCategories: [] },
    );
    expect(res.status).toBe(201);
    const X = (await cuerpo<{ spaceId: string }>(res)).spaceId;
    const s = persona.sesion;
    const setup = async () => (await planOk("2026-11", X, s)).setup;
    expect(await setup()).toEqual({
      members: 1,
      accounts: 0,
      categories: 0,
      hasIncome: false,
      hasAllocations: false,
    });

    // accounts: solo las activas.
    const cta = await llamar(
      s,
      R.cuentas.POST,
      "POST",
      `${B(X)}/accounts`,
      { spaceId: X },
      {
        name: "Caja",
        type: "cash",
        holder: { kind: "shared" },
        openedOn: "2026-01-01",
        openingBalance: "0.00",
      },
    );
    expect(cta.status).toBe(201);
    const cuenta = await cuerpo<{ id: string }>(cta);
    expect((await setup())?.accounts).toBe(1);

    // categories: solo las activas.
    const cat = await llamar(
      s,
      R.categorias.POST,
      "POST",
      `${B(X)}/categories`,
      { spaceId: X },
      { name: "Salud", group: "needs" },
    );
    expect(cat.status).toBe(201);
    const categoryId = (await cuerpo<{ id: string }>(cat)).id;
    expect((await setup())?.categories).toBe(1);

    // hasIncome: un ingreso no anulado.
    const ing = await llamar(
      s,
      R.movimientos.POST,
      "POST",
      `${B(X)}/movements`,
      { spaceId: X },
      { kind: "income", amount: "100.00", accountId: cuenta.id, occurredOn: HOY },
      { [CABECERA]: randomUUID() },
    );
    expect(ing.status).toBe(201);
    const ingresoId = (await cuerpo<{ movement: MovJ }>(ing)).movement;
    expect((await setup())?.hasIncome).toBe(true);
    const anulado = await llamar(
      s,
      R.anular.POST,
      "POST",
      `${B(X)}/movements/${ingresoId.id}/void`,
      { spaceId: X, movementId: ingresoId.id },
      { version: 1 },
    );
    expect(anulado.status).toBe(200);
    expect((await setup())?.hasIncome).toBe(false);

    // hasAllocations: una celda con monto ≠ 0; una celda en 0 no cuenta.
    await asignacion(p, X, persona, categoryId, OCT, 0n); // SQL: celda en 0 (E-42 llega en F5-05b)
    expect((await setup())?.hasAllocations).toBe(false);
    await asignacion(p, X, persona, categoryId, NOV, centavos(100)); // SQL
    expect((await setup())?.hasAllocations).toBe(true);

    // members: solo los activos (una membresía terminada, insertada por SQL, no cuenta).
    const otra = await nuevaPersona(p, "Otra");
    await p.membership.create({ data: { spaceId: X, profileId: otra.id, role: "collaborator" } });
    expect((await setup())?.members).toBe(2);
    const vieja = await nuevaPersona(p, "Vieja");
    // Estado que la API no produce (v1 no termina membresías): INSERT con `ended_at` como `moneo_app`.
    await p.membership.create({
      data: {
        spaceId: X,
        profileId: vieja.id,
        role: "collaborator",
        createdAt: new Date(Date.now() - 86_400_000),
        endedAt: new Date(Date.now() - 3_600_000),
      },
    });
    expect((await setup())?.members).toBe(2);

    // Archivar la cuenta (saldo 0 tras anular el ingreso) y la categoría (D 100 se mueve) las saca del conteo.
    expect(
      (
        await llamar(
          s,
          R.archivarCuenta.POST,
          "POST",
          `${B(X)}/accounts/${cuenta.id}/archive`,
          { spaceId: X, accountId: cuenta.id },
          { version: 1 },
        )
      ).status,
    ).toBe(200);
    expect((await setup())?.accounts).toBe(0);
    expect(
      (
        await llamar(
          s,
          R.archivar.POST,
          "POST",
          `${B(X)}/categories/${categoryId}/archive`,
          { spaceId: X, categoryId },
          { version: 1 },
        )
      ).status,
    ).toBe(200);
    expect((await setup())?.categories).toBe(0);
  });

  it("D6 [c16]: 2026-12 y 1999-12 → 422 period_out_of_range; 2026-13, 2026-1, 2026-00 y abc → 400 invalid_request con field period; 2000-01 y el mes actual → 200", async () => {
    m = await buildWorld(p);
    for (const fuera of ["2026-12", "1999-12", "2027-01", "2099-12"]) {
      const res = await plan(m.ana.sesion, fuera);
      expect(res.status, fuera).toBe(422);
      expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
        code: "period_out_of_range",
        status: 422,
      });
    }
    for (const malo of [
      "2026-13",
      "2026-1",
      "2026-00",
      "abc",
      "2026-11-01",
      "202611",
      "２０２６-11",
      "2026-011",
    ]) {
      const res = await plan(m.ana.sesion, malo);
      expect(res.status, malo).toBe(400);
      const j = await cuerpo<ProblemaJ>(res);
      expect(j.code).toBe("invalid_request");
      expect(j.errors?.[0]?.field).toBe("period");
    }
    const primero = await planOk("2000-01");
    expect(primero).toMatchObject({
      period: "2000-01",
      isCurrent: false,
      consistency: null,
      setup: null,
    });
    const actual = await planOk("2026-11");
    expect(actual).toMatchObject({ period: "2026-11", isCurrent: true });
    expect(actual.consistency).not.toBeNull();
    expect(actual.setup).not.toBeNull();
    // El periodo decide el reloj de la app, no el de la base: con el reloj en diciembre, 2026-12 pasa.
    fijarReloj(() => new Date("2026-12-03T17:00:00.000Z"));
    expect((await planOk("2026-12")).isCurrent).toBe(true);
  });

  it("T-2 [c16]: Ot y SE con un periodo mal formado (o fuera de rango) reciben su 404, y An su 401, no el 400 ni el 422", async () => {
    m = await buildWorld(p);
    for (const periodo of ["abc", "2026-13", "1999-12", "2026-12"]) {
      const an = await plan(null, periodo);
      expect(an.status, periodo).toBe(401);
      for (const intruso of [m.dani.sesion, m.carla.sesion]) {
        const r = await plan(intruso, periodo);
        expect(r.status, periodo).toBe(404);
        expect(await r.text()).toBe(CUERPO_404);
      }
    }
  });
});

// ───────────────────────────── c17 · una sola foto ─────────────────────────────

describe("H4 / M-4 [c17] una sola foto", () => {
  it("E-41 corre en withSpaceRead: si otra conexión confirma un gasto de 80 después de su primera sentencia, ningún campo lo incluye y difference sigue en 0.00", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await nuevo(ingreso("1000.00", "2026-11-02"));
    await asignacion(p, m.X, m.ana, mercado, NOV, centavos(600)); // SQL
    await nuevo(gasto(mercado, "100.00", "2026-11-03"));

    let abrir!: () => void;
    const compuerta = new Promise<void>((r) => (abrir = r));
    let pausada!: () => void;
    const llego = new Promise<void>((r) => (pausada = r));
    let sentencias = 0;
    // Pausa E-41 DESPUÉS de su primera sentencia (la de después de `SET TRANSACTION`): el Proxy cuenta las consultas del cuerpo.
    const conPausa = (tx: object) =>
      new Proxy(tx, {
        get(objetivo, propiedad, receptor) {
          const v = Reflect.get(objetivo, propiedad, receptor) as unknown;
          if (propiedad === "$queryRaw" || propiedad === "$executeRaw") {
            return async (...args: unknown[]) => {
              const r = await (v as (...a: unknown[]) => Promise<unknown>).apply(objetivo, args);
              sentencias += 1;
              if (sentencias === 1) {
                pausada();
                await compuerta;
              }
              return r;
            };
          }
          return v;
        },
      });
    const lectura = leerPlan({ profileId: m.ana.id, spaceId: m.X, rol: "owner" }, "2026-11", {
      ahora: () => AHORA_APP,
      withSpaceRead: (id, fn) => withSpaceRead(id, (tx, s) => fn(conPausa(tx) as typeof tx, s), p),
    });
    // Si E-41 no usa `withSpaceRead` nunca llega a la pausa: falla con mensaje, no cuelga.
    let temporizador: NodeJS.Timeout | undefined;
    const plazo = new Promise<never>((_, rechazar) => {
      temporizador = setTimeout(() => rechazar(new Error("E-41 no pasó por withSpaceRead")), 5_000);
    });
    try {
      await Promise.race([llego, plazo]);
    } catch (e) {
      abrir();
      await lectura.catch(() => undefined);
      throw e;
    } finally {
      clearTimeout(temporizador);
    }
    // Otra conexión confirma un gasto de 80 en Mercado (por SQL, ya confirmado al volver).
    try {
      await p.movement.create({
        data: {
          spaceId: m.X,
          kind: "expense",
          direction: "outflow",
          amountCents: centavos(80),
          accountId: m.cuentas.nequiAna,
          categoryId: mercado,
          occurredOn: new Date(`${HOY}T00:00:00.000Z`),
          createdById: m.ana.id,
          updatedById: m.ana.id,
        },
      });
    } finally {
      abrir();
    }
    const j = await lectura;
    expect(sentencias).toBeGreaterThanOrEqual(2);
    const merc = j.groups.flatMap((g) => g.categories).find((c) => c.id === mercado);
    expect(merc).toMatchObject({ spent: "100.00", available: "500.00", status: "normal" });
    expect(j.groups.find((g) => g.group === "needs")).toMatchObject({
      spent: "100.00",
      available: "500.00",
    });
    expect(j.consistency).toEqual({
      totalBalance: "900.00",
      unassignedPlusAvailable: "900.00",
      difference: "0.00",
    });
    // La prueba no es vacía: una lectura NUEVA sí ve el gasto de 80.
    const nueva = await planOk("2026-11");
    expect(categoria(nueva, mercado)).toMatchObject({ spent: "180.00", available: "420.00" });
    expect(nueva.consistency).toEqual({
      totalBalance: "820.00",
      unassignedPlusAvailable: "820.00",
      difference: "0.00",
    });
  });
});

// ───────────────────────────── c19 · diferencial fijo ─────────────────────────────

/** Lee el estado del espacio tal como está en la base y lo traduce a la entrada de la gemela del dominio. */
async function entradaDelDominio(spaceId: string): Promise<EntradaPlan> {
  const dia = (d: Date) => d.toISOString().slice(0, 10);
  const [categorias, cuentas, asignaciones, movimientos] = await Promise.all([
    p.category.findMany({ where: { spaceId } }),
    p.account.findMany({ where: { spaceId } }),
    p.allocation.findMany({ where: { spaceId } }),
    p.movement.findMany({ where: { spaceId } }),
  ]);
  return {
    categorias: categorias.map((c) => ({
      id: c.id,
      name: c.name,
      nameKey: c.nameKey,
      group: c.group,
      archived: c.archivedAt !== null,
    })),
    cuentas: cuentas.map((c) => ({
      id: c.id,
      openingBalanceCents: c.openingBalanceCents,
      deleted: c.deletedAt !== null,
    })),
    asignaciones: asignaciones.map((a) => ({
      categoryId: a.categoryId,
      periodo: dia(a.period),
      centavos: a.amountCents,
      version: a.version,
    })),
    movimientos: movimientos.map((x) => ({
      kind: x.kind,
      direction: x.direction,
      amountCents: x.amountCents,
      accountId: x.accountId,
      counterAccountId: x.counterAccountId,
      categoryId: x.categoryId,
      occurredOn: dia(x.occurredOn),
      voided: x.voidedAt !== null,
    })),
  };
}

/** Los meses desde el primero con datos hasta el actual (noviembre de 2026), como `YYYY-MM-01`. */
function mesesHasta(primero: string): string[] {
  const salida: string[] = [];
  let [anio = 2026, mes = 1] = primero.split("-").map(Number);
  while (anio < 2026 || (anio === 2026 && mes <= 11)) {
    salida.push(`${anio}-${String(mes).padStart(2, "0")}-01`);
    mes += 1;
    if (mes === 13) {
      anio += 1;
      mes = 1;
    }
  }
  return salida;
}

/** E-41 contra la gemela del dominio, campo por campo y en `bigint`, para cada periodo del primero con datos al actual. */
async function compararConElDominio(spaceId: string, quien: Quien): Promise<number> {
  const entrada = await entradaDelDominio(spaceId);
  const fechas = [
    ...entrada.asignaciones.filter((a) => a.periodo <= NOV).map((a) => a.periodo),
    ...entrada.movimientos
      .filter((x) => x.occurredOn <= HOY)
      .map((x) => `${x.occurredOn.slice(0, 7)}-01`),
  ].sort();
  const meses = mesesHasta(fechas[0] ?? NOV);
  for (const periodo of meses) {
    const sql = await planOk(periodo.slice(0, 7), spaceId, quien);
    const dom = planDelPeriodo(entrada, periodo);
    expect(aCentavos(sql.unassigned), `PA ${periodo}`).toBe(dom.porAsignar);
    expect(sql.overspentCount, `overspentCount ${periodo}`).toBe(dom.overspentCount);
    expect(sql.groups.map((g) => g.group)).toEqual(dom.grupos.map((g) => g.group));
    for (const [i, g] of sql.groups.entries()) {
      const d = dom.grupos[i]!;
      expect(
        [aCentavos(g.allocated), aCentavos(g.spent), aCentavos(g.available)],
        `grupo ${g.group} ${periodo}`,
      ).toEqual([d.allocated, d.spent, d.available]);
      // Por id, sin depender del orden (F5-05b, P1): E-41 ordena con la colación de la base; la gemela, como quiera.
      expect(g.categories.map((c) => c.id).sort(), `categorías de ${g.group} ${periodo}`).toEqual(
        d.categories.map((c) => c.id).sort(),
      );
      for (const c of g.categories) {
        const dc = d.categories.find((x) => x.id === c.id)!;
        expect(
          {
            carryover: aCentavos(c.carryover),
            allocated: aCentavos(c.allocated),
            spent: aCentavos(c.spent),
            available: aCentavos(c.available),
            funds: aCentavos(c.funds),
            status: c.status,
            archived: c.archived,
            allocationVersion: c.allocationVersion,
          },
          `${c.name} ${periodo}`,
        ).toEqual({
          carryover: dc.carryover,
          allocated: dc.allocated,
          spent: dc.spent,
          available: dc.available,
          funds: dc.funds,
          status: dc.status,
          archived: dc.archived,
          allocationVersion: dc.allocationVersion,
        });
      }
    }
    if (sql.consistency) {
      // En el mes actual los dos lados salen de la base; el dominio aporta ΣD y PA.
      expect(aCentavos(sql.consistency.unassignedPlusAvailable)).toBe(
        dom.porAsignar + dom.sumaDisponibles,
      );
    }
  }
  return meses.length;
}

describe("F5-05a E-41 · diferencial fijo contra el dominio (c19)", () => {
  it("P-diferencial [c19]: los tres historiales de F5-03 c19 → E-41 = planDelPeriodo, campo por campo, en cada periodo del primero con datos al actual", async () => {
    m = await buildWorld(p);
    const c = m.cuentas;
    await nuevo(ingreso("5000.00", "2026-09-01"));
    const g = (cat: string, monto: number, fecha: string, o: Record<string, unknown> = {}) =>
      nuevo(gasto(cat, dinero(monto), fecha, o));
    // 1) caso 12 de F5-03: A(oct) 100, G(oct) 30 → 70; lo POSTERIOR al periodo no cuenta (diciembre, que la base sí acepta).
    await asignacion(p, m.X, m.ana, m.categorias.gatos, OCT, centavos(100)); // SQL
    await g(m.categorias.gatos, 30, "2026-10-10");
    await asignacion(p, m.X, m.ana, m.categorias.gatos, "2026-12-01", centavos(555)); // SQL: periodo futuro para la app
    await p.movement.create({
      // SQL: un gasto del 1 de diciembre (futuro para la app, aceptado por el CHECK de la base).
      data: {
        spaceId: m.X,
        kind: "expense",
        direction: "outflow",
        amountCents: centavos(999),
        accountId: c.nequiAna,
        categoryId: m.categorias.gatos,
        occurredOn: new Date("2026-12-01T00:00:00.000Z"),
        createdById: m.ana.id,
        updatedById: m.ana.id,
      },
    });
    // 2) caso 16: A(oct) 100, G(oct) 150, A(nov) 80 → 30.
    await asignacion(p, m.X, m.ana, m.categorias.motos, OCT, centavos(100)); // SQL
    await asignacion(p, m.X, m.ana, m.categorias.motos, NOV, centavos(80)); // SQL
    await g(m.categorias.motos, 150, "2026-10-20");
    // 3) reembolso mayor que los gastos, un gasto anulado y otro en una cuenta borrada → 230.
    await asignacion(p, m.X, m.ana, m.categorias.ropa, OCT, centavos(200)); // SQL
    await g(m.categorias.ropa, 50, "2026-10-05");
    await nuevo({
      kind: "refund",
      amount: "80.00",
      accountId: c.nequiAna,
      categoryId: m.categorias.ropa,
      occurredOn: "2026-10-06",
    });
    const anulado = await g(m.categorias.ropa, 40, "2026-10-07");
    expect((await anular(m.ana.sesion, anulado.movement.id, 1)).status).toBe(200);
    // El día 1 del mes (el borde del G de cada mes): un gasto el 1 de noviembre y otro el 31 de octubre.
    await g(m.categorias.mercado, 11, "2026-11-01");
    await g(m.categorias.mercado, 7, "2026-10-31");
    // Al final y por SQL, porque el invariante de saldos de cada escritura por la API vería un gasto sobre una cuenta borrada.
    const borrada = (
      await p.account.create({
        data: {
          spaceId: m.X,
          name: "Borrada",
          type: "cash",
          holderKind: "shared",
          openedOn: new Date("2026-01-01T00:00:00.000Z"),
          openingBalanceCents: 0n,
          createdById: m.ana.id,
          updatedById: m.ana.id,
          deletedAt: new Date(), // SQL: una cuenta borrada con gastos no la produce la API (RN-23)
        },
        select: { id: true },
      })
    ).id;
    await p.movement.create({
      // SQL: un gasto sobre la cuenta borrada.
      data: {
        spaceId: m.X,
        kind: "expense",
        direction: "outflow",
        amountCents: centavos(60),
        accountId: borrada,
        categoryId: m.categorias.ropa,
        occurredOn: new Date("2026-10-08T00:00:00.000Z"),
        createdById: m.ana.id,
        updatedById: m.ana.id,
      },
    });
    const meses = await compararConElDominio(m.X, m.ana.sesion);
    expect(meses).toBeGreaterThanOrEqual(2);
    // Las tres cifras de F5-03 c19, también por E-41: Gatos 70, Motos 30 y Ropa 230 en noviembre... (D acumulado de oct).
    const oct = await planOk("2026-10");
    expect(categoria(oct, m.categorias.gatos).available).toBe("70.00");
    expect(categoria(oct, m.categorias.motos).available).toBe("-50.00");
    expect(categoria(oct, m.categorias.ropa).available).toBe("230.00");
    expect(categoria(await planOk("2026-11"), m.categorias.motos).available).toBe("30.00");
  });

  it("P-diferencial [c19]: el historial del caso 12 (Viajes y Cine archivadas por E-35) → E-41 = planDelPeriodo en cada periodo", async () => {
    await historiaDel12();
    expect(await compararConElDominio(m.X, m.ana.sesion)).toBe(3);
  });
});

// ───────────────────────────── c20 · status en categoryAfter ─────────────────────────────

describe("F5-05a · categoryAfter.status en E-29, E-30 y E-31 (c20)", () => {
  it("RN-19 [c20]: un gasto que deja Mercado en el umbral → categoryAfter.status threshold; E-30 con cambio de categoría → status en categoryAfter y previousCategoryAfter; anular (E-31) → vuelve el estado anterior", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await nuevo(ingreso("2000.00", "2026-11-02"));
    await asignacion(p, m.X, m.ana, mercado, NOV, centavos(600)); // SQL
    await asignacion(p, m.X, m.ana, gatos, NOV, centavos(100)); // SQL
    const creado = await nuevo(gasto(mercado, "480.00", "2026-11-10"));
    expect(creado.categoryAfter).toEqual({
      categoryId: mercado,
      period: "2026-11",
      available: "120.00",
      status: "threshold",
    });
    // E-30: pasa de Mercado a Gatos → Gatos (resultante) queda sobregirada y Mercado (anterior) vuelve a normal.
    const ed = await editar(m.ana.sesion, creado.movement.id, { version: 1, categoryId: gatos });
    expect(ed.status).toBe(200);
    const editado = await cuerpo<{
      categoryAfter: CategoryAfterJ;
      previousCategoryAfter: CategoryAfterJ;
    }>(ed);
    expect(editado.categoryAfter).toEqual({
      categoryId: gatos,
      period: "2026-11",
      available: "-380.00",
      status: "overspent",
    });
    expect(editado.previousCategoryAfter).toEqual({
      categoryId: mercado,
      period: "2026-11",
      available: "600.00",
      status: "normal",
    });
    // E-31: anular deja a Gatos como estaba antes del gasto (F 100, G 0 → normal).
    const an = await anular(m.ana.sesion, creado.movement.id, 2);
    expect(an.status).toBe(200);
    expect((await cuerpo<{ categoryAfter: CategoryAfterJ }>(an)).categoryAfter).toEqual({
      categoryId: gatos,
      period: "2026-11",
      available: "100.00",
      status: "normal",
    });
  });

  it("RN-19 [c20]: el status de categoryAfter es el del periodo ACTUAL aunque el gasto sea de un mes anterior", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await nuevo(ingreso("2000.00", "2026-10-02"));
    await asignacion(p, m.X, m.ana, mercado, OCT, centavos(100)); // SQL
    // Gasto de octubre de 100: en octubre (F 100, G 100) sería `fully_spent`; en noviembre (actual) el arrastre es 0 y A 0 → `no_funds`.
    const j = await nuevo(gasto(mercado, "100.00", "2026-10-15"));
    expect(j.categoryAfter).toEqual({
      categoryId: mercado,
      period: "2026-11",
      available: "0.00",
      status: "no_funds",
    });
  });

  it("T-3 [c20]: openapi.json solo AGREGA `status` (enum de 5, requerido) a CategoryAfter, en E-29, E-30 y E-31", () => {
    const doc: unknown = JSON.parse(readFileSync("openapi.json", "utf8"));
    const formas: { properties: Record<string, { enum?: string[] }>; required: string[] }[] = [];
    const recorrer = (v: unknown): void => {
      if (Array.isArray(v)) return v.forEach(recorrer);
      if (v === null || typeof v !== "object") return;
      const o = v as Record<string, unknown>;
      const props = o.properties as Record<string, { enum?: string[] }> | undefined;
      if (props && "categoryId" in props && "period" in props && "available" in props) {
        formas.push({ properties: props, required: (o.required as string[] | undefined) ?? [] });
      }
      Object.values(o).forEach(recorrer);
    };
    recorrer(doc);
    // E-29 (201 y 200), E-30 (categoryAfter y previousCategoryAfter) y E-31.
    expect(formas.length).toBeGreaterThanOrEqual(5);
    for (const forma of formas) {
      expect(Object.keys(forma.properties).sort()).toEqual([
        "available",
        "categoryId",
        "period",
        "status",
      ]);
      expect(forma.properties.status?.enum).toEqual([
        "normal",
        "threshold",
        "fully_spent",
        "overspent",
        "no_funds",
      ]);
      expect(forma.required.sort()).toEqual(["available", "categoryId", "period", "status"]);
    }
  });
});

// ───────────────────────────── c21 · T-3 ─────────────────────────────

const registro = RUTAS as unknown as Record<string, DefinicionRuta | undefined>;

describe("F5-05a T-3 de E-41 (c21)", () => {
  it("T-3 [c21]: E-41 está en el registro (GET, ruta, perfil member, errores propios, salida 200) y maxDuration es 25", () => {
    expect(registro["E-41"]).toMatchObject({
      id: "E-41",
      method: "GET",
      path: "/api/v1/spaces/:spaceId/plan/:period",
      access: "member",
    });
    expect([...(registro["E-41"]?.errors ?? [])].sort()).toEqual([
      "invalid_request",
      "period_out_of_range",
    ]);
    expect(Object.keys(registro["E-41"]?.output ?? {})).toEqual(["200"]);
    expect(registro["E-41"]?.input).toBeUndefined();
    expect(R.plan.maxDuration).toBe(25);
  });

  it("T-3 [c21]: openapi.json publica E-41 con `period` en la ruta y el 422", () => {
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
    const op = doc.paths["/api/v1/spaces/{spaceId}/plan/{period}"]?.get;
    expect(op?.operationId).toBe("E-41");
    expect(
      (op?.parameters ?? [])
        .filter((x) => x.in === "path")
        .map((x) => x.name)
        .sort(),
    ).toEqual(["period", "spaceId"]);
    expect(Object.keys(op?.responses ?? {})).toEqual(
      expect.arrayContaining(["200", "400", "401", "404", "422"]),
    );
  });

  it("T-3 [c21]: An 401, SE 404 y Ot 404 (cuerpo canónico); Pr y Co pasan con el mismo cuerpo exacto; no escriben", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const sin = await plan(null, "2026-11");
    expect(sin.status).toBe(401);
    expect((await cuerpo<ProblemaJ>(sin)).code).toBe("unauthenticated");
    for (const intruso of [m.dani.sesion, m.carla.sesion]) {
      const r = await plan(intruso, "2026-11");
      expect(r.status).toBe(404);
      expect(await r.text()).toBe(CUERPO_404);
    }
    const esperado = (cats: Record<string, string>): PlanJ => {
      const vacia = (id: string, name: string): CategoriaJ => ({
        id,
        name,
        archived: false,
        carryover: "0.00",
        allocated: "0.00",
        spent: "0.00",
        available: "0.00",
        funds: "0.00",
        status: "no_funds",
        allocationVersion: null,
      });
      const grupoVacio = (g: string, categories: CategoriaJ[]): GrupoJ => ({
        group: g,
        allocated: "0.00",
        spent: "0.00",
        available: "0.00",
        categories,
      });
      return {
        period: "2026-11",
        today: HOY,
        isCurrent: true,
        unassigned: "0.00",
        overspentCount: 0,
        consistency: { totalBalance: "0.00", unassignedPlusAvailable: "0.00", difference: "0.00" },
        setup: { members: 2, accounts: 4, categories: 4, hasIncome: false, hasAllocations: false },
        groups: [
          grupoVacio("needs", [vacia(cats.gatos!, "Gatos"), vacia(cats.mercado!, "Mercado")]),
          grupoVacio("wants", [vacia(cats.motos!, "Motos"), vacia(cats.ropa!, "Ropa")]),
          grupoVacio("savings", []),
          grupoVacio("investment", []),
        ],
      };
    };
    const cuerpos: string[] = [];
    for (const quien of [m.ana, m.beto]) {
      const res = await plan(quien.sesion, "2026-11");
      expect(res.status).toBe(200);
      const texto = await res.text();
      expect(JSON.parse(texto)).toEqual(esperado(m.categorias));
      cuerpos.push(texto);
    }
    expect(cuerpos[0]).toBe(cuerpos[1]);
    expect(await huella(m.X)).toBe(antes);
  });

  it("T-3 [c21]: un spaceId mal formado o inventado da el mismo 404 canónico", async () => {
    m = await buildWorld(p);
    for (const malo of ["no-es-uuid", randomUUID()]) {
      const res = await plan(m.ana.sesion, "2026-11", malo);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe(CUERPO_404);
    }
  });
});

// ───────────────────────────── c22 · CT-01 ─────────────────────────────

describe("CT-01 [c22] aislamiento entre espacios", () => {
  it("Carla pide E-41 de X → el 404 canónico; el plan de X no tiene categorías de Y y los gastos de Y no cambian ningún número de X", async () => {
    m = await buildWorld(p);
    await nuevo(ingreso("1000.00", "2026-11-02"));
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOV, centavos(600)); // SQL
    await nuevo(gasto(m.categorias.mercado, "100.00", "2026-11-03"));
    const robo = await plan(m.carla.sesion, "2026-11", m.X);
    expect(robo.status).toBe(404);
    expect(await robo.text()).toBe(CUERPO_404);

    const antes = await (await plan(m.ana.sesion, "2026-11")).text();
    expect(antes).not.toContain(m.categorias.hogar);
    // Actividad de Y: un ingreso, una asignación y un gasto de Carla (por la API de Y y por SQL).
    await nuevo(
      {
        kind: "income",
        amount: "700.00",
        accountId: m.cuentas.cajaCarla,
        occurredOn: "2026-11-04",
      },
      m.carla.sesion,
      m.Y,
    );
    await asignacion(p, m.Y, m.carla, m.categorias.hogar, NOV, centavos(300)); // SQL
    await nuevo(
      {
        kind: "expense",
        amount: "50.00",
        accountId: m.cuentas.cajaCarla,
        categoryId: m.categorias.hogar,
        occurredOn: "2026-11-05",
      },
      m.carla.sesion,
      m.Y,
    );
    const despues = await (await plan(m.ana.sesion, "2026-11")).text();
    expect(despues).toBe(antes);
    // Y ve lo suyo: Hogar, con su PA, y nada de X.
    const deY = await planOk("2026-11", m.Y, m.carla.sesion);
    expect(deY.unassigned).toBe("400.00");
    expect(categoria(deY, m.categorias.hogar)).toMatchObject({
      allocated: "300.00",
      spent: "50.00",
      available: "250.00",
    });
    expect(JSON.stringify(deY)).not.toContain(m.categorias.mercado);
  });
});
