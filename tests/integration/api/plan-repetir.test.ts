/**
 * F5-05c · E-44 (vista previa de «repetir mes anterior») y E-45 (confirmarla) por su route.ts de verdad (manejar + withPolicy +
 * servicio + repositorio) contra Postgres real como `moneo_app`. Casos 47 a 55, 48b, 52b, 55b y la parte de integración del 60 de
 * `Claude outputs/F5-05c/casos.md`; el 56 y la parte pura de 48b, 52b y 55b están en `src/domain/plan/*.test.ts`; el 57, en el
 * dominio y `propiedad-servicios.test.ts`; el 58, en `plan-diferencial.test.ts`. Cada título lleva su origen y su número de caso.
 *
 * Reloj de la app fijado en 2026-11-20 (Bogotá) salvo el caso 55b (2026-01-15); se suelta en `afterEach`. Ingresos, gastos y
 * anulaciones por la API (E-29, E-31); categorías nuevas por E-33 y archivadas por E-35; **las asignaciones, por E-42** (y el mover,
 * por E-43); repetir mes, por E-45. No hay nada por SQL: la API produce todos los estados de estos casos. PA, D y las celdas se
 * comprueban con el SQL de referencia escrito AQUÍ (nunca solo con la respuesta). La sesión es un doble (`fijarVerificador`); la
 * membresía, el bloqueo y los índices son reales.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { CUERPO_404 } from "@/server/shared/http/problem";
import { fijarReloj } from "@/server/shared/reloj";
import { RUTAS, type DefinicionRuta } from "@/contracts/shared/routes";
import { carrera, conQuien } from "./_carrera";
import { buildWorld, clientePrueba, URL_APP, type Mundo } from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");
const CABECERA = ["Idempotency", "Key"].join("-");
/** El reloj de la app: 2026-11-20 12:00 en Bogotá. */
const AHORA_APP = new Date("2026-11-20T17:00:00.000Z");
/** Otro reloj, para el cruce de año (c55b): 2026-01-15 12:00 en Bogotá. */
const AHORA_ENERO = new Date("2026-01-15T17:00:00.000Z");
const OCT = "2026-10";
const NOV = "2026-11";

type Args = { params?: Promise<Record<string, string>> };
type Ruta = (peticion: Request, args?: Args) => Promise<Response>;
type Rutas = {
  plan: { GET: Ruta };
  celda: { PUT: Ruta };
  mover: { POST: Ruta };
  repetir: { GET: Ruta; POST: Ruta; maxDuration: number };
  movimientos: { POST: Ruta };
  anular: { POST: Ruta };
  categorias: { GET: Ruta; POST: Ruta };
  archivar: { POST: Ruta };
};
let R: Rutas;
let p: PrismaClient;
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
    repetir: await import(`${base}/plan/[period]/repeat-previous/route`),
    movimientos: await import(`${base}/movements/route`),
    anular: await import(`${base}/movements/[movementId]/void/route`),
    categorias: await import(`${base}/categories/route`),
    archivar: await import(`${base}/categories/[categoryId]/archive/route`),
  };
  p = clientePrueba();
  // Calienta el pool de la app (R84: la primera conexión de un archivo a veces tarda más que el plazo).
  m = await buildWorld(p);
  await plan(m.ana.sesion, NOV);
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
  await p.$disconnect();
});

// ───────────────────────────── ayudantes ─────────────────────────────

type Quien = Sesion | null;
const como = (s: Quien) => fijarVerificador(() => Promise.resolve(s));

type ItemJ = { categoryId: string; name: string; amount: string };
type VistaJ = {
  period: string;
  previousPeriod: string;
  fingerprint: string;
  items: ItemJ[];
  total: string;
  unassignedNow: string;
  unassignedAfter: string;
  shortfall: string;
  emptyReason: string | null;
};
type RepetidoJ = { created: number; unassigned: string };
type ProblemaJ = {
  code: string;
  status: number;
  field?: string;
  shortfall?: string;
  preview?: VistaJ;
  errors?: { field: string; rule: string }[];
};
type CeldaJ = { categoryId: string; period: string; amount: string; version: number | null };

const cuerpo = async <T>(res: Response) => (await res.json()) as T;
const centavos = (pesos: number) => BigInt(Math.round(pesos * 100));
const B = (X: string) => `/api/v1/spaces/${X}`;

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

/** E-41 (solo para calentar conexiones). */
const plan = (s: Quien, period: string, spaceId = m?.X ?? "") =>
  llamar(s, R.plan.GET, "GET", `${B(spaceId)}/plan/${period}`, { spaceId, period });
const rutaRepetir = (X: string, period: string) => `${B(X)}/plan/${period}/repeat-previous`;
/** E-44. */
const previa = (s: Quien, period: string, X = m.X) =>
  llamar(s, R.repetir.GET, "GET", rutaRepetir(X, period), { spaceId: X, period });
async function previaOk(period: string, quien: Quien = m.ana.sesion): Promise<VistaJ> {
  const res = await previa(quien, period);
  expect(res.status, `E-44 de ${period}`).toBe(200);
  return cuerpo<VistaJ>(res);
}
/** E-45. */
const repite = (s: Quien, period: string, datos: unknown, X = m.X) =>
  llamar(s, R.repetir.POST, "POST", rutaRepetir(X, period), { spaceId: X, period }, datos);
async function repiteOk(
  huella: string,
  period = NOV,
  quien: Quien = m.ana.sesion,
): Promise<RepetidoJ> {
  const res = await repite(quien, period, { fingerprint: huella });
  expect(res.status, `E-45 de ${period}`).toBe(200);
  return cuerpo<RepetidoJ>(res);
}
/** E-42 (siempre 200). */
async function fijarOk(
  categoryId: string,
  amount: string,
  version: number | null,
  period = NOV,
  quien: Quien = m.ana.sesion,
): Promise<CeldaJ> {
  const res = await llamar(
    quien,
    R.celda.PUT,
    "PUT",
    `${B(m.X)}/plan/${period}/allocations/${categoryId}`,
    { spaceId: m.X, period, categoryId },
    { amount, version },
  );
  expect(res.status, `E-42 ${amount} (v${version}) en ${period}`).toBe(200);
  return (await cuerpo<{ cell: CeldaJ }>(res)).cell;
}
/** E-43 (siempre 200). */
async function mueveOk(
  from: string,
  to: string,
  amount: string,
  fv: number,
  tv: number,
  period: string,
) {
  const res = await llamar(
    m.ana.sesion,
    R.mover.POST,
    "POST",
    `${B(m.X)}/plan/${period}/allocation-moves`,
    { spaceId: m.X, period },
    { fromCategoryId: from, toCategoryId: to, amount, fromVersion: fv, toVersion: tv },
  );
  expect(res.status, "E-43").toBe(200);
}
/** E-29. */
async function nuevoMov(datos: unknown): Promise<{ id: string; version: number }> {
  const res = await llamar(
    m.ana.sesion,
    R.movimientos.POST,
    "POST",
    `${B(m.X)}/movements`,
    { spaceId: m.X },
    datos,
    { [CABECERA]: randomUUID() },
  );
  expect(res.status, JSON.stringify(datos)).toBe(201);
  return (await cuerpo<{ movement: { id: string; version: number } }>(res)).movement;
}
const ingreso = (monto: string, fecha = "2026-11-02") =>
  nuevoMov({ kind: "income", amount: monto, accountId: m.cuentas.conjunta, occurredOn: fecha });
const anularMov = (id: string, version: number) =>
  llamar(
    m.ana.sesion,
    R.anular.POST,
    "POST",
    `${B(m.X)}/movements/${id}/void`,
    { spaceId: m.X, movementId: id },
    { version },
  );
/** E-33. */
async function nuevaCategoria(name: string, group = "needs"): Promise<string> {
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
/** E-35. */
const archivarCategoria = (id: string, version = 1) =>
  llamar(
    m.ana.sesion,
    R.archivar.POST,
    "POST",
    `${B(m.X)}/categories/${id}/archive`,
    { spaceId: m.X, categoryId: id },
    { version },
  );

// ───────── SQL de referencia y huella esperada, escritos AQUÍ; independientes de `plan.repo.ts` y del dominio ─────────

/** PA = E − Σ de TODAS las asignaciones (RN-03). */
async function refPA(spaceId: string): Promise<bigint> {
  const [f] = await p.$queryRaw<{ pa: bigint }[]>`
    SELECT ((SELECT COALESCE(SUM(opening_balance_cents), 0) FROM account
              WHERE space_id = ${spaceId}::uuid AND deleted_at IS NULL)
          + (SELECT COALESCE(SUM(amount_cents), 0) FROM movement
              WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL AND kind = 'income')
          + (SELECT COALESCE(SUM(CASE WHEN direction = 'outflow' THEN -amount_cents ELSE amount_cents END), 0)
               FROM movement WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL
                AND kind IN ('balance_adjustment', 'closing_adjustment'))
          - (SELECT COALESCE(SUM(amount_cents), 0) FROM allocation WHERE space_id = ${spaceId}::uuid))::bigint AS pa`;
  return f!.pa;
}
/** D(c, p) con `siguiente` = primer día del mes que sigue a `periodo` (solo asignaciones y gastos, sin anulados). */
async function refD(cat: string, periodo: string, siguiente: string): Promise<bigint> {
  const [f] = await p.$queryRaw<{ d: bigint }[]>`
    SELECT ((SELECT COALESCE(SUM(a.amount_cents), 0) FROM allocation a
              WHERE a.category_id = ${cat}::uuid AND a.period <= ${periodo}::date)
          - (SELECT COALESCE(SUM(CASE WHEN m.kind = 'expense' THEN m.amount_cents ELSE -m.amount_cents END), 0)
               FROM movement m
              WHERE m.category_id = ${cat}::uuid AND m.kind IN ('expense', 'refund')
                AND m.voided_at IS NULL AND m.occurred_on < ${siguiente}::date))::bigint AS d`;
  return f!.d;
}
/** La celda (categoría, periodo) tal como está en la base, o `null`. */
async function celdaSql(cat: string, periodo: string) {
  return p.allocation.findFirst({
    where: { categoryId: cat, period: new Date(`${periodo}T00:00:00.000Z`) },
    select: { id: true, amountCents: true, version: true, updatedById: true },
  });
}
/** Las auditorías de `allocation` del espacio. */
const auditorias = (spaceId: string) =>
  p.auditEvent.findMany({
    where: { spaceId, entity: "allocation" },
    orderBy: { occurredAt: "asc" },
    select: { id: true, entityId: true, action: true, changes: true, actorId: true },
  });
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
/** c56: SHA-256 de `${categoryId}:${centavos}` ordenadas por categoryId y unidas con `\n` (escrito aparte del dominio). */
function huellaEsperada(items: readonly ItemJ[]): string {
  const lineas = items
    .map((i) => ({ id: i.categoryId, c: BigInt(i.amount.replace(".", "")) }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((x) => `${x.id}:${x.c}`);
  return createHash("sha256").update(lineas.join("\n")).digest("hex");
}
const nombres = (v: VistaJ) => v.items.map((i) => `${i.name} ${i.amount}`);

// ───────────────────────────── 1. vista previa y confirmación ─────────────────────────────

describe("F5-05c UC-23 · repetir el mes anterior (E-44 y E-45)", () => {
  it("UC-23 [c47]: octubre con Mercado 600, Gatos 50 y Arriendo 900; noviembre con Gatos 30 y PA 2.000 → la vista previa copia Mercado y Arriendo (1.500) y E-45 crea 2 sin tocar Gatos", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    const arriendo = await nuevaCategoria("Arriendo");
    await ingreso("3580.00");
    await fijarOk(mercado, "600.00", null, OCT);
    await fijarOk(gatos, "50.00", null, OCT);
    await fijarOk(arriendo, "900.00", null, OCT);
    const gatosNov = await fijarOk(gatos, "30.00", null, NOV);
    expect(await refPA(m.X)).toBe(centavos(2000));

    const v = await previaOk(NOV);
    expect(v).toMatchObject({
      period: NOV,
      previousPeriod: OCT,
      total: "1500.00",
      unassignedNow: "2000.00",
      unassignedAfter: "500.00",
      shortfall: "0.00",
      emptyReason: null,
    });
    // El orden es el de E-41 (`name_key`, id): Arriendo antes que Mercado.
    expect(v.items).toEqual([
      { categoryId: arriendo, name: "Arriendo", amount: "900.00" },
      { categoryId: mercado, name: "Mercado", amount: "600.00" },
    ]);
    expect(v.fingerprint).toBe(huellaEsperada(v.items));
    // E-44 no escribe.
    const antes = await huella(m.X);
    await previaOk(NOV);
    expect(await huella(m.X)).toBe(antes);

    const auditoriasAntes = new Set((await auditorias(m.X)).map((a) => a.id));
    const r = await repiteOk(v.fingerprint);
    expect(r).toEqual({ created: 2, unassigned: "500.00" });
    // SQL: las dos celdas nuevas (version 1) con el neto de octubre, y Gatos sigue en 30 (misma version).
    expect(await celdaSql(mercado, "2026-11-01")).toMatchObject({
      amountCents: 60_000n,
      version: 1,
    });
    expect(await celdaSql(arriendo, "2026-11-01")).toMatchObject({
      amountCents: 90_000n,
      version: 1,
      updatedById: m.ana.id,
    });
    expect(await celdaSql(gatos, "2026-11-01")).toMatchObject({
      amountCents: 3_000n,
      version: gatosNov.version,
    });
    expect(await refPA(m.X)).toBe(centavos(500));
    expect(await refD(mercado, "2026-11-01", "2026-12-01")).toBe(centavos(1200));
    // Una auditoría `allocation/create` por celda escrita, con [null, después] en centavos.
    const nuevas = (await auditorias(m.X)).filter((a) => !auditoriasAntes.has(a.id));
    expect(nuevas.map((a) => `${a.action} ${JSON.stringify(a.changes)}`).sort()).toEqual([
      `create ${JSON.stringify({ amount_cents: [null, "60000"] })}`,
      `create ${JSON.stringify({ amount_cents: [null, "90000"] })}`,
    ]);
    expect(new Set(nuevas.map((a) => a.actorId))).toEqual(new Set([m.ana.id]));
  });

  it("UC-23 A1 [c48]: con PA 500 y un total de 650 → la vista previa dice shortfall 150 y PA después −150; E-45 responde 409 insufficient_unassigned (shortfall 150) y no crea nada", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    await ingreso("1150.00");
    await fijarOk(mercado, "650.00", null, OCT);
    expect(await refPA(m.X)).toBe(centavos(500));
    const v = await previaOk(NOV);
    expect(v).toMatchObject({
      total: "650.00",
      unassignedNow: "500.00",
      unassignedAfter: "-150.00",
      shortfall: "150.00",
    });
    const antes = await huella(m.X);
    const res = await repite(m.ana.sesion, NOV, { fingerprint: v.fingerprint });
    expect(res.status).toBe(409);
    const j = await cuerpo<ProblemaJ>(res);
    expect([j.code, j.shortfall]).toEqual(["insufficient_unassigned", "150.00"]);
    expect(await huella(m.X)).toBe(antes);
    expect(await celdaSql(mercado, "2026-11-01")).toBeNull();
  });

  it("P2 [c48b]: con PA −100 y un total de 500 → unassignedAfter −600 y shortfall 600; E-45 responde 409 con shortfall 600", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("600.00");
    const extra = await ingreso("100.00");
    await fijarOk(mercado, "500.00", null, OCT);
    await fijarOk(gatos, "100.00", null, OCT);
    await fijarOk(gatos, "100.00", null, NOV);
    expect(await refPA(m.X)).toBe(0n);
    // RN-17: anular un ingreso puede dejar PA negativo (−100).
    expect((await anularMov(extra.id, extra.version)).status).toBe(200);
    expect(await refPA(m.X)).toBe(centavos(-100));

    const v = await previaOk(NOV);
    expect(nombres(v)).toEqual(["Mercado 500.00"]);
    expect(v).toMatchObject({
      total: "500.00",
      unassignedNow: "-100.00",
      unassignedAfter: "-600.00",
      shortfall: "600.00",
    });
    const antes = await huella(m.X);
    const res = await repite(m.ana.sesion, NOV, { fingerprint: v.fingerprint });
    expect(res.status).toBe(409);
    const j = await cuerpo<ProblemaJ>(res);
    expect([j.code, j.shortfall]).toEqual(["insufficient_unassigned", "600.00"]);
    expect(await huella(m.X)).toBe(antes);
  });

  it("UC-23 A5 (S7) [c49]: en octubre se movieron 100 de Gatos a Mercado (Mercado 700, Gatos −50) → solo se copia Mercado 700", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("2000.00");
    await fijarOk(mercado, "600.00", null, OCT);
    await fijarOk(gatos, "50.00", null, OCT);
    await mueveOk(gatos, mercado, "100.00", 1, 1, OCT);
    expect((await celdaSql(gatos, "2026-10-01"))!.amountCents).toBe(-5_000n);
    expect((await celdaSql(mercado, "2026-10-01"))!.amountCents).toBe(70_000n);
    const v = await previaOk(NOV);
    expect(nombres(v)).toEqual(["Mercado 700.00"]);
    expect(v.total).toBe("700.00");
    expect(await repiteOk(v.fingerprint)).toMatchObject({ created: 1 });
    expect((await celdaSql(mercado, "2026-11-01"))!.amountCents).toBe(70_000n);
    expect(await celdaSql(gatos, "2026-11-01")).toBeNull();
  });

  it("UC-23 A4 (M-10) [c50]: Gatos asignado en 50 y luego en 0 en noviembre → es elegible, recibe 50 y su celda se actualiza con version + 1; con −20 queda excluida", async () => {
    m = await buildWorld(p);
    const { gatos, motos } = m.categorias;
    await ingreso("2000.00");
    await fijarOk(gatos, "50.00", null, OCT);
    await fijarOk(motos, "50.00", null, OCT);
    await fijarOk(gatos, "50.00", null, NOV);
    const enCero = await fijarOk(gatos, "0.00", 1, NOV);
    expect(enCero.version).toBe(2);
    // Motos con −20 en noviembre (una celda negativa la excluye).
    await fijarOk(motos, "-20.00", null, NOV);

    const v = await previaOk(NOV);
    expect(nombres(v)).toEqual(["Gatos 50.00"]);
    const auditoriasAntes = new Set((await auditorias(m.X)).map((a) => a.id));
    expect(await repiteOk(v.fingerprint)).toMatchObject({ created: 1 });
    expect(await celdaSql(gatos, "2026-11-01")).toMatchObject({ amountCents: 5_000n, version: 3 });
    expect(await celdaSql(motos, "2026-11-01")).toMatchObject({ amountCents: -2_000n, version: 1 });
    const nuevas = (await auditorias(m.X)).filter((a) => !auditoriasAntes.has(a.id));
    expect(nuevas.map((a) => `${a.action} ${JSON.stringify(a.changes)}`)).toEqual([
      `update ${JSON.stringify({ amount_cents: ["0", "5000"] })}`,
    ]);

    // Y Gatos con −20 en noviembre queda excluida: la celda negativa no se toca y no hay nada que repetir.
    m = await buildWorld(p);
    await ingreso("2000.00");
    await fijarOk(m.categorias.gatos, "50.00", null, OCT);
    await fijarOk(m.categorias.gatos, "-20.00", null, NOV);
    const negativa = await previaOk(NOV);
    expect(negativa.items).toEqual([]);
    expect(negativa.emptyReason).toBe("all_already_allocated");
    expect(await repiteOk(negativa.fingerprint)).toMatchObject({ created: 0 });
    expect(await celdaSql(m.categorias.gatos, "2026-11-01")).toMatchObject({
      amountCents: -2_000n,
      version: 1,
    });
  });

  it("UC-23 A3 [c51]: una categoría con neto de octubre > 0 archivada en noviembre queda excluida (y si era la única, la razón es no_previous_allocations)", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("2000.00");
    await fijarOk(mercado, "600.00", null, OCT);
    await fijarOk(gatos, "50.00", null, OCT);
    expect((await archivarCategoria(gatos)).status).toBe(200);
    const v = await previaOk(NOV);
    expect(nombres(v)).toEqual(["Mercado 600.00"]);
    expect(await repiteOk(v.fingerprint)).toMatchObject({ created: 1 });
    // Archivar Gatos devolvió su D a PA con una celda de noviembre en −50; la repetición no la toca.
    expect((await celdaSql(gatos, "2026-11-01"))!.amountCents).toBe(-5_000n);

    // Archivada SIN celda de noviembre (D = 0 al archivar: se gastó todo lo asignado): lo único que la excluye es estar archivada.
    m = await buildWorld(p);
    await ingreso("2000.00");
    await fijarOk(m.categorias.mercado, "600.00", null, OCT);
    await fijarOk(m.categorias.gatos, "50.00", null, OCT);
    await nuevoMov({
      kind: "expense",
      amount: "50.00",
      accountId: m.cuentas.nequiAna,
      categoryId: m.categorias.gatos,
      occurredOn: "2026-11-05",
    });
    expect((await archivarCategoria(m.categorias.gatos)).status).toBe(200);
    expect(await celdaSql(m.categorias.gatos, "2026-11-01")).toBeNull();
    expect(nombres(await previaOk(NOV))).toEqual(["Mercado 600.00"]);

    // P1 [c52b]: octubre con netos > 0 SOLO en categorías hoy archivadas → no_previous_allocations.
    m = await buildWorld(p);
    await ingreso("2000.00");
    await fijarOk(m.categorias.gatos, "50.00", null, OCT);
    expect((await archivarCategoria(m.categorias.gatos)).status).toBe(200);
    const sola = await previaOk(NOV);
    expect(sola.items).toEqual([]);
    expect(sola.emptyReason).toBe("no_previous_allocations");
  });

  it("UC-23 A2 [c52]: sin asignaciones en octubre → no_previous_allocations y E-45 → 200 { created: 0 }; con todas ya asignadas en noviembre → all_already_allocated", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("1000.00");
    const sinNada = await previaOk(NOV);
    expect(sinNada).toMatchObject({
      items: [],
      total: "0.00",
      unassignedNow: "1000.00",
      unassignedAfter: "1000.00",
      shortfall: "0.00",
      emptyReason: "no_previous_allocations",
    });
    // La huella del conjunto vacío es fija: SHA-256 de la cadena vacía.
    expect(sinNada.fingerprint).toBe(huellaEsperada([]));
    const antes = await huella(m.X);
    expect(await repiteOk(sinNada.fingerprint)).toEqual({ created: 0, unassigned: "1000.00" });
    expect(await huella(m.X)).toBe(antes);

    await fijarOk(mercado, "600.00", null, OCT);
    await fijarOk(gatos, "50.00", null, OCT);
    await fijarOk(mercado, "100.00", null, NOV);
    await fijarOk(gatos, "-5.00", null, NOV);
    const todas = await previaOk(NOV);
    expect(todas.items).toEqual([]);
    expect(todas.emptyReason).toBe("all_already_allocated");
    const antes2 = await huella(m.X);
    expect(await repiteOk(todas.fingerprint)).toMatchObject({ created: 0 });
    expect(await huella(m.X)).toBe(antes2);
  });

  it("UC-23 A6 [c53]: tras leer la vista previa, Beto pone Arriendo de noviembre en 100 por E-42 → E-45 con la huella vieja responde 409 preview_stale con la vista nueva (sin Arriendo) y no crea nada", async () => {
    m = await buildWorld(p);
    const { mercado } = m.categorias;
    const arriendo = await nuevaCategoria("Arriendo");
    await ingreso("3000.00");
    await fijarOk(mercado, "600.00", null, OCT);
    await fijarOk(arriendo, "900.00", null, OCT);
    const vieja = await previaOk(NOV);
    expect(nombres(vieja)).toEqual(["Arriendo 900.00", "Mercado 600.00"]);
    await fijarOk(arriendo, "100.00", null, NOV, m.beto.sesion);

    const antes = await huella(m.X);
    const res = await repite(m.ana.sesion, NOV, { fingerprint: vieja.fingerprint });
    expect(res.status).toBe(409);
    const j = await cuerpo<ProblemaJ>(res);
    expect(j.code).toBe("preview_stale");
    expect(nombres(j.preview!)).toEqual(["Mercado 600.00"]);
    expect(j.preview!.fingerprint).not.toBe(vieja.fingerprint);
    // La vista que viaja es la que daría E-44 ahora.
    expect(j.preview).toEqual(await previaOk(NOV));
    expect(await huella(m.X)).toBe(antes);
    // Con la huella nueva, sí.
    expect(await repiteOk(j.preview!.fingerprint)).toMatchObject({ created: 1 });
  });

  it("UC-23 A6 [c53] (M2): si solo cambió PA y todavía alcanza → 200 (la huella no incluye PA)", async () => {
    m = await buildWorld(p);
    const { mercado, motos } = m.categorias;
    await ingreso("2000.00");
    await fijarOk(mercado, "600.00", null, OCT);
    const v = await previaOk(NOV);
    expect(v.unassignedNow).toBe("1400.00");
    // Cambia PA hacia abajo (asignar Motos en noviembre) y hacia arriba (otro ingreso): Motos no tiene neto en octubre.
    await fijarOk(motos, "100.00", null, NOV);
    await ingreso("50.00");
    expect(await refPA(m.X)).toBe(centavos(1350));
    const ahora = await previaOk(NOV);
    expect(ahora.fingerprint).toBe(v.fingerprint);
    expect(ahora.unassignedNow).toBe("1350.00");
    expect(await repiteOk(v.fingerprint)).toEqual({ created: 1, unassigned: "750.00" });
  });

  it("UC-23 A6 [c53] (tabla #7 antes de #8): huella vieja y PA insuficiente a la vez → preview_stale, nunca insufficient_unassigned; y si solo cambió PA y YA NO alcanza → insufficient_unassigned", async () => {
    m = await buildWorld(p);
    const { mercado, gatos, motos } = m.categorias;
    await ingreso("1000.00");
    await fijarOk(mercado, "300.00", null, OCT);
    const v = await previaOk(NOV);
    expect(v.shortfall).toBe("0.00");
    // Solo cambia PA (Motos no tiene neto en octubre): 700 − 500 = 200 < 300, ya no alcanza; la huella sigue igual.
    await fijarOk(motos, "500.00", null, NOV);
    expect((await previaOk(NOV)).fingerprint).toBe(v.fingerprint);
    const sinPa = await repite(m.ana.sesion, NOV, { fingerprint: v.fingerprint });
    expect(sinPa.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(sinPa)).code).toBe("insufficient_unassigned");
    // Ahora también cambia el conjunto (Gatos entra, PA 160 < 340): huella vieja Y PA insuficiente → gana preview_stale.
    await fijarOk(gatos, "40.00", null, OCT);
    const stale = await repite(m.ana.sesion, NOV, { fingerprint: v.fingerprint });
    expect(stale.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(stale)).code).toBe("preview_stale");
  });

  it("UC-23 A7 [c54] (D5): E-45 dos veces con la misma huella → la segunda responde 200 { created: 0 } y no escribe nada", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("2000.00");
    await fijarOk(mercado, "600.00", null, OCT);
    await fijarOk(gatos, "50.00", null, OCT);
    const v = await previaOk(NOV);
    expect(await repiteOk(v.fingerprint)).toEqual({ created: 2, unassigned: "700.00" });
    const despuesDeLaPrimera = await huella(m.X);
    // El conjunto recalculado es vacío: 200 sin importar la huella (la recibida ya no coincide con la del conjunto vacío).
    expect(await repiteOk(v.fingerprint)).toEqual({ created: 0, unassigned: "700.00" });
    expect(await huella(m.X)).toBe(despuesDeLaPrimera);
    expect(await refPA(m.X)).toBe(centavos(700));
  });

  it("UC-23 A7 [c54] (D5): dos E-45 simultáneos con la misma huella (dos conexiones, carrera) → uno crea n y el otro responde { created: 0 }; nunca celdas duplicadas ni sumadas", async () => {
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("2000.00");
    await fijarOk(mercado, "600.00", null, OCT);
    await fijarOk(gatos, "50.00", null, OCT);
    const v = await previaOk(NOV);
    const pedir = () =>
      conQuien(
        R.repetir.POST,
        rutaRepetir(m.X, NOV),
        { spaceId: m.X, period: NOV },
        { fingerprint: v.fingerprint },
      );
    // R83: las conexiones de las rutas se abren ANTES de tomar el bloqueo, para que los 2 s midan solo la espera.
    const calentar = () => Promise.all([plan(m.ana.sesion, NOV), plan(m.beto.sesion, NOV)]);
    const res = await carrera(
      p,
      m,
      [pedir(), pedir()],
      { p0: m.ana.sesion, p1: m.beto.sesion },
      calentar,
    );
    expect(res.map((r) => r.status)).toEqual([200, 200]);
    const cuerpos = await Promise.all(res.map((r) => cuerpo<RepetidoJ>(r)));
    expect(cuerpos.map((c) => c.created).sort()).toEqual([0, 2]);
    expect(cuerpos.every((c) => c.unassigned === "700.00")).toBe(true);
    const celdas = await p.allocation.findMany({
      where: { spaceId: m.X, period: new Date("2026-11-01T00:00:00.000Z") },
      select: { categoryId: true, amountCents: true, version: true },
    });
    expect(celdas.map((c) => `${c.categoryId} ${c.amountCents} v${c.version}`).sort()).toEqual(
      [`${mercado} 60000 v1`, `${gatos} 5000 v1`].sort(),
    );
    expect(await refPA(m.X)).toBe(centavos(700));
  });

  it("D6 [c55]: 2000-01 (no tiene periodo anterior) y un periodo futuro → 422 period_out_of_range, también con huella inventada; periodo mal formado → 400 con field period", async () => {
    m = await buildWorld(p);
    const huellaCualquiera = "a".repeat(64);
    for (const periodo of ["2000-01", "2026-12", "2027-01"]) {
      const get = await previa(m.ana.sesion, periodo);
      expect([get.status, (await cuerpo<ProblemaJ>(get)).code]).toEqual([
        422,
        "period_out_of_range",
      ]);
      const post = await repite(m.ana.sesion, periodo, { fingerprint: huellaCualquiera });
      expect([post.status, (await cuerpo<ProblemaJ>(post)).code]).toEqual([
        422,
        "period_out_of_range",
      ]);
    }
    // 2000-02 SÍ tiene periodo anterior en rango (2000-01): 200.
    expect((await previa(m.ana.sesion, "2000-02")).status).toBe(200);
    for (const malo of ["2026-13", "2026-1", "abc", "2026-11-01"]) {
      for (const res of [
        await previa(m.ana.sesion, malo),
        await repite(m.ana.sesion, malo, { fingerprint: huellaCualquiera }),
      ]) {
        expect(res.status, malo).toBe(400);
        expect((await cuerpo<ProblemaJ>(res)).errors).toEqual([
          { field: "period", rule: "invalid_period" },
        ]);
      }
    }
  });

  it("D6 [c55]: la huella que no tiene 64 hexadecimales en minúscula, un campo extra o un cuerpo vacío → 400 invalid_request (aun con un periodo futuro: el esquema va antes que el rango); sin escribir", async () => {
    m = await buildWorld(p);
    await ingreso("1000.00");
    await fijarOk(m.categorias.mercado, "600.00", null, OCT);
    const antes = await huella(m.X);
    const buena = "0123456789abcdef".repeat(4);
    expect(buena).toHaveLength(64);
    const malos: [string, unknown][] = [
      ["63 caracteres", { fingerprint: buena.slice(1) }],
      ["65 caracteres", { fingerprint: `${buena}a` }],
      ["mayúsculas", { fingerprint: buena.toUpperCase() }],
      ["no hexadecimal", { fingerprint: `${buena.slice(1)}g` }],
      ["vacía", { fingerprint: "" }],
      ["no es texto", { fingerprint: 123 }],
      ["campo extra", { fingerprint: buena, extra: 1 }],
      ["sin huella", {}],
    ];
    for (const [que, datos] of malos) {
      const res = await repite(m.ana.sesion, NOV, datos);
      expect([que, res.status, (await cuerpo<ProblemaJ>(res)).code]).toEqual([
        que,
        400,
        "invalid_request",
      ]);
    }
    const futuro = await repite(m.ana.sesion, "2026-12", { fingerprint: "xx" });
    expect(futuro.status).toBe(400);
    expect(await huella(m.X)).toBe(antes);
  });

  it("P3 [c55b]: con el reloj en 2026-01-15, E-44 de 2026-01 copia los netos de 2025-12 (cruce de año)", async () => {
    fijarReloj(() => AHORA_ENERO);
    m = await buildWorld(p);
    const { mercado, gatos } = m.categorias;
    await ingreso("1000.00", "2026-01-02");
    await fijarOk(mercado, "300.00", null, "2025-12", m.ana.sesion);
    await fijarOk(gatos, "40.00", null, "2025-11", m.ana.sesion);
    const v = await previaOk("2026-01");
    expect(v.previousPeriod).toBe("2025-12");
    expect(nombres(v)).toEqual(["Mercado 300.00"]);
    expect(await repiteOk(v.fingerprint, "2026-01")).toMatchObject({ created: 1 });
    expect((await celdaSql(mercado, "2026-01-01"))!.amountCents).toBe(30_000n);
    expect(await celdaSql(gatos, "2026-01-01")).toBeNull();
  });
});

// ───────────────────────────── 2. T-3 de E-44 y E-45 ─────────────────────────────

describe("F5-05c T-3 de E-44 y E-45", () => {
  it("T-3 [c60]: sin sesión 401; sin espacio o de otro espacio 404 canónico; sin escribir", async () => {
    m = await buildWorld(p);
    await ingreso("1000.00");
    await fijarOk(m.categorias.mercado, "600.00", null, OCT);
    const antes = await huella(m.X);
    const v = await previaOk(NOV);
    const datos = { fingerprint: v.fingerprint };
    expect((await previa(null, NOV)).status).toBe(401);
    expect((await repite(null, NOV, datos)).status).toBe(401);
    for (const quien of [m.dani.sesion, m.carla.sesion]) {
      for (const res of [await previa(quien, NOV), await repite(quien, NOV, datos)]) {
        expect([res.status, await res.text()]).toEqual([404, CUERPO_404]);
      }
    }
    expect(await huella(m.X)).toBe(antes);
    // Un colaborador (Beto) también puede: el perfil es `member`.
    expect((await previa(m.beto.sesion, NOV)).status).toBe(200);
  });

  const registro = RUTAS as unknown as Record<string, DefinicionRuta | undefined>;

  it("T-3 [c60]: E-42 a E-45 tienen perfil member; E-44 y E-45 están en el registro con método, ruta, errores propios y salida 200; maxDuration 25", () => {
    for (const id of ["E-42", "E-43", "E-44", "E-45"]) {
      expect(registro[id]?.access, id).toBe("member");
    }
    expect(registro["E-44"]).toMatchObject({
      id: "E-44",
      method: "GET",
      path: "/api/v1/spaces/:spaceId/plan/:period/repeat-previous",
      access: "member",
    });
    expect([...(registro["E-44"]?.errors ?? [])].sort()).toEqual([
      "invalid_request",
      "period_out_of_range",
    ]);
    expect(registro["E-45"]).toMatchObject({
      id: "E-45",
      method: "POST",
      path: "/api/v1/spaces/:spaceId/plan/:period/repeat-previous",
      access: "member",
    });
    expect([...(registro["E-45"]?.errors ?? [])].sort()).toEqual([
      "insufficient_unassigned",
      "invalid_request",
      "period_out_of_range",
      "preview_stale",
    ]);
    expect(Object.keys(registro["E-44"]?.output ?? {})).toEqual(["200"]);
    expect(Object.keys(registro["E-45"]?.output ?? {})).toEqual(["200"]);
    expect(R.repetir.maxDuration).toBe(25);
  });

  it("T-3 [c60]: openapi.json publica E-44 (GET) y E-45 (POST) con sus parámetros de ruta y sus códigos (E-45 también el 409)", () => {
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
    const ruta = doc.paths["/api/v1/spaces/{spaceId}/plan/{period}/repeat-previous"];
    for (const [metodo, id, codigos] of [
      ["get", "E-44", ["200", "400", "401", "404", "422"]],
      ["post", "E-45", ["200", "400", "401", "404", "409", "422"]],
    ] as const) {
      const op = ruta?.[metodo];
      expect(op?.operationId).toBe(id);
      expect(
        (op?.parameters ?? [])
          .filter((x) => x.in === "path")
          .map((x) => x.name)
          .sort(),
      ).toEqual(["period", "spaceId"]);
      expect(Object.keys(op?.responses ?? {})).toEqual(expect.arrayContaining([...codigos]));
    }
  });
});
