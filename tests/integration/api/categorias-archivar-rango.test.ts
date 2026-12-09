/**
 * Fix c58 · E-35 (archivar una categoría) cuando la celda (categoría, periodo actual) quedaría por debajo de −MAX, por su
 * route.ts de verdad (manejar + withPolicy + servicio + repositorio) contra Postgres real como `moneo_app`. Casos cD, cE, cF, cG
 * e cI de `Claude outputs/fix-c58/casos.md`; cA y cB son del dominio y cC, del diferencial (`plan-diferencial.test.ts`).
 *
 * Todo el estado se arma POR LA API: ingreso y reembolso por E-29, celdas por E-42, anular por E-31. Por SQL solo las
 * comprobaciones. Cada prueba arma su propio mundo (`buildWorld`) y no depende de otra. Reloj de la app: 2026-11-20 (Bogotá);
 * periodo actual = 2026-11, anterior = 2026-10. MAX = 99.999.999.999 centavos; un reembolso de 999.999.999,99 = MAX.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { fijarReloj } from "@/server/shared/reloj";
import { RUTAS } from "@/contracts/shared/routes";
import { MAX_AMOUNT_CENTS } from "@/contracts/shared/money";
import { buildWorld, clientePrueba, URL_APP, type Mundo } from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");
const CABECERA = ["Idempotency", "Key"].join("-");
const AHORA_APP = new Date("2026-11-20T17:00:00.000Z");
const MAX = MAX_AMOUNT_CENTS as bigint;
const NOV = new Date("2026-11-01T00:00:00.000Z");
const REEMBOLSO_MAX = "999999999.99";

type Args = { params?: Promise<Record<string, string>> };
type Ruta = (peticion: Request, args?: Args) => Promise<Response>;
type Rutas = {
  movimientos: { POST: Ruta };
  anular: { POST: Ruta };
  celda: { PUT: Ruta };
  archivar: { POST: Ruta };
  editar: { PATCH: Ruta };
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
    movimientos: await import(`${base}/movements/route`),
    anular: await import(`${base}/movements/[movementId]/void/route`),
    celda: await import(`${base}/plan/[period]/allocations/[categoryId]/route`),
    archivar: await import(`${base}/categories/[categoryId]/archive/route`),
    editar: await import(`${base}/categories/[categoryId]/route`),
  };
  p = clientePrueba();
  // Calienta el pool de la app (R84: la primera conexión de un archivo a veces tarda más que el plazo).
  await p.$queryRaw`SELECT 1`;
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

const como = (s: Sesion) => fijarVerificador(() => Promise.resolve(s));
const B = () => `/api/v1/spaces/${m.X}`;

function llamar(
  metodo: "POST" | "PUT" | "PATCH",
  handler: Ruta,
  ruta: string,
  params: Record<string, string>,
  datos: unknown,
  cabeceras: Record<string, string> = {},
) {
  como(m.ana.sesion);
  return handler(
    new Request(`${ORIGEN}${ruta}`, {
      method: metodo,
      headers: { origin: ORIGEN, "content-type": "application/json", ...cabeceras },
      body: JSON.stringify(datos),
    }),
    { params: Promise.resolve(params) },
  );
}

/** E-29 (debe responder 201). */
async function nuevoMov(datos: unknown): Promise<{ id: string; version: number }> {
  const res = await llamar(
    "POST",
    R.movimientos.POST,
    `${B()}/movements`,
    { spaceId: m.X },
    datos,
    { [CABECERA]: randomUUID() },
  );
  expect(res.status, JSON.stringify(datos)).toBe(201);
  return ((await res.json()) as { movement: { id: string; version: number } }).movement;
}
const ingreso = (monto: string, fecha: string) =>
  nuevoMov({ kind: "income", amount: monto, accountId: m.cuentas.conjunta, occurredOn: fecha });
const reembolso = (categoryId: string, monto: string, cuenta: string) =>
  nuevoMov({
    kind: "refund",
    amount: monto,
    accountId: cuenta,
    categoryId,
    occurredOn: "2026-11-03",
  });
/** E-42 (debe responder 200). */
async function fijar(categoryId: string, periodo: string, amount: string): Promise<void> {
  const res = await llamar(
    "PUT",
    R.celda.PUT,
    `${B()}/plan/${periodo}/allocations/${categoryId}`,
    { spaceId: m.X, period: periodo, categoryId },
    { amount, version: null },
  );
  expect(res.status, `E-42 ${categoryId} ${periodo} ${amount}`).toBe(200);
}
/** E-35. */
const archivar = (categoryId: string, version: number) =>
  llamar(
    "POST",
    R.archivar.POST,
    `${B()}/categories/${categoryId}/archive`,
    { spaceId: m.X, categoryId },
    { version },
  );
/** E-34: renombrar sube la versión de la categoría (la deja en 2). */
async function renombrar(categoryId: string, name: string, version: number): Promise<void> {
  const res = await llamar(
    "PATCH",
    R.editar.PATCH,
    `${B()}/categories/${categoryId}`,
    { spaceId: m.X, categoryId },
    { name, version },
  );
  expect(res.status, "E-34").toBe(200);
}
/** E-31. */
const anular = (id: string, version: number) =>
  llamar(
    "POST",
    R.anular.POST,
    `${B()}/movements/${id}/void`,
    { spaceId: m.X, movementId: id },
    { version },
  );

type ProblemaJ = { code: string; status: number; field?: string };
type ArchivadaJ = { id: string; archived: boolean; version: number; returnedToUnassigned: string };

// ───────── comprobaciones por SQL ─────────

const celdaSql = (categoryId: string) =>
  p.allocation.findFirst({
    where: { categoryId, period: NOV },
    select: { id: true, amountCents: true, version: true },
  });
const categoriaSql = (id: string) =>
  p.category.findUniqueOrThrow({ where: { id }, select: { archivedAt: true, version: true } });
async function auditorias(categoryId: string, celdaId: string | null) {
  const ids = celdaId ? [categoryId, celdaId] : [categoryId];
  return p.auditEvent.findMany({
    where: { spaceId: m.X, entityId: { in: ids } },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    select: { entity: true, action: true, changes: true },
  });
}
/** PA = E − Σ asignaciones (RN-03): E no cambia al archivar, así que PA no cambió si y solo si la suma de las asignaciones es la misma. */
async function sumaAsignaciones(): Promise<bigint> {
  const [f] = await p.$queryRaw<{ a: bigint }[]>`
    SELECT COALESCE(SUM(amount_cents), 0)::bigint AS a FROM allocation WHERE space_id = ${m.X}::uuid`;
  return f!.a;
}

/** cD: Gatos con D(Gatos, p) = MAX + 1 y la celda de noviembre sin fila. Devuelve el reembolso para anularlo. */
async function armarGatos() {
  m = await buildWorld(p);
  await ingreso("0.01", "2026-10-02");
  await fijar(m.categorias.gatos, "2026-10", "0.01");
  const refund = await reembolso(m.categorias.gatos, REEMBOLSO_MAX, m.cuentas.nequiAna);
  return { gatos: m.categorias.gatos, refund };
}

describe("Fix c58 · E-35 con la celda fuera de ±MAX", () => {
  it("RN-21 + A-1 [c58-cD]: D = MAX + 1 y la celda sin fila → 422 amount_out_of_range (sin field) y no se escribe nada", async () => {
    const { gatos } = await armarGatos();
    const antesCat = await categoriaSql(gatos);
    const antesSuma = await sumaAsignaciones();
    const antesAudit = await auditorias(gatos, null);
    const nAudit = await p.auditEvent.count({ where: { spaceId: m.X } });

    const res = await archivar(gatos, antesCat.version);
    expect(res.status).toBe(422);
    const j = (await res.json()) as ProblemaJ;
    expect(j.code).toBe("amount_out_of_range");
    expect("field" in j).toBe(false);

    const despues = await categoriaSql(gatos);
    expect(despues.archivedAt).toBeNull();
    expect(despues.version).toBe(antesCat.version);
    expect(await celdaSql(gatos)).toBeNull();
    expect(await auditorias(gatos, null)).toEqual(antesAudit);
    expect(await p.auditEvent.count({ where: { spaceId: m.X } })).toBe(nAudit);
    expect(await sumaAsignaciones()).toBe(antesSuma);
  });

  it("RN-21 + A-1 [c58-cE]: D = MAX + 1 con la celda en 0,01 → celda nueva = −MAX exacto: 200, devuelve 1000000000.00 y escribe la celda con su auditoría", async () => {
    m = await buildWorld(p);
    const { motos } = m.categorias;
    await ingreso("0.01", "2026-11-02");
    await fijar(motos, "2026-11", "0.01");
    await reembolso(motos, REEMBOLSO_MAX, m.cuentas.nequiAna);
    const antes = await categoriaSql(motos);

    const res = await archivar(motos, antes.version);
    expect(res.status).toBe(200);
    const j = (await res.json()) as ArchivadaJ;
    expect(j.archived).toBe(true);
    expect(j.returnedToUnassigned).toBe("1000000000.00");

    const celda = await celdaSql(motos);
    expect(celda?.amountCents).toBe(-MAX);
    expect(celda?.version).toBe(2);
    const cambios = (await auditorias(motos, celda!.id)).filter(
      (a) => a.entity === "allocation" && a.action === "update",
    );
    expect(cambios.map((a) => a.changes)).toContainEqual({
      amount_cents: ["1", (-MAX).toString()],
    });
    expect((await categoriaSql(motos)).archivedAt).not.toBeNull();
  });

  it("RN-21 [c58-cF]: anular el reembolso (E-31) desbloquea el archivo: el mismo E-35 → 200 con «0.01» y la celda en −1", async () => {
    const { gatos, refund } = await armarGatos();
    const bloqueado = await archivar(gatos, (await categoriaSql(gatos)).version);
    expect(bloqueado.status).toBe(422);

    const anulado = await anular(refund.id, refund.version);
    expect(anulado.status).toBe(200);

    const res = await archivar(gatos, (await categoriaSql(gatos)).version);
    expect(res.status).toBe(200);
    expect(((await res.json()) as ArchivadaJ).returnedToUnassigned).toBe("0.01");
    expect((await celdaSql(gatos))?.amountCents).toBe(-1n);
    expect((await categoriaSql(gatos)).archivedAt).not.toBeNull();
  });

  it("M-4 [c58-cG]: el estado de cD con la versión vieja (1; la vigente es 2) → 409 version_conflict (no 422) y nada cambia", async () => {
    const { gatos } = await armarGatos();
    await renombrar(gatos, "Gatos y perros", 1);
    const vigente = (await categoriaSql(gatos)).version;
    expect(vigente).toBe(2);
    const nAudit = await p.auditEvent.count({ where: { spaceId: m.X } });

    const res = await archivar(gatos, 1);
    expect(res.status).toBe(409);
    expect(((await res.json()) as ProblemaJ).code).toBe("version_conflict");
    expect(await p.auditEvent.count({ where: { spaceId: m.X } })).toBe(nAudit);
    expect((await categoriaSql(gatos)).archivedAt).toBeNull();
    expect(await celdaSql(gatos)).toBeNull();
  });

  it("contrato [c58-cI]: E-35 declara amount_out_of_range en RUTAS y en openapi.json", () => {
    expect(RUTAS["E-35"].errors).toContain("amount_out_of_range");
    const doc = JSON.parse(readFileSync("openapi.json", "utf8")) as {
      paths: Record<
        string,
        Record<string, { responses: Record<string, { description?: string }> }>
      >;
    };
    const op = doc.paths["/api/v1/spaces/{spaceId}/categories/{categoryId}/archive"]?.post;
    expect(op?.responses["422"]?.description).toContain("amount_out_of_range");
  });
});
