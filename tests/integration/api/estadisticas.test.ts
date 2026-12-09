/**
 * F5-06a · E-46 (Estadísticas, UC-21) por su route.ts de verdad (manejar + withPolicy + servicio + repositorio) contra
 * Postgres real como `moneo_app`. Casos 1 a 18 de `Claude outputs/F5-06a/casos.md` (el 19 a 21 son del dominio:
 * `src/domain/estadisticas/`; el 22 y el 23, de F5-06b). Cada título lleva su origen y su número de caso: `RN-24 [c5] …`.
 *
 * Reloj de la app fijado en 2026-11-20 (Bogotá) con `fijarReloj`; se suelta en `afterEach`. Ingresos, gastos, reembolsos,
 * transferencias, anulaciones, cuentas, ajustes y cambios de grupo se crean por la API (E-20, E-25, E-29, E-31, E-34). Por SQL
 * solo lo que la API no produce, y cada uso lleva su comentario: la membresía terminada (c13) y el movimiento fechado en el
 * mes anterior a «hoy» que deja un ajuste (E-25 lo fecha hoy: se adelanta el reloj de la app para ESA llamada).
 * Las cifras esperadas se escriben a mano en cada prueba; la consulta de referencia (c11) es SQL escrito AQUÍ.
 * La sesión es un doble (`fijarVerificador`); la membresía, el bloqueo y los índices son reales.
 */
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { withSpaceRead } from "@/server/shared/db/locks";
import { CUERPO_404 } from "@/server/shared/http/problem";
import { fijarReloj } from "@/server/shared/reloj";
import { leerEstadisticas } from "@/server/stats/stats.service";
import { formatCents, MAX_AMOUNT_CENTS } from "@/contracts/shared/money";
import { buildWorld, clientePrueba, URL_APP, type Mundo } from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");
const CABECERA = ["Idempotency", "Key"].join("-");
/** El reloj de la app: 2026-11-20 12:00 en Bogotá. */
const AHORA_APP = new Date("2026-11-20T17:00:00.000Z");
const URL_DUENO = process.env.TEST_OWNER_DATABASE_URL;
if (!URL_DUENO) throw new Error("Falta TEST_OWNER_DATABASE_URL (README, «Pruebas de la base»).");

type Args = { params?: Promise<Record<string, string>> };
type Ruta = (peticion: Request, args?: Args) => Promise<Response>;
type Rutas = {
  stats: { GET: Ruta; maxDuration: number };
  movimientos: { POST: Ruta };
  anular: { POST: Ruta };
  categoria: { PATCH: Ruta };
  categorias: { POST: Ruta };
  archivarCategoria: { POST: Ruta };
  cuentas: { POST: Ruta };
  archivarCuenta: { POST: Ruta };
  ajustar: { POST: Ruta };
  celda: { PUT: Ruta };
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
    stats: await import(`${base}/stats/route`),
    movimientos: await import(`${base}/movements/route`),
    anular: await import(`${base}/movements/[movementId]/void/route`),
    categoria: await import(`${base}/categories/[categoryId]/route`),
    categorias: await import(`${base}/categories/route`),
    archivarCategoria: await import(`${base}/categories/[categoryId]/archive/route`),
    cuentas: await import(`${base}/accounts/route`),
    archivarCuenta: await import(`${base}/accounts/[accountId]/archive/route`),
    ajustar: await import(`${base}/accounts/[accountId]/balance-adjustments/route`),
    celda: await import(`${base}/plan/[period]/allocations/[categoryId]/route`),
  };
  p = clientePrueba();
  dueno = new pg.Pool({ connectionString: URL_DUENO, max: 1 });
  // Precalienta el pool de la app y la conexión del dueño (R84: un rojo de conexión es un fallo real).
  fijarReloj(() => AHORA_APP);
  m = await buildWorld(p);
  fijarVerificador(() => Promise.resolve(m.ana.sesion));
  await stats(m.ana.sesion, "");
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

type TitularJ = { kind: "member"; profileId: string; displayName: string } | { kind: "shared" };
type StatsJ = {
  range: { from: string; to: string };
  totals: { income: string | null; expenses: string; discrepancy: string | null };
  byCategory: {
    categoryId: string;
    name: string;
    group: string;
    archived: boolean;
    expenses: string;
  }[];
  byGroup: { group: string; expenses: string }[];
  byHolder: { holder: TitularJ; expenses: string }[];
  trend: { categoryId: string; series: { period: string; expenses: string }[] } | null;
};
type ProblemaJ = { code: string; status: number; errors?: { field: string; rule: string }[] };
type MovJ = { movement: { id: string; version: number } };

const cuerpo = async <T>(res: Response) => (await res.json()) as T;

function llamar(
  s: Quien,
  handler: Ruta,
  metodo: "GET" | "POST" | "PATCH" | "PUT",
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

/** E-46. `consulta` es el texto de la URL (`from=2026-10&to=2026-11`), tal cual, para poder repetir parámetros. */
const stats = (s: Quien, consulta: string, spaceId = m.X) =>
  llamar(s, R.stats.GET, "GET", `${B(spaceId)}/stats${consulta === "" ? "" : `?${consulta}`}`, {
    spaceId,
  });
async function statsOk(
  consulta: string,
  spaceId = m.X,
  quien: Quien = m.ana.sesion,
): Promise<StatsJ> {
  const res = await stats(quien, consulta, spaceId);
  expect(res.status, `E-46 ?${consulta}`).toBe(200);
  return cuerpo<StatsJ>(res);
}
const OCT = "from=2026-10&to=2026-10";

/** E-29 por la API. */
const crearMov = (s: Quien, datos: unknown, X = m.X) =>
  llamar(s, R.movimientos.POST, "POST", `${B(X)}/movements`, { spaceId: X }, datos, {
    [CABECERA]: randomUUID(),
  });
async function nuevo(datos: unknown, quien: Quien = m.ana.sesion, X = m.X) {
  const res = await crearMov(quien, datos, X);
  expect(res.status, JSON.stringify(datos)).toBe(201);
  return cuerpo<MovJ>(res);
}
const anular = (id: string, version: number) =>
  llamar(
    m.ana.sesion,
    R.anular.POST,
    "POST",
    `${B(m.X)}/movements/${id}/void`,
    { spaceId: m.X, movementId: id },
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
const reembolso = (
  categoryId: string,
  monto: string,
  fecha: string,
  c: Record<string, unknown> = {},
) => gasto(categoryId, monto, fecha, { kind: "refund", ...c });
const ingreso = (monto: string, fecha: string, c: Record<string, unknown> = {}) => ({
  kind: "income",
  amount: monto,
  accountId: m.cuentas.nequiAna,
  occurredOn: fecha,
  ...c,
});

/** E-20: una cuenta nueva del titular (por defecto, Ana), con su saldo inicial. */
async function nuevaCuenta(
  nombre: string,
  saldoInicial: string,
  titular = m.ana.id,
): Promise<string> {
  const res = await llamar(
    m.ana.sesion,
    R.cuentas.POST,
    "POST",
    `${B(m.X)}/accounts`,
    { spaceId: m.X },
    {
      name: nombre,
      type: "checking",
      holder: { kind: "member", profileId: titular },
      openedOn: "2026-01-01",
      openingBalance: saldoInicial,
    },
  );
  expect(res.status).toBe(201);
  return (await cuerpo<{ id: string }>(res)).id;
}
/**
 * E-25 deja siempre la fecha de HOY según el reloj de la app: para fechar un ajuste en octubre se adelanta el reloj de la app a
 * 2026-10-20 SOLO durante esa llamada y se devuelve a 2026-11-20.
 */
async function ajustar(
  cuenta: string,
  objetivo: string,
  esperado: string,
  reloj = "2026-10-20T17:00:00.000Z",
) {
  fijarReloj(() => new Date(reloj));
  try {
    const res = await llamar(
      m.ana.sesion,
      R.ajustar.POST,
      "POST",
      `${B(m.X)}/accounts/${cuenta}/balance-adjustments`,
      { spaceId: m.X, accountId: cuenta },
      { targetBalance: objetivo, expectedBalance: esperado },
    );
    expect(res.status).toBe(201);
  } finally {
    fijarReloj(() => AHORA_APP);
  }
}
/** E-42: asigna `monto` a la celda (categoría, periodo) para que archivar la categoría no la deje en negativo (E-35). */
async function asignar(categoryId: string, periodo: string, monto: string) {
  const res = await llamar(
    m.ana.sesion,
    R.celda.PUT,
    "PUT",
    `${B(m.X)}/plan/${periodo}/allocations/${categoryId}`,
    { spaceId: m.X, period: periodo, categoryId },
    { amount: monto, version: null },
  );
  expect(res.status).toBe(200);
}
/** E-33. */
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
/** E-34. */
const cambiarGrupo = (id: string, group: string, version = 1) =>
  llamar(
    m.ana.sesion,
    R.categoria.PATCH,
    "PATCH",
    `${B(m.X)}/categories/${id}`,
    { spaceId: m.X, categoryId: id },
    {
      group,
      version,
    },
  );

const dinero = (j: StatsJ) => ({
  income: j.totals.income,
  expenses: j.totals.expenses,
  discrepancy: j.totals.discrepancy,
});
const porCategoria = (j: StatsJ) =>
  Object.fromEntries(j.byCategory.map((c) => [c.categoryId, c.expenses]));
const porGrupo = (j: StatsJ) => Object.fromEntries(j.byGroup.map((g) => [g.group, g.expenses]));
const nombreTitular = (h: TitularJ) => (h.kind === "shared" ? "compartida" : h.displayName);
const porTitular = (j: StatsJ) => j.byHolder.map((h) => [nombreTitular(h.holder), h.expenses]);
const suma = (xs: { expenses: string }[]) =>
  xs.reduce((s, x) => s + BigInt(x.expenses.replace(".", "")), 0n);
/** P-11: los tres desgloses suman el total. */
function sumasCuadran(j: StatsJ) {
  const total = BigInt(j.totals.expenses.replace(".", ""));
  expect(suma(j.byCategory), "Σ byCategory").toBe(total);
  expect(suma(j.byGroup), "Σ byGroup").toBe(total);
  expect(suma(j.byHolder), "Σ byHolder").toBe(total);
}
/** Huella de TODAS las filas de movimiento del espacio (para «ninguna fila cambia» y «nada escrito»). */
async function huella(spaceId: string): Promise<string> {
  const filas = await p.$queryRaw<{ t: string }[]>`
    SELECT m::text AS t FROM movement m WHERE m.space_id = ${spaceId}::uuid ORDER BY m.id`;
  return createHash("sha256")
    .update(filas.map((f) => f.t).join("\n"))
    .digest("hex");
}

// ───────────────────────────── 1. autorización y entrada ─────────────────────────────

describe("T-3 [c1] E-46 · autorización", () => {
  it("sin sesión → 401; Dani (sin espacio) y Carla (de otro espacio) → el 404 canónico, byte a byte; Ana (Pr) y Beto (Co) → 200", async () => {
    m = await buildWorld(p);
    const sin = await stats(null, "");
    expect(sin.status).toBe(401);
    expect((await cuerpo<ProblemaJ>(sin)).code).toBe("unauthenticated");
    for (const intruso of [m.dani.sesion, m.carla.sesion]) {
      const r = await stats(intruso, "");
      expect(r.status).toBe(404);
      expect(await r.text()).toBe(CUERPO_404);
    }
    // Un spaceId mal formado o inventado es el mismo 404.
    for (const malo of ["no-es-uuid", randomUUID()]) {
      const r = await stats(m.ana.sesion, "", malo);
      expect(r.status).toBe(404);
      expect(await r.text()).toBe(CUERPO_404);
    }
    for (const miembro of [m.ana.sesion, m.beto.sesion]) {
      expect((await stats(miembro, "")).status).toBe(200);
    }
  });

  it("la ruta declara un tope propio de 25 s y responde Cache-Control: no-store", async () => {
    expect(R.stats.maxDuration).toBe(25);
    m = await buildWorld(p);
    const res = await stats(m.ana.sesion, "");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("A-7 [c2] E-46 · consulta mal formada → 400 sin leer nada", () => {
  it("cada valor malo → 400 invalid_request con el field de su parámetro; un parámetro desconocido o repetido → unrecognized_keys; nada escrito", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const malos: [string, string][] = [
      ["from=2026-13", "from"],
      ["to=2026-1", "to"],
      ["from=202611", "from"],
      ["from=2026-11-01", "from"],
      ["to=abc", "to"],
      ["accountId=abc", "accountId"],
      ["categoryId=abc", "categoryId"],
      ["subcategoryId=abc", "subcategoryId"],
      ["trendCategoryId=abc", "trendCategoryId"],
      ["holder=nadie", "holder"],
      ["holder=", "holder"],
      ["group=otro", "group"],
      ["group=", "group"],
    ];
    for (const [consulta, campo] of malos) {
      const res = await stats(m.ana.sesion, consulta);
      expect(res.status, consulta).toBe(400);
      const j = await cuerpo<ProblemaJ>(res);
      expect(j.code, consulta).toBe("invalid_request");
      expect([...new Set(j.errors?.map((e) => e.field))], consulta).toEqual([campo]);
      // La regla del esquema (`invalid_format`; `invalid_value` para el enum `group`) viene primero.
      expect(j.errors?.[0], consulta).toEqual({
        field: campo,
        rule: campo === "group" ? "invalid_value" : "invalid_format",
      });
    }
    const rechazados: [string, string][] = [
      ["spaceId=" + m.X, "spaceId"],
      ["kind=expense", "kind"],
      ["from=2026-10&from=2026-11", "from"],
      ["group=needs&group=wants", "group"],
      ["holder=shared&holder=shared", "holder"],
    ];
    for (const [consulta, campo] of rechazados) {
      const res = await stats(m.ana.sesion, consulta);
      expect(res.status, consulta).toBe(400);
      expect((await cuerpo<ProblemaJ>(res)).errors, consulta).toEqual([
        { field: campo, rule: "unrecognized_keys" },
      ]);
    }
    expect(await huella(m.X)).toBe(antes);
  });
});

describe("D1 [c3] E-46 · el rango", () => {
  it("los valores por defecto: sin from ni to, solo from, solo to", async () => {
    m = await buildWorld(p);
    expect((await statsOk("")).range).toEqual({ from: "2026-11", to: "2026-11" });
    expect((await statsOk("from=2026-01")).range).toEqual({ from: "2026-01", to: "2026-11" });
    expect((await statsOk("to=2026-10")).range).toEqual({ from: "2026-10", to: "2026-10" });
  });

  it("24 periodos (2024-12 a 2026-11, contados) → 200; 25 (2024-11 a 2026-11) → 422 range_too_large", async () => {
    m = await buildWorld(p);
    const ok = await statsOk("from=2024-12&to=2026-11");
    expect(ok.range).toEqual({ from: "2024-12", to: "2026-11" });
    const largo = await stats(m.ana.sesion, "from=2024-11&to=2026-11");
    expect(largo.status).toBe(422);
    expect((await cuerpo<ProblemaJ>(largo)).code).toBe("range_too_large");
    // Con la tendencia pedida, cada uno de los 24 periodos sale (la regla es la misma).
    const tendencia = await statsOk(
      "from=2024-12&to=2026-11&trendCategoryId=" + m.categorias.mercado,
    );
    expect(tendencia.trend?.series).toHaveLength(24);
  });

  it("to=2026-12 (futuro) y from=1999-12 (antes de 2000-01) → 422 period_out_of_range; si fallan los dos controles, gana el del periodo", async () => {
    m = await buildWorld(p);
    for (const consulta of [
      "to=2026-12",
      "from=2026-12",
      "from=1999-12",
      "from=0001-01&to=2026-11",
      "from=1999-01&to=2026-11",
    ]) {
      const res = await stats(m.ana.sesion, consulta);
      expect(res.status, consulta).toBe(422);
      expect((await cuerpo<ProblemaJ>(res)).code, consulta).toBe("period_out_of_range");
    }
    // 2000-01 es el primero válido; el actual es el último.
    expect((await statsOk("from=2000-01&to=2000-01")).range).toEqual({
      from: "2000-01",
      to: "2000-01",
    });
    expect((await statsOk("from=2026-11&to=2026-11")).range).toEqual({
      from: "2026-11",
      to: "2026-11",
    });
  });

  it("from > to → 400 con field from y rule from_after_to (antes que cualquier 422); from = to no es un error", async () => {
    m = await buildWorld(p);
    const r = await stats(m.ana.sesion, "from=2026-11&to=2026-10");
    expect(r.status).toBe(400);
    expect((await cuerpo<ProblemaJ>(r)).errors).toEqual([{ field: "from", rule: "from_after_to" }]);
    const invertidoYFuturo = await stats(m.ana.sesion, "from=2026-12&to=2026-10");
    expect(invertidoYFuturo.status).toBe(400);
    expect((await stats(m.ana.sesion, "from=2026-10&to=2026-10")).status).toBe(200);
  });
});

describe("D7 [c4] E-46 · ids ajenos o inventados no dan error: todo en 0", () => {
  it("accountId, categoryId, subcategoryId y holder con un id de Y y con uno inventado → 200 idéntico: totales en 0, byCategory vacía, 4 grupos en 0, byHolder en 0; trendCategoryId igual", async () => {
    m = await buildWorld(p);
    await nuevo(ingreso("1000.00", "2026-10-05"));
    await nuevo(gasto(m.categorias.mercado, "100.00", "2026-10-10"));
    const ajenos: Record<string, string> = {
      accountId: m.cuentas.cajaCarla,
      categoryId: m.categorias.hogar,
      subcategoryId: m.subcategorias.luz,
      holder: m.carla.id,
    };
    for (const [filtro, ajeno] of Object.entries(ajenos)) {
      const deY = await cuerpo<StatsJ>(await stats(m.ana.sesion, `${OCT}&${filtro}=${ajeno}`));
      const inventado = await cuerpo<StatsJ>(
        await stats(m.ana.sesion, `${OCT}&${filtro}=${randomUUID()}`),
      );
      expect(deY, filtro).toEqual(inventado);
      expect(deY.byCategory, filtro).toEqual([]);
      expect(deY.totals.expenses, filtro).toBe("0.00");
      expect(
        deY.byGroup.map((g) => [g.group, g.expenses]),
        filtro,
      ).toEqual([
        ["needs", "0.00"],
        ["wants", "0.00"],
        ["savings", "0.00"],
        ["investment", "0.00"],
      ]);
      expect(
        deY.byHolder.map((h) => h.expenses),
        filtro,
      ).toEqual(["0.00", "0.00", "0.00"]);
    }
    // accountId y holder SÍ se aplican a ingresos y ajustes: con ellos, `income` es 0.00 (no null).
    expect((await statsOk(`${OCT}&accountId=${m.cuentas.cajaCarla}`)).totals).toEqual({
      income: "0.00",
      expenses: "0.00",
      discrepancy: "0.00",
    });
    // trendCategoryId ajeno o inventado: la serie del rango, en 0, sin 404 ni 422.
    for (const ajeno of [m.categorias.hogar, randomUUID()]) {
      const t = await statsOk(`from=2026-09&to=2026-11&trendCategoryId=${ajeno}`);
      expect(t.trend).toEqual({
        categoryId: ajeno,
        series: [
          { period: "2026-09", expenses: "0.00" },
          { period: "2026-10", expenses: "0.00" },
          { period: "2026-11", expenses: "0.00" },
        ],
      });
    }
  });
});

// ───────────────────────────── 2. totales ─────────────────────────────

describe("RN-24 [c5] E-46 · el ejemplo completo", () => {
  it("octubre: ingreso 1.000, gastos 300 (Mercado) y 200 (Gatos), reembolso 50, transferencia 400, ajustes +20 y −30, cuenta nueva con 800 → income 1000, expenses 450, discrepancy −10; Mercado 250 y Gatos 200", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await nuevo(ingreso("1000.00", "2026-10-05"));
    await nuevo(gasto(mercado, "300.00", "2026-10-10"));
    await nuevo(gasto(gatos, "200.00", "2026-10-11", { accountId: m.cuentas.bancoBeto }));
    await nuevo(reembolso(mercado, "50.00", "2026-10-12"));
    await nuevo({
      kind: "transfer",
      amount: "400.00",
      fromAccountId: m.cuentas.nequiAna,
      toAccountId: m.cuentas.conjunta,
      occurredOn: "2026-10-13",
    });
    // Una cuenta sola para los ajustes: parte de 0 y llega a 20 y luego a −10.
    const aparte = await nuevaCuenta("Ajustes", "0.00");
    await ajustar(aparte, "20.00", "0.00");
    await ajustar(aparte, "-10.00", "20.00");
    await nuevaCuenta("Nueva con saldo", "800.00");
    const j = await statsOk(OCT);
    expect(dinero(j)).toEqual({ income: "1000.00", expenses: "450.00", discrepancy: "-10.00" });
    expect(
      j.byCategory.map((c) => [c.categoryId, c.name, c.group, c.archived, c.expenses]),
    ).toEqual([
      [mercado, "Mercado", "needs", false, "250.00"],
      [gatos, "Gatos", "needs", false, "200.00"],
    ]);
    expect(j.range).toEqual({ from: "2026-10", to: "2026-10" });
    sumasCuadran(j);
    // El mismo mes en noviembre no tiene nada de esto.
    expect(dinero(await statsOk("from=2026-11&to=2026-11"))).toEqual({
      income: "0.00",
      expenses: "0.00",
      discrepancy: "0.00",
    });
  });
});

describe("ADR-006 / UC-21 A2 [c6] E-46 · qué no cuenta y qué sí", () => {
  it("un gasto anulado (E-31) no cuenta", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto(m.categorias.mercado, "70.00", "2026-10-10"));
    await nuevo(gasto(m.categorias.mercado, "30.00", "2026-10-11"));
    expect(dinero(await statsOk(OCT)).expenses).toBe("100.00");
    expect((await anular(g.movement.id, g.movement.version)).status).toBe(200);
    const j = await statsOk(OCT);
    expect(j.totals.expenses).toBe("30.00");
    expect(porCategoria(j)).toEqual({ [m.categorias.mercado]: "30.00" });
    sumasCuadran(j);
  });

  it("un gasto de octubre en una cuenta archivada después sí cuenta; uno en una categoría archivada después aparece con archived: true", async () => {
    m = await buildWorld(p);
    // Cuenta propia para poder archivarla: saldo 0 (E-23 pide saldo 0 para archivar).
    const cuenta = await nuevaCuenta("Para archivar", "0.00");
    await nuevo(ingreso("100.00", "2026-10-02", { accountId: cuenta }));
    await nuevo(gasto(m.categorias.mercado, "100.00", "2026-10-10", { accountId: cuenta }));
    await nuevo(gasto(m.categorias.ropa, "40.00", "2026-10-11"));
    // E-35 no archiva una categoría con disponible negativo: se le asignan 40 (E-42) antes de archivarla.
    await asignar(m.categorias.ropa, "2026-10", "40.00");
    const arch = await llamar(
      m.ana.sesion,
      R.archivarCuenta.POST,
      "POST",
      `${B(m.X)}/accounts/${cuenta}/archive`,
      { spaceId: m.X, accountId: cuenta },
      { version: 1 },
    );
    expect(arch.status).toBe(200);
    const archCat = await llamar(
      m.ana.sesion,
      R.archivarCategoria.POST,
      "POST",
      `${B(m.X)}/categories/${m.categorias.ropa}/archive`,
      { spaceId: m.X, categoryId: m.categorias.ropa },
      { version: 1 },
    );
    expect(archCat.status).toBe(200);
    const j = await statsOk(OCT);
    expect(j.totals).toMatchObject({ income: "100.00", expenses: "140.00" });
    expect(j.byCategory.map((c) => [c.categoryId, c.archived, c.expenses])).toEqual([
      [m.categorias.mercado, false, "100.00"],
      [m.categorias.ropa, true, "40.00"],
    ]);
    sumasCuadran(j);
  });
  it("ADR-006 [c6]: gasto, ingreso y ajuste de una cuenta BORRADA no cuentan (ni sus pares en otra cuenta viva)", async () => {
    m = await buildWorld(p);
    const cuenta = await nuevaCuenta("Se borrará", "0.00");
    await nuevo(ingreso("90.00", "2026-10-02", { accountId: cuenta }));
    await nuevo(gasto(m.categorias.mercado, "30.00", "2026-10-10", { accountId: cuenta }));
    await ajustar(cuenta, "70.00", "60.00");
    await nuevo(gasto(m.categorias.mercado, "5.00", "2026-10-11"));
    expect(dinero(await statsOk(OCT))).toEqual({
      income: "90.00",
      expenses: "35.00",
      discrepancy: "10.00",
    });
    // Estado que la API no produce: E-24 no borra una cuenta que algún movimiento toque (RN-23), así que se marca borrada con el
    // dueño de la base (moneo_app no puede UPDATE deleted_at por SQL libre). El caso pide «por la API tras dejarla en 0»: ver el reporte.
    await dueno.query("UPDATE account SET deleted_at = now() WHERE id = $1", [cuenta]);
    const j = await statsOk(OCT);
    expect(dinero(j)).toEqual({ income: "0.00", expenses: "5.00", discrepancy: "0.00" });
    sumasCuadran(j);
  });
});

describe("RN-09 [c7] E-46 · reembolso mayor que los gastos", () => {
  it("Ropa sin gastos en el rango y un reembolso de 100 → expenses −100.00 en Ropa, en wants, en su titular y en el total", async () => {
    m = await buildWorld(p);
    await nuevo(reembolso(m.categorias.ropa, "100.00", "2026-10-10"));
    const j = await statsOk(OCT);
    expect(dinero(j).expenses).toBe("-100.00");
    expect(porCategoria(j)).toEqual({ [m.categorias.ropa]: "-100.00" });
    expect(porGrupo(j).wants).toBe("-100.00");
    expect(porTitular(j)).toEqual([
      ["Ana", "-100.00"],
      ["Beto", "0.00"],
      ["compartida", "0.00"],
    ]);
    sumasCuadran(j);
  });
});

describe("Bordes del mes [c8] E-46", () => {
  it("un gasto el 2026-10-31 y otro el 2026-11-01: el rango de octubre solo el primero; de octubre a noviembre, los dos", async () => {
    m = await buildWorld(p);
    await nuevo(gasto(m.categorias.mercado, "10.00", "2026-10-31"));
    await nuevo(gasto(m.categorias.mercado, "20.00", "2026-11-01"));
    expect((await statsOk(OCT)).totals.expenses).toBe("10.00");
    expect((await statsOk("from=2026-11&to=2026-11")).totals.expenses).toBe("20.00");
    expect((await statsOk("from=2026-10&to=2026-11")).totals.expenses).toBe("30.00");
    // También el ingreso sigue la misma frontera.
    await nuevo(ingreso("5.00", "2026-10-31"));
    await nuevo(ingreso("7.00", "2026-11-01"));
    expect((await statsOk(OCT)).totals.income).toBe("5.00");
    expect((await statsOk("from=2026-11&to=2026-11")).totals.income).toBe("7.00");
    expect((await statsOk("from=2026-10&to=2026-11")).totals.income).toBe("12.00");
    // El borde de abajo: el 2026-09-30 no entra en octubre y el 2026-10-01 sí.
    await nuevo(gasto(m.categorias.mercado, "1.00", "2026-09-30"));
    await nuevo(gasto(m.categorias.mercado, "2.00", "2026-10-01"));
    expect((await statsOk(OCT)).totals.expenses).toBe("12.00");
    expect((await statsOk("from=2026-09&to=2026-09")).totals.expenses).toBe("1.00");
  });
});

describe("A-1 [c9] E-46 · montos grandes", () => {
  it("tres gastos de MAX en la misma categoría → expenses exacto (3 × MAX) como string, en el total, la categoría, el grupo y el titular", async () => {
    m = await buildWorld(p);
    const max = formatCents(MAX_AMOUNT_CENTS);
    for (const dia of ["10", "11", "12"])
      await nuevo(gasto(m.categorias.mercado, max, `2026-10-${dia}`));
    const triple = formatCents(MAX_AMOUNT_CENTS * 3n);
    const j = await statsOk(OCT);
    expect(j.totals.expenses).toBe(triple);
    expect(porCategoria(j)).toEqual({ [m.categorias.mercado]: triple });
    expect(porGrupo(j).needs).toBe(triple);
    expect(porTitular(j)[0]).toEqual(["Ana", triple]);
    sumasCuadran(j);
  });
});

// ───────────────────────────── 3. desgloses ─────────────────────────────

describe("D3 [c10] E-46 · los grupos", () => {
  it("con gastos solo en needs: las 4 entradas en el orden fijo, tres en 0.00", async () => {
    m = await buildWorld(p);
    await nuevo(gasto(m.categorias.mercado, "10.00", "2026-10-10"));
    expect((await statsOk(OCT)).byGroup).toEqual([
      { group: "needs", expenses: "10.00" },
      { group: "wants", expenses: "0.00" },
      { group: "savings", expenses: "0.00" },
      { group: "investment", expenses: "0.00" },
    ]);
    // Sin ningún gasto, también las cuatro.
    m = await buildWorld(p);
    expect((await statsOk(OCT)).byGroup.map((g) => g.group)).toEqual([
      "needs",
      "wants",
      "savings",
      "investment",
    ]);
  });
});

describe("RN-22 [c11] E-46 · mover una categoría de grupo", () => {
  it("gastos de Motos (wants) en octubre; E-34 la mueve a needs → todo sale en needs, en byGroup y en byCategory, igual que la consulta de referencia; ninguna fila de movement cambia", async () => {
    m = await buildWorld(p);
    const { motos } = m.categorias;
    await nuevo(gasto(motos, "60.00", "2026-10-10"));
    await nuevo(gasto(motos, "15.00", "2026-10-11"));
    const antes = await statsOk(OCT);
    expect(porGrupo(antes)).toMatchObject({ wants: "75.00", needs: "0.00" });
    const filas = await huella(m.X);
    expect((await cambiarGrupo(motos, "needs")).status).toBe(200);
    expect(await huella(m.X)).toBe(filas);
    const j = await statsOk(OCT);
    expect(porGrupo(j)).toEqual({
      needs: "75.00",
      wants: "0.00",
      savings: "0.00",
      investment: "0.00",
    });
    expect(j.byCategory).toEqual([
      { categoryId: motos, name: "Motos", group: "needs", archived: false, expenses: "75.00" },
    ]);
    // La consulta de referencia de F5-03 c7, escrita aquí: el grupo es el ACTUAL de la categoría.
    const ref = await p.$queryRaw<{ grupo: string; total: bigint }[]>`
      SELECT c."group"::text AS grupo,
             SUM(CASE WHEN mv.kind = 'expense' THEN mv.amount_cents ELSE -mv.amount_cents END)::bigint AS total
        FROM movement mv JOIN category c ON c.id = mv.category_id
       WHERE mv.space_id = ${m.X}::uuid AND mv.kind IN ('expense', 'refund') AND mv.voided_at IS NULL
         AND mv.occurred_on >= '2026-10-01' AND mv.occurred_on < '2026-11-01'
       GROUP BY c."group"`;
    expect(ref.map((r) => [r.grupo, formatCents(r.total)])).toEqual([["needs", "75.00"]]);
  });
});

describe("D4 [c12] E-46 · titulares", () => {
  it("Beto registra 100 en Nequi de Ana → cuenta a Ana; 90 en Conjunta → entero a «compartida» (no se prorratea): Ana 100, Beto 0, compartida 90, en ese orden", async () => {
    m = await buildWorld(p);
    await nuevo(gasto(m.categorias.mercado, "100.00", "2026-10-10"), m.beto.sesion);
    await nuevo(
      gasto(m.categorias.mercado, "90.00", "2026-10-11", { accountId: m.cuentas.conjunta }),
    );
    const j = await statsOk(OCT);
    expect(porTitular(j)).toEqual([
      ["Ana", "100.00"],
      ["Beto", "0.00"],
      ["compartida", "90.00"],
    ]);
    expect(j.byHolder[0]?.holder).toEqual({
      kind: "member",
      profileId: m.ana.id,
      displayName: "Ana",
    });
    expect(j.byHolder[2]?.holder).toEqual({ kind: "shared" });
    sumasCuadran(j);
    // Con el filtro holder, las demás entradas siguen ahí, en 0.
    const deBeto = await statsOk(`${OCT}&holder=${m.beto.id}`);
    expect(porTitular(deBeto)).toEqual([
      ["Ana", "0.00"],
      ["Beto", "0.00"],
      ["compartida", "0.00"],
    ]);
  });
});

describe("D4 [c13] E-46 · titular inactivo", () => {
  it("con la membresía de Beto terminada y un gasto suyo en el rango: una cuarta entrada para Beto, después de los activos; Σ byHolder = total; sin gastos suyos en el rango, no sale", async () => {
    m = await buildWorld(p);
    await nuevo(gasto(m.categorias.mercado, "100.00", "2026-10-10"));
    await nuevo(
      gasto(m.categorias.gatos, "45.00", "2026-10-11", { accountId: m.cuentas.bancoBeto }),
    );
    // Estado que v1 no produce (salir del espacio es v1.1): membresía terminada, con el dueño de la base (moneo_app no puede UPDATE).
    await dueno.query(
      "UPDATE membership SET ended_at = now() WHERE space_id = $1 AND profile_id = $2",
      [m.X, m.beto.id],
    );
    const j = await statsOk(OCT);
    expect(porTitular(j)).toEqual([
      ["Ana", "100.00"],
      ["compartida", "0.00"],
      ["Beto", "45.00"],
    ]);
    expect(j.byHolder[2]?.holder).toEqual({
      kind: "member",
      profileId: m.beto.id,
      displayName: "Beto",
    });
    sumasCuadran(j);
    // Septiembre: Beto no tiene nada que cuente → no aparece.
    expect(porTitular(await statsOk("from=2026-09&to=2026-09"))).toEqual([
      ["Ana", "0.00"],
      ["compartida", "0.00"],
    ]);
  });
});

describe("D2 [c14] E-46 · categorías", () => {
  it("un gasto de 50 y un reembolso de 50 aparece con 0.00; una sin movimientos no aparece; orden por expenses descendente y empate por nombre", async () => {
    m = await buildWorld(p);
    const { mercado, gatos, motos, ropa } = m.categorias;
    await nuevo(gasto(ropa, "50.00", "2026-10-10"));
    await nuevo(reembolso(ropa, "50.00", "2026-10-11"));
    await nuevo(gasto(motos, "80.00", "2026-10-12"));
    await nuevo(gasto(gatos, "80.00", "2026-10-13"));
    await nuevo(gasto(mercado, "120.00", "2026-10-14"));
    // Más empates en 80, creadas en orden INVERSO al alfabético: el desempate por name_key no puede salir del id ni de la creación.
    const extras: [string, string][] = [];
    for (const nombre of ["Zeta", "Beta", "Alfa"]) {
      const id = await nuevaCategoria(nombre, "needs");
      await nuevo(gasto(id, "80.00", "2026-10-15"));
      extras.push([nombre, "80.00"]);
    }
    const j = await statsOk(OCT);
    expect(j.byCategory.map((c) => [c.name, c.expenses])).toEqual([
      ["Mercado", "120.00"],
      ["Alfa", "80.00"],
      ["Beta", "80.00"],
      ["Gatos", "80.00"],
      ["Motos", "80.00"],
      ["Zeta", "80.00"],
      ["Ropa", "0.00"],
    ]);
    expect(j.byCategory.some((c) => c.categoryId === m.categorias.hogar)).toBe(false);
    sumasCuadran(j);
  });
});

// ───────────────────────────── 3b. filtros (c15 a c17) ─────────────────────────────

type Armado = {
  ids: Mundo;
  ajustes: string;
};
let a: Armado;

/**
 * Un mundo para c15, c16 y c17 (solo lecturas): en octubre —ingreso 500 en Nequi Ana y 300 en Conjunta; gastos de 100
 * (Mercado/Proteína) y 30 (Mercado/Aseo) en Nequi, 60 (Gatos) y 40 (Motos) en Bancolombia Beto, 90 (Mercado) en Conjunta;
 * reembolso de 10 (Mercado) en Nequi; transferencia de 200 de Nequi a Conjunta; ajustes +20 y −30 en una cuenta de Ana— y en
 * julio un gasto de 25 de Mercado en Nequi (para la tendencia).
 */
async function armarFiltros(): Promise<void> {
  // El `beforeEach` aún no corrió para el `beforeAll` del describe: se fija el reloj aquí.
  fijarReloj(() => AHORA_APP);
  m = await buildWorld(p);
  const { mercado, gatos, motos } = m.categorias;
  const { proteina, aseo } = m.subcategorias;
  await nuevo(ingreso("500.00", "2026-10-05"));
  await nuevo(ingreso("300.00", "2026-10-06", { accountId: m.cuentas.conjunta }));
  await nuevo(gasto(mercado, "100.00", "2026-10-10", { subcategoryId: proteina }));
  await nuevo(gasto(mercado, "30.00", "2026-10-11", { subcategoryId: aseo }));
  await nuevo(gasto(gatos, "60.00", "2026-10-12", { accountId: m.cuentas.bancoBeto }));
  await nuevo(gasto(motos, "40.00", "2026-10-13", { accountId: m.cuentas.bancoBeto }));
  await nuevo(gasto(mercado, "90.00", "2026-10-14", { accountId: m.cuentas.conjunta }));
  await nuevo(reembolso(mercado, "10.00", "2026-10-15"));
  await nuevo({
    kind: "transfer",
    amount: "200.00",
    fromAccountId: m.cuentas.nequiAna,
    toAccountId: m.cuentas.conjunta,
    occurredOn: "2026-10-16",
  });
  const aparte = await nuevaCuenta("Ajustes de Ana", "0.00");
  await ajustar(aparte, "20.00", "0.00");
  await ajustar(aparte, "-10.00", "20.00");
  await nuevo(gasto(mercado, "25.00", "2026-07-03"));
  a = { ids: m, ajustes: aparte };
}

describe("Filtros [c15] E-46 · cada filtro solo y combinados", () => {
  beforeAll(armarFiltros, 60_000);

  type Esperado = {
    consulta: string;
    expenses: string;
    categorias: Record<string, string>;
    grupos: Partial<Record<string, string>>;
  };
  it("cada filtro solo y dos combinados dan lo calculado a mano; una transferencia que toca la cuenta del filtro no cuenta; los tres desgloses suman el total", async () => {
    const { mercado, gatos, motos } = a.ids.categorias;
    const c = a.ids.cuentas;
    const cero = { needs: "0.00", wants: "0.00", savings: "0.00", investment: "0.00" };
    const casos: Esperado[] = [
      {
        consulta: "",
        expenses: "310.00",
        categorias: { [mercado]: "210.00", [gatos]: "60.00", [motos]: "40.00" },
        grupos: { needs: "270.00", wants: "40.00" },
      },
      {
        consulta: "group=needs",
        expenses: "270.00",
        categorias: { [mercado]: "210.00", [gatos]: "60.00" },
        grupos: { needs: "270.00" },
      },
      {
        consulta: "group=wants",
        expenses: "40.00",
        categorias: { [motos]: "40.00" },
        grupos: { wants: "40.00" },
      },
      {
        consulta: `categoryId=${mercado}`,
        expenses: "210.00",
        categorias: { [mercado]: "210.00" },
        grupos: { needs: "210.00" },
      },
      {
        consulta: `subcategoryId=${a.ids.subcategorias.proteina}`,
        expenses: "100.00",
        categorias: { [mercado]: "100.00" },
        grupos: { needs: "100.00" },
      },
      {
        consulta: `accountId=${c.nequiAna}`,
        expenses: "120.00",
        categorias: { [mercado]: "120.00" },
        grupos: { needs: "120.00" },
      },
      {
        consulta: `accountId=${c.conjunta}`,
        expenses: "90.00",
        categorias: { [mercado]: "90.00" },
        grupos: { needs: "90.00" },
      },
      {
        consulta: "holder=shared",
        expenses: "90.00",
        categorias: { [mercado]: "90.00" },
        grupos: { needs: "90.00" },
      },
      {
        consulta: `holder=${a.ids.beto.id}`,
        expenses: "100.00",
        categorias: { [gatos]: "60.00", [motos]: "40.00" },
        grupos: { needs: "60.00", wants: "40.00" },
      },
      {
        consulta: `holder=${a.ids.ana.id}`,
        expenses: "120.00",
        categorias: { [mercado]: "120.00" },
        grupos: { needs: "120.00" },
      },
      {
        consulta: "holder=shared&group=needs",
        expenses: "90.00",
        categorias: { [mercado]: "90.00" },
        grupos: { needs: "90.00" },
      },
      {
        consulta: `accountId=${c.nequiAna}&categoryId=${mercado}`,
        expenses: "120.00",
        categorias: { [mercado]: "120.00" },
        grupos: { needs: "120.00" },
      },
      {
        consulta: `categoryId=${mercado}&subcategoryId=${a.ids.subcategorias.proteina}`,
        expenses: "100.00",
        categorias: { [mercado]: "100.00" },
        grupos: { needs: "100.00" },
      },
    ];
    for (const e of casos) {
      const j = await statsOk(`${OCT}${e.consulta === "" ? "" : `&${e.consulta}`}`);
      expect(j.totals.expenses, e.consulta).toBe(e.expenses);
      expect(porCategoria(j), e.consulta).toEqual(e.categorias);
      expect(porGrupo(j), e.consulta).toEqual({ ...cero, ...e.grupos });
      sumasCuadran(j);
    }
    // La transferencia de 200 (Nequi → Conjunta) no cuenta ni como gasto ni como ingreso, aunque toque la cuenta del filtro.
    const sinTransfer = await statsOk(`${OCT}&accountId=${c.conjunta}`);
    expect(sinTransfer.totals).toMatchObject({ income: "300.00", expenses: "90.00" });
  });

  it("una subcategoría que no es de la categoría del filtro → resultado vacío, no error", async () => {
    const j = await statsOk(
      `${OCT}&categoryId=${a.ids.categorias.gatos}&subcategoryId=${a.ids.subcategorias.proteina}`,
    );
    expect(j.totals.expenses).toBe("0.00");
    expect(j.byCategory).toEqual([]);
  });
});

describe("D5 / EN-30 [c16] E-46 · ingresos y descuadre con filtros de categoría", () => {
  beforeAll(armarFiltros, 60_000);

  it("sin filtros: income 800, discrepancy −10", async () => {
    expect(dinero(await statsOk(OCT))).toMatchObject({ income: "800.00", discrepancy: "-10.00" });
  });

  it("con categoryId, group o subcategoryId → income y discrepancy son null (nunca 0.00); expenses sí se calcula", async () => {
    for (const filtro of [
      `categoryId=${a.ids.categorias.mercado}`,
      "group=needs",
      `subcategoryId=${a.ids.subcategorias.proteina}`,
      `categoryId=${a.ids.categorias.mercado}&accountId=${a.ids.cuentas.nequiAna}`,
    ]) {
      const j = await statsOk(`${OCT}&${filtro}`);
      expect(j.totals.income, filtro).toBeNull();
      expect(j.totals.discrepancy, filtro).toBeNull();
      expect(j.totals.expenses, filtro).not.toBe("0.00");
    }
  });

  it("con accountId u holder → solo los ingresos y ajustes de esas cuentas (0.00 si no hay)", async () => {
    const c = a.ids.cuentas;
    const esperado: [string, { income: string; discrepancy: string }][] = [
      [`accountId=${c.nequiAna}`, { income: "500.00", discrepancy: "0.00" }],
      [`accountId=${c.conjunta}`, { income: "300.00", discrepancy: "0.00" }],
      [`accountId=${a.ajustes}`, { income: "0.00", discrepancy: "-10.00" }],
      ["holder=shared", { income: "300.00", discrepancy: "0.00" }],
      [`holder=${a.ids.ana.id}`, { income: "500.00", discrepancy: "-10.00" }],
      [`holder=${a.ids.beto.id}`, { income: "0.00", discrepancy: "0.00" }],
    ];
    for (const [filtro, e] of esperado) {
      const t = (await statsOk(`${OCT}&${filtro}`)).totals;
      expect([t.income, t.discrepancy], filtro).toEqual([e.income, e.discrepancy]);
    }
  });
});

describe("D6 [c17] E-46 · tendencia", () => {
  beforeAll(armarFiltros, 60_000);

  it("sin trendCategoryId → trend es null", async () => {
    expect((await statsOk(OCT)).trend).toBeNull();
  });

  it("junio a noviembre con trendCategoryId=Mercado y gastos solo en julio (25) y octubre (210): 6 entradas ascendentes, cuatro en 0.00", async () => {
    const j = await statsOk(`from=2026-06&to=2026-11&trendCategoryId=${a.ids.categorias.mercado}`);
    expect(j.trend).toEqual({
      categoryId: a.ids.categorias.mercado,
      series: [
        { period: "2026-06", expenses: "0.00" },
        { period: "2026-07", expenses: "25.00" },
        { period: "2026-08", expenses: "0.00" },
        { period: "2026-09", expenses: "0.00" },
        { period: "2026-10", expenses: "210.00" },
        { period: "2026-11", expenses: "0.00" },
      ],
    });
  });

  it("aplica los demás filtros: con holder=Beto, solo los gastos de Beto (Mercado: ninguno); con categoryId=Gatos, todo en 0", async () => {
    const base = `from=2026-06&to=2026-11&trendCategoryId=${a.ids.categorias.mercado}`;
    const deBeto = await statsOk(`${base}&holder=${a.ids.beto.id}`);
    expect(deBeto.trend?.series.map((s) => s.expenses)).toEqual([
      "0.00",
      "0.00",
      "0.00",
      "0.00",
      "0.00",
      "0.00",
    ]);
    const deAna = await statsOk(`${base}&holder=${a.ids.ana.id}`);
    expect(deAna.trend?.series.map((s) => s.expenses)).toEqual([
      "0.00",
      "25.00",
      "0.00",
      "0.00",
      "120.00",
      "0.00",
    ]);
    const deGatos = await statsOk(`${base}&categoryId=${a.ids.categorias.gatos}`);
    expect(deGatos.trend?.series.map((s) => s.expenses)).toEqual([
      "0.00",
      "0.00",
      "0.00",
      "0.00",
      "0.00",
      "0.00",
    ]);
    // Mercado de Beto sí existe si se pide la tendencia de Gatos: 60 en octubre.
    const gatosDeBeto = await statsOk(
      `from=2026-10&to=2026-11&trendCategoryId=${a.ids.categorias.gatos}&holder=${a.ids.beto.id}`,
    );
    expect(gatosDeBeto.trend?.series).toEqual([
      { period: "2026-10", expenses: "60.00" },
      { period: "2026-11", expenses: "0.00" },
    ]);
  });

  it("una categoría archivada funciona igual", async () => {
    const { motos } = a.ids.categorias;
    // E-35 no archiva una categoría con disponible negativo: se le asignan 40 (E-42) antes.
    await asignar(motos, "2026-10", "40.00");
    const arch = await llamar(
      a.ids.ana.sesion,
      R.archivarCategoria.POST,
      "POST",
      `${B(a.ids.X)}/categories/${motos}/archive`,
      { spaceId: a.ids.X, categoryId: motos },
      { version: 1 },
    );
    expect(arch.status).toBe(200);
    const j = await statsOk(`from=2026-09&to=2026-10&trendCategoryId=${motos}`);
    expect(j.trend?.series).toEqual([
      { period: "2026-09", expenses: "0.00" },
      { period: "2026-10", expenses: "40.00" },
    ]);
  });
});

// ───────────────────────────── 4. una sola foto ─────────────────────────────

describe("H4 / M-4 [c18] E-46 · una sola foto", () => {
  it("corre en withSpaceRead: si otra conexión confirma un gasto de 100 después de su primera sentencia, la respuesta es igual a la de antes del gasto y cumple P-11", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await nuevo(gasto(mercado, "60.00", "2026-11-02"));
    await nuevo(gasto(gatos, "40.00", "2026-11-03", { accountId: m.cuentas.conjunta }));
    const antes = await statsOk(`from=2026-11&to=2026-11&trendCategoryId=${mercado}`);

    let abrir!: () => void;
    const compuerta = new Promise<void>((r) => (abrir = r));
    let pausada!: () => void;
    const llego = new Promise<void>((r) => (pausada = r));
    let sentencias = 0;
    // Pausa E-46 DESPUÉS de su primera sentencia (la del cuerpo; `SET TRANSACTION` va antes): el Proxy cuenta las consultas.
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
    const lectura = leerEstadisticas(
      { profileId: m.ana.id, spaceId: m.X, rol: "owner" },
      { from: "2026-11", to: "2026-11", trendCategoryId: mercado },
      {
        ahora: () => AHORA_APP,
        withSpaceRead: (id, fn) =>
          withSpaceRead(id, (tx, s) => fn(conPausa(tx) as typeof tx, s), p),
      },
    );
    // Si E-46 no usa `withSpaceRead` nunca llega a la pausa: falla con mensaje, no cuelga.
    let temporizador: NodeJS.Timeout | undefined;
    const plazo = new Promise<never>((_, rechazar) => {
      temporizador = setTimeout(() => rechazar(new Error("E-46 no pasó por withSpaceRead")), 5_000);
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
    // Otra conexión confirma un gasto de 100 en Mercado (por SQL: ya confirmado al volver).
    try {
      await p.movement.create({
        data: {
          spaceId: m.X,
          kind: "expense",
          direction: "outflow",
          amountCents: 10_000n,
          accountId: m.cuentas.nequiAna,
          categoryId: mercado,
          occurredOn: new Date("2026-11-04T00:00:00.000Z"),
          createdById: m.ana.id,
          updatedById: m.ana.id,
        },
      });
    } finally {
      abrir();
    }
    const j = (await lectura) as unknown as StatsJ;
    expect(sentencias).toBeGreaterThanOrEqual(2);
    expect(j).toEqual(antes);
    sumasCuadran(j);
    expect(j.totals.expenses).toBe("100.00");
    // Y una lectura nueva SÍ ve el gasto: la pausa no fue una ilusión.
    expect((await statsOk("from=2026-11&to=2026-11")).totals.expenses).toBe("200.00");
  });
});
