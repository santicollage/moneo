/**
 * F5-04b · E-27 (leer), E-30 (editar) y E-31 (anular) por su route.ts de verdad (manejar + withPolicy +
 * servicio + repositorio + locks) contra Postgres real como `moneo_app`. Casos aprobados por el autor el
 * 2026-12-04 (`Claude outputs/F5-04b/casos.md`: 32–49, 58 y la parte de E-27/E-30/E-31 de 59 y 60). El
 * título de cada prueba empieza por su origen (A-15, RN-21, A-3…) y lleva el número de caso: `[c42]`.
 * Los casos U (dominio puro) viven en `src/domain/movimientos/edicion.test.ts`.
 *
 * Reloj de la app fijado en 2026-11-20 (Bogotá): periodo actual = noviembre de 2026. Es ≤ hoy real, así que
 * los CHECK de no futuro (que usan el `now()` de la base) no interfieren. Los movimientos se crean por
 * E-29; `movimiento()` / `p.movement.*` por SQL solo para estados que la API no produce (un ajuste de
 * cierre) o para armar «archivado» sin pasar por el saldo 0 (c32, c42, c48: aquí solo importa el estado, y
 * cada uso lo comenta). Saldos, E, PA y D se comprueban con SQL escrito AQUÍ (`11-…` §4), nunca con
 * `disponibleCategoria` ni con la respuesta de la API. La sesión es un doble (`fijarVerificador`); la
 * membresía, el bloqueo y los índices son reales. `MONEO_INVARIANTE_TX=1` está encendida en toda la
 * integración: ninguna prueba de este archivo debe dispararla.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { CUERPO_404 } from "@/server/shared/http/problem";
import { fijarReloj } from "@/server/shared/reloj";
import type { DefinicionRuta } from "@/contracts/shared/routes";
import { RUTAS } from "@/contracts/shared/routes";
import { carrera, conQuien } from "./_carrera";
import {
  asignacion,
  buildWorld,
  clientePrueba,
  fijarSaldo,
  movimiento,
  URL_APP,
  type Mundo,
  type Persona,
} from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");
const CABECERA = ["Idempotency", "Key"].join("-");
/** El reloj de la app: 2026-11-20 12:00 en Bogotá. */
const AHORA_APP = new Date("2026-11-20T17:00:00.000Z");
const HOY = "2026-11-20";
const NOVIEMBRE = "2026-11-01";

type Args = { params?: Promise<Record<string, string>> };
type Ruta = (peticion: Request, args?: Args) => Promise<Response>;
type Rutas = {
  movimientos: { POST: Ruta };
  movimiento: { GET: Ruta; PATCH: Ruta; maxDuration: number };
  anular: { POST: Ruta; maxDuration: number };
  contexto: { GET: Ruta };
  ajustar: { POST: Ruta };
};
let R: Rutas;
let p: PrismaClient;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", URL_APP);
  vi.stubEnv("APP_ORIGIN", ORIGEN);
  vi.stubEnv("RATE_LIMIT_HASH_KEY", LLAVE);
  vi.stubEnv("SUPABASE_URL", "http://supa.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", CLAVE_PUBLICA);
  const base = "@/app/api/v1/spaces/[spaceId]";
  R = {
    movimientos: await import(`${base}/movements/route`),
    movimiento: await import(`${base}/movements/[movementId]/route`),
    anular: await import(`${base}/movements/[movementId]/void/route`),
    contexto: await import(`${base}/movement-entry-context/route`),
    ajustar: await import(`${base}/accounts/[accountId]/balance-adjustments/route`),
  };
  p = clientePrueba();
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

type Ref = { id: string; name: string };
type MovJ = {
  id: string;
  kind: string;
  direction?: string;
  amount: string;
  account: Ref;
  toAccount?: Ref;
  category?: { id: string; name: string; group: string };
  subcategory?: Ref;
  occurredOn: string;
  note: string | null;
  holder: { kind: string; profileId?: string; displayName?: string };
  createdBy: { profileId: string; displayName: string };
  voided: boolean;
  editable: boolean;
  readOnlyReason?: string;
  version: number;
};
type CategoryAfterJ = { categoryId: string; period: string; available: string; status: string };
type SalidaJ = {
  movement: MovJ;
  categoryAfter?: CategoryAfterJ;
  previousCategoryAfter?: CategoryAfterJ;
};
type ProblemaJ = {
  code: string;
  status: number;
  field?: string;
  errors?: { field: string; rule: string }[];
};
const cuerpo = async <T>(res: Response) => (await res.json()) as T;
/** El cuerpo de un problema sin el `requestId` (que cambia en cada respuesta). */
const sinRequestId = async (res: Response) =>
  (await res.text()).replace(/,?"requestId":"[^"]+"/, "");

const rutaColeccion = (spaceId: string) => `/api/v1/spaces/${spaceId}/movements`;
const rutaMov = (spaceId: string, id: string) => `/api/v1/spaces/${spaceId}/movements/${id}`;
const rutaVoid = (spaceId: string, id: string) => `/api/v1/spaces/${spaceId}/movements/${id}/void`;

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

let m: Mundo;

/** E-29 (para armar estados por la API). */
const crear = (s: Quien, datos: unknown) =>
  llamar(s, R.movimientos.POST, "POST", rutaColeccion(m.X), { spaceId: m.X }, datos, {
    [CABECERA]: randomUUID(),
  });
/** E-27. */
const leer = (s: Quien, id: string, spaceId = m.X) =>
  llamar(s, R.movimiento.GET, "GET", rutaMov(spaceId, id), { spaceId, movementId: id });
/** E-30. */
const editar = (s: Quien, id: string, datos: unknown, spaceId = m.X) =>
  llamar(s, R.movimiento.PATCH, "PATCH", rutaMov(spaceId, id), { spaceId, movementId: id }, datos);
/** E-31. */
const anular = (s: Quien, id: string, version: number, spaceId = m.X) =>
  llamar(s, R.anular.POST, "POST", rutaVoid(spaceId, id), { spaceId, movementId: id }, { version });
const ajustarSaldo = (s: Quien, cuenta: string, objetivo: string, esperado: string) =>
  llamar(
    s,
    R.ajustar.POST,
    "POST",
    `/api/v1/spaces/${m.X}/accounts/${cuenta}/balance-adjustments`,
    { spaceId: m.X, accountId: cuenta },
    { targetBalance: objetivo, expectedBalance: esperado },
  );

const gasto = (c: Partial<Record<string, unknown>> = {}) => ({
  kind: "expense",
  amount: "200.00",
  accountId: m.cuentas.nequiAna,
  categoryId: m.categorias.mercado,
  occurredOn: HOY,
  ...c,
});
const ingreso = (c: Partial<Record<string, unknown>> = {}) => ({
  kind: "income",
  amount: "200.00",
  accountId: m.cuentas.conjunta,
  occurredOn: HOY,
  ...c,
});
const transferencia = (c: Partial<Record<string, unknown>> = {}) => ({
  kind: "transfer",
  amount: "300.00",
  fromAccountId: m.cuentas.nequiAna,
  toAccountId: m.cuentas.bancoBeto,
  occurredOn: HOY,
  ...c,
});
/** Crea por E-29 (201) y devuelve el movimiento. */
async function nuevo(datos: unknown, quien: Persona = m.ana): Promise<MovJ> {
  const res = await crear(quien.sesion, datos);
  expect(res.status).toBe(201);
  return (await cuerpo<SalidaJ>(res)).movement;
}

const centavos = (pesos: number) => BigInt(Math.round(pesos * 100));
/** Centavos → texto `"150.00"` como lo da la API. */
function texto(c: bigint): string {
  const abs = c < 0n ? -c : c;
  return `${c < 0n ? "-" : ""}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
}

// ── SQL de referencia, escrito aquí (11-… §4): no comparte código con la app ──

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
/** E = Σ saldos iniciales + Σ ingresos + ajustes con signo (no anulados, cuentas no borradas). */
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
async function dSql(categoria: string, periodo: string): Promise<bigint> {
  const f = await p.$queryRaw<{ v: bigint }[]>`
    SELECT (
      COALESCE((SELECT SUM(amount_cents) FROM allocation
                 WHERE space_id = ${m.X}::uuid AND category_id = ${categoria}::uuid
                   AND period <= ${periodo}::date), 0)
      - COALESCE((SELECT SUM(CASE WHEN kind = 'expense' THEN amount_cents ELSE -amount_cents END)
                    FROM movement
                   WHERE space_id = ${m.X}::uuid AND category_id = ${categoria}::uuid
                     AND kind IN ('expense', 'refund') AND voided_at IS NULL
                     AND occurred_on < (${periodo}::date + INTERVAL '1 month')::date), 0)
    )::bigint AS v`;
  return f[0]!.v;
}
/** Todas las D de las categorías de X al periodo, para «ningún D cambió». */
async function todasLasD(periodo: string): Promise<Record<string, bigint>> {
  const salida: Record<string, bigint> = {};
  for (const [nombre, id] of Object.entries(m.categorias)) {
    if (nombre !== "hogar") salida[nombre] = await dSql(id, periodo);
  }
  return salida;
}
/** Los saldos de las cuatro cuentas de X. */
async function saldosDeX(): Promise<Record<string, bigint>> {
  return {
    nequiAna: await saldoSql(m.cuentas.nequiAna),
    bancoBeto: await saldoSql(m.cuentas.bancoBeto),
    tarjetaBeto: await saldoSql(m.cuentas.tarjetaBeto),
    conjunta: await saldoSql(m.cuentas.conjunta),
  };
}

/** Conteo por tabla de todo lo que una escritura podría tocar en el espacio («cero escrituras»). */
async function huella(spaceId: string): Promise<string> {
  return JSON.stringify({
    movimientos: await p.movement.count({ where: { spaceId } }),
    auditoria: await p.auditEvent.count({ where: { spaceId } }),
    asignaciones: await p.allocation.count({ where: { spaceId } }),
    cuentas: await p.account.count({ where: { spaceId } }),
    categorias: await p.category.count({ where: { spaceId } }),
    subcategorias: await p.subcategory.count({ where: { spaceId } }),
  });
}
/** La fila del movimiento tal como está en la tabla (versión, fecha de edición, anulación). */
const fila = (id: string) => p.movement.findUniqueOrThrow({ where: { id } });
const auditoriaDe = (id: string) =>
  p.auditEvent.findMany({
    where: { entity: "movement", entityId: id },
    orderBy: { occurredAt: "asc" },
  });

/** Una cuenta con apertura y titular a la medida, insertada como `moneo_app` (la API no deja fijar otra apertura). */
async function cuentaAbiertaEl(
  nombre: string,
  abiertaEl: string,
  titular: Persona,
): Promise<string> {
  const { id } = await p.account.create({
    data: {
      spaceId: m.X,
      name: nombre,
      type: "wallet",
      holderKind: "member",
      holderProfileId: titular.id,
      openedOn: new Date(`${abiertaEl}T00:00:00.000Z`),
      openingBalanceCents: 0n,
      createdById: titular.id,
      updatedById: titular.id,
    },
    select: { id: true },
  });
  return id;
}
// Archivar por SQL: aquí solo importa el estado (la API exige saldo 0 y D = 0; eso ya lo prueban F5-02 y F5-03).
const archivarCuenta = (id: string) =>
  p.account.update({ where: { id }, data: { archivedAt: new Date() }, select: { id: true } });
const archivarCategoria = (id: string) =>
  p.category.update({ where: { id }, data: { archivedAt: new Date() }, select: { id: true } });
const archivarSubcategoria = (id: string) =>
  p.subcategory.update({ where: { id }, data: { archivedAt: new Date() }, select: { id: true } });

// ───────────────────────────── 1. E-27 leer (c32) ─────────────────────────────

describe("F5-04b E-27 leer un movimiento (c32, c45)", () => {
  it("UC-15 [c32]: devuelve el Movement completo de un gasto, editable, y Beto (Co) también lo lee", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ note: "con nota", subcategoryId: m.subcategorias.proteina }));
    for (const quien of [m.ana, m.beto]) {
      const res = await leer(quien.sesion, g.id);
      expect(res.status).toBe(200);
      expect(await cuerpo<MovJ>(res)).toEqual({
        id: g.id,
        kind: "expense",
        amount: "200.00",
        account: { id: m.cuentas.nequiAna, name: "Nequi Ana" },
        category: { id: m.categorias.mercado, name: "Mercado", group: "needs" },
        subcategory: { id: m.subcategorias.proteina, name: "Proteína" },
        occurredOn: HOY,
        note: "con nota",
        holder: { kind: "member", profileId: m.ana.id, displayName: "Ana" },
        createdBy: { profileId: m.ana.id, displayName: "Ana" },
        voided: false,
        editable: true,
        version: 1,
      });
    }
  });

  it("UC-15 [c32]: una transferencia sale con toAccount y sin categoría; con el DESTINO archivado es solo lectura account_archived", async () => {
    m = await buildWorld(p);
    const t = await nuevo(transferencia());
    const ok = await cuerpo<MovJ>(await leer(m.ana.sesion, t.id));
    expect(ok).toMatchObject({
      kind: "transfer",
      account: { id: m.cuentas.nequiAna },
      toAccount: { id: m.cuentas.bancoBeto, name: "Bancolombia Beto" },
      editable: true,
    });
    expect(ok.category).toBeUndefined();
    expect(ok.readOnlyReason).toBeUndefined();
    // Estado armado por SQL (ver arriba): el destino archivado es lo único que la hace de solo lectura.
    await archivarCuenta(m.cuentas.bancoBeto);
    const archivado = await cuerpo<MovJ>(await leer(m.ana.sesion, t.id));
    expect(archivado).toMatchObject({ editable: false, readOnlyReason: "account_archived" });
  });

  it("UC-15 [c32]: un gasto en una categoría archivada es solo lectura category_archived", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    await archivarCategoria(m.categorias.mercado);
    expect(await cuerpo<MovJ>(await leer(m.ana.sesion, g.id))).toMatchObject({
      editable: false,
      readOnlyReason: "category_archived",
    });
  });

  it("UC-15 [c32]: anulado → voided true, editable false, readOnlyReason voided (y manda sobre la cuenta archivada)", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    expect((await anular(m.ana.sesion, g.id, 1)).status).toBe(200);
    await archivarCuenta(m.cuentas.nequiAna);
    expect(await cuerpo<MovJ>(await leer(m.ana.sesion, g.id))).toMatchObject({
      voided: true,
      editable: false,
      readOnlyReason: "voided",
    });
  });

  it("A-15 [c32]: un ajuste de saldo se lee con su direction; un ingreso, sin direction", async () => {
    m = await buildWorld(p);
    // El ajuste se inserta por SQL: aquí solo importa que E-27 lo muestre.
    const idAjuste = await movimiento(p, m.X, m.ana, {
      kind: "balance_adjustment",
      cuenta: m.cuentas.nequiAna,
      monto: 500n,
      direction: "outflow",
    });
    const ajuste = await cuerpo<MovJ>(await leer(m.ana.sesion, idAjuste));
    expect(ajuste).toMatchObject({
      kind: "balance_adjustment",
      direction: "outflow",
      amount: "5.00",
    });
    const i = await nuevo(ingreso());
    expect((await cuerpo<MovJ>(await leer(m.ana.sesion, i.id))).direction).toBeUndefined();
  });

  it("CT-01 [c32]: un movimiento que no existe es el 404 canónico", async () => {
    m = await buildWorld(p);
    const res = await leer(m.ana.sesion, randomUUID());
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(CUERPO_404);
  });
});

// ───────────────────────────── 2. E-30 editar (c33–c40) ─────────────────────────────

describe("F5-04b E-30 editar: efectos en saldos, D y auditoría (c33–c36)", () => {
  it("UC-15 [c33]: gasto de 200 en Mercado editado a 150 → D +50, cuenta +50, version +1, updated_by = actor, auditoría con amountCents y categoryAfter de Mercado", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(1000));
    const g = await nuevo(gasto());
    const saldoAntes = await saldoSql(m.cuentas.nequiAna);
    const dAntes = await dSql(m.categorias.mercado, NOVIEMBRE);
    const creada = await fila(g.id);
    const res = await editar(m.beto.sesion, g.id, { version: 1, amount: "150.00" });
    expect(res.status).toBe(200);
    const j = await cuerpo<SalidaJ>(res);
    expect(j.movement).toMatchObject({ id: g.id, amount: "150.00", version: 2, editable: true });
    expect(await saldoSql(m.cuentas.nequiAna)).toBe(saldoAntes + centavos(50));
    const dDespues = await dSql(m.categorias.mercado, NOVIEMBRE);
    expect(dDespues).toBe(dAntes + centavos(50));
    // categoryAfter: la categoría resultante, con su `status` (RN-19: A 1.000, G 150 → normal), leída DESPUÉS de escribir.
    expect(j.categoryAfter).toEqual({
      categoryId: m.categorias.mercado,
      period: "2026-11",
      available: texto(dDespues),
      status: "normal",
    });
    expect(j).not.toHaveProperty("previousCategoryAfter");
    const f = await fila(g.id);
    expect(f).toMatchObject({ version: 2, updatedById: m.beto.id, createdById: m.ana.id });
    expect(f.updatedAt.getTime()).toBeGreaterThan(creada.updatedAt.getTime());
    expect(f.amountCents).toBe(15000n);
    const eventos = await auditoriaDe(g.id);
    expect(eventos.map((e) => e.action)).toEqual(["create", "update"]);
    expect(eventos[1]).toMatchObject({ actorId: m.beto.id, spaceId: m.X });
    // Solo lo que cambió, `[antes, después]`, montos como texto de centavos y claves en camelCase.
    expect(eventos[1]!.changes).toEqual({ amountCents: ["20000", "15000"] });
  });

  it("RN-20 [c34]: editar un gasto de agosto con el reloj en noviembre sube 50 la D de agosto, septiembre, octubre y noviembre, y la cuenta", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.mercado, "2026-08-01", centavos(600));
    const g = await nuevo(gasto({ occurredOn: "2026-08-10" }));
    const periodos = ["2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01"];
    const antes = await Promise.all(periodos.map((per) => dSql(m.categorias.mercado, per)));
    const saldoAntes = await saldoSql(m.cuentas.nequiAna);
    expect(antes[0]).toBe(centavos(400));
    const res = await editar(m.ana.sesion, g.id, { version: 1, amount: "150.00" });
    expect(res.status).toBe(200);
    const despues = await Promise.all(periodos.map((per) => dSql(m.categorias.mercado, per)));
    expect(despues).toEqual(antes.map((d) => d + centavos(50)));
    expect(await saldoSql(m.cuentas.nequiAna)).toBe(saldoAntes + centavos(50));
    // El categoryAfter es del periodo ACTUAL (noviembre), no del de la fecha del movimiento.
    expect((await cuerpo<SalidaJ>(res)).categoryAfter).toMatchObject({
      period: "2026-11",
      available: texto(despues[3]!),
    });
  });

  it("UC-15 A2 [c35]: cambiar la cuenta de Nequi Ana a Bancolombia Beto pasa el titular a Beto; Nequi +200 y Bancolombia −200", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const antes = await saldosDeX();
    const res = await editar(m.ana.sesion, g.id, { version: 1, accountId: m.cuentas.bancoBeto });
    expect(res.status).toBe(200);
    const j = await cuerpo<SalidaJ>(res);
    expect(j.movement.account).toEqual({ id: m.cuentas.bancoBeto, name: "Bancolombia Beto" });
    expect(j.movement.holder).toEqual({
      kind: "member",
      profileId: m.beto.id,
      displayName: "Beto",
    });
    const despues = await saldosDeX();
    expect(despues.nequiAna).toBe(antes.nequiAna! + centavos(200));
    expect(despues.bancoBeto).toBe(antes.bancoBeto! - centavos(200));
    expect(despues.conjunta).toBe(antes.conjunta);
    expect((await auditoriaDe(g.id))[1]!.changes).toEqual({
      accountId: [m.cuentas.nequiAna, m.cuentas.bancoBeto],
    });
  });

  it("A-13 [c36]: cambiar de Mercado a Gatos → categoryAfter = Gatos (−200) y previousCategoryAfter = Mercado (+200), con los dos available comprobados por SQL", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(1000));
    await asignacion(p, m.X, m.ana, m.categorias.gatos, NOVIEMBRE, centavos(1000));
    const g = await nuevo(gasto());
    const mercadoAntes = await dSql(m.categorias.mercado, NOVIEMBRE);
    const gatosAntes = await dSql(m.categorias.gatos, NOVIEMBRE);
    const res = await editar(m.ana.sesion, g.id, { version: 1, categoryId: m.categorias.gatos });
    expect(res.status).toBe(200);
    const j = await cuerpo<SalidaJ>(res);
    const mercadoDespues = await dSql(m.categorias.mercado, NOVIEMBRE);
    const gatosDespues = await dSql(m.categorias.gatos, NOVIEMBRE);
    expect(mercadoDespues).toBe(mercadoAntes + centavos(200));
    expect(gatosDespues).toBe(gatosAntes - centavos(200));
    expect(j.categoryAfter).toEqual({
      categoryId: m.categorias.gatos,
      period: "2026-11",
      available: texto(gatosDespues),
      status: "normal",
    });
    expect(j.previousCategoryAfter).toEqual({
      categoryId: m.categorias.mercado,
      period: "2026-11",
      available: texto(mercadoDespues),
      status: "normal",
    });
    expect(j.movement.category).toMatchObject({ id: m.categorias.gatos });
    expect((await auditoriaDe(g.id))[1]!.changes).toEqual({
      categoryId: [m.categorias.mercado, m.categorias.gatos],
    });
  });

  it("A-13 [c36]: una edición que NO cambia la categoría no trae previousCategoryAfter (aunque se reenvíe la misma categoría); un ingreso no trae ninguno", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const sinCambiarCategoria = await cuerpo<SalidaJ>(
      await editar(m.ana.sesion, g.id, { version: 1, amount: "150.00" }),
    );
    expect(sinCambiarCategoria.categoryAfter?.categoryId).toBe(m.categorias.mercado);
    expect(Object.keys(sinCambiarCategoria).sort()).toEqual(["categoryAfter", "movement"]);
    const mismaCategoria = await cuerpo<SalidaJ>(
      await editar(m.ana.sesion, g.id, {
        version: 2,
        amount: "120.00",
        categoryId: m.categorias.mercado.toUpperCase(),
      }),
    );
    expect(Object.keys(mismaCategoria).sort()).toEqual(["categoryAfter", "movement"]);
    const i = await nuevo(ingreso());
    const deIngreso = await cuerpo<SalidaJ>(
      await editar(m.ana.sesion, i.id, { version: 1, amount: "300.00" }),
    );
    expect(Object.keys(deIngreso)).toEqual(["movement"]);
  });
});

describe("F5-04b E-30 editar: subcategoría, transferencias y fechas (c37–c39)", () => {
  it("RN-08 [c37]: de Mercado (con Proteína) a Gatos sin subcategoryId → 422 invalid_reference/subcategoryId; con null → 200 sin subcategoría; con Proteína → 422", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ subcategoryId: m.subcategorias.proteina }));
    const antes = await huella(m.X);
    for (const extra of [{}, { subcategoryId: m.subcategorias.proteina }]) {
      const res = await editar(m.ana.sesion, g.id, {
        version: 1,
        categoryId: m.categorias.gatos,
        ...extra,
      });
      expect(res.status).toBe(422);
      expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
        code: "invalid_reference",
        field: "subcategoryId",
      });
    }
    expect(await huella(m.X)).toBe(antes);
    expect((await fila(g.id)).version).toBe(1);
    const ok = await editar(m.ana.sesion, g.id, {
      version: 1,
      categoryId: m.categorias.gatos,
      subcategoryId: null,
    });
    expect(ok.status).toBe(200);
    const j = await cuerpo<SalidaJ>(ok);
    expect(j.movement.category?.id).toBe(m.categorias.gatos);
    expect(j.movement.subcategory).toBeUndefined();
    const f = await fila(g.id);
    expect([f.categoryId, f.subcategoryId]).toEqual([m.categorias.gatos, null]);
    expect((await auditoriaDe(g.id))[1]!.changes).toEqual({
      categoryId: [m.categorias.mercado, m.categorias.gatos],
      subcategoryId: [m.subcategorias.proteina, null],
    });
  });

  it("RN-08 [c37]: subcategoryId null sin cambiar de categoría quita la subcategoría; cambiar a otra de la MISMA categoría vale", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ subcategoryId: m.subcategorias.proteina }));
    const otra = await editar(m.ana.sesion, g.id, {
      version: 1,
      subcategoryId: m.subcategorias.aseo,
    });
    expect(otra.status).toBe(200);
    expect((await cuerpo<SalidaJ>(otra)).movement.subcategory?.id).toBe(m.subcategorias.aseo);
    const quita = await editar(m.ana.sesion, g.id, { version: 2, subcategoryId: null });
    expect(quita.status).toBe(200);
    expect((await cuerpo<SalidaJ>(quita)).movement.subcategory).toBeUndefined();
    expect((await fila(g.id)).subcategoryId).toBeNull();
  });

  it("UC-15 A3 [c38]: editar el monto de una transferencia mueve las dos cuentas; PA y D no cambian", async () => {
    m = await buildWorld(p);
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(1000));
    const t = await nuevo(transferencia());
    const saldos = await saldosDeX();
    const pa = await paSql(m.X);
    const ds = await todasLasD(NOVIEMBRE);
    const res = await editar(m.ana.sesion, t.id, { version: 1, amount: "250.00" });
    expect(res.status).toBe(200);
    expect(Object.keys(await cuerpo<SalidaJ>(res))).toEqual(["movement"]);
    const despues = await saldosDeX();
    expect(despues.nequiAna).toBe(saldos.nequiAna! + centavos(50));
    expect(despues.bancoBeto).toBe(saldos.bancoBeto! - centavos(50));
    expect(await paSql(m.X)).toBe(pa);
    expect(await todasLasD(NOVIEMBRE)).toEqual(ds);
  });

  it("UC-15 A3 [c38]: cambiar toAccountId devuelve la plata a la destino vieja y la suma a la nueva; cambiar el origen hace lo propio", async () => {
    m = await buildWorld(p);
    const t = await nuevo(transferencia());
    const antes = await saldosDeX();
    const res = await editar(m.ana.sesion, t.id, { version: 1, toAccountId: m.cuentas.conjunta });
    expect(res.status).toBe(200);
    const j = await cuerpo<SalidaJ>(res);
    expect(j.movement.toAccount).toEqual({ id: m.cuentas.conjunta, name: "Conjunta" });
    const medio = await saldosDeX();
    expect(medio.bancoBeto).toBe(antes.bancoBeto! - centavos(300));
    expect(medio.conjunta).toBe(antes.conjunta! + centavos(300));
    expect(medio.nequiAna).toBe(antes.nequiAna);
    const origen = await editar(m.ana.sesion, t.id, {
      version: 2,
      fromAccountId: m.cuentas.tarjetaBeto,
    });
    expect(origen.status).toBe(200);
    const fin = await saldosDeX();
    expect(fin.nequiAna).toBe(medio.nequiAna! + centavos(300));
    expect(fin.tarjetaBeto).toBe(medio.tarjetaBeto! - centavos(300));
    expect((await auditoriaDe(t.id))[1]!.changes).toEqual({
      counterAccountId: [m.cuentas.bancoBeto, m.cuentas.conjunta],
    });
  });

  it.each([
    [
      "solo toAccountId = el origen guardado",
      (mm: Mundo) => ({ toAccountId: mm.cuentas.nequiAna }),
    ],
    [
      "solo fromAccountId = el destino guardado",
      (mm: Mundo) => ({ fromAccountId: mm.cuentas.bancoBeto }),
    ],
    [
      "los dos iguales entre sí",
      (mm: Mundo) => ({ fromAccountId: mm.cuentas.conjunta, toAccountId: mm.cuentas.conjunta }),
    ],
    [
      "mayúsculas en uno de los dos",
      (mm: Mundo) => ({ toAccountId: mm.cuentas.nequiAna.toUpperCase() }),
    ],
  ])(
    "UC-15 A3 [c38] / c5: transferencia con origen = destino (%s) → 400 invalid_request con toAccountId/same_account; nada cambia",
    async (_n, armar) => {
      m = await buildWorld(p);
      const t = await nuevo(transferencia());
      const antes = await huella(m.X);
      const res = await editar(m.ana.sesion, t.id, { version: 1, ...armar(m) });
      expect(res.status).toBe(400);
      const j = await cuerpo<ProblemaJ>(res);
      expect(j.code).toBe("invalid_request");
      expect(j.errors).toEqual([{ field: "toAccountId", rule: "same_account" }]);
      expect(await huella(m.X)).toBe(antes);
      expect((await fila(t.id)).version).toBe(1);
    },
  );

  it("RN-20 / M-20 [c39]: fecha futura → 422 date_out_of_range/occurredOn; hoy vale; nada se escribe en el rechazo", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ occurredOn: "2026-11-10" }));
    const antes = await huella(m.X);
    const res = await editar(m.ana.sesion, g.id, { version: 1, occurredOn: "2026-11-21" });
    expect(res.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
      code: "date_out_of_range",
      field: "occurredOn",
    });
    expect(await huella(m.X)).toBe(antes);
    const hoy = await editar(m.ana.sesion, g.id, { version: 1, occurredOn: HOY });
    expect(hoy.status).toBe(200);
    expect((await cuerpo<SalidaJ>(hoy)).movement.occurredOn).toBe(HOY);
  });

  it("RN-20 / M-20 [c39]: anterior a la apertura de la cuenta → 422; el día de la apertura vale", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ occurredOn: "2026-11-10" }));
    const res = await editar(m.ana.sesion, g.id, { version: 1, occurredOn: "2025-12-31" });
    expect(res.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
      code: "date_out_of_range",
      field: "occurredOn",
    });
    const borde = await editar(m.ana.sesion, g.id, { version: 1, occurredOn: "2026-01-01" });
    expect(borde.status).toBe(200);
  });

  it("RN-20 / M-20 [c39]: cambiar la cuenta a una abierta DESPUÉS de la fecha guardada → 422/occurredOn; con la fecha de apertura vale", async () => {
    m = await buildWorld(p);
    const tardia = await cuentaAbiertaEl("Tardía", "2026-11-10", m.ana);
    const g = await nuevo(gasto({ occurredOn: "2026-11-05" }));
    const antes = await huella(m.X);
    const res = await editar(m.ana.sesion, g.id, { version: 1, accountId: tardia });
    expect(res.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
      code: "date_out_of_range",
      field: "occurredOn",
    });
    expect(await huella(m.X)).toBe(antes);
    const ok = await editar(m.ana.sesion, g.id, {
      version: 1,
      accountId: tardia,
      occurredOn: "2026-11-10",
    });
    expect(ok.status).toBe(200);
  });

  it("RN-20 / M-20 [c39]: en una transferencia manda la apertura de CUALQUIERA de las dos cuentas (destino nuevo o fecha anterior a la del destino)", async () => {
    m = await buildWorld(p);
    const tardia = await cuentaAbiertaEl("Tardía", "2026-11-10", m.ana);
    const antiguas = await nuevo(transferencia({ occurredOn: "2026-11-05" }));
    const aTardia = await editar(m.ana.sesion, antiguas.id, { version: 1, toAccountId: tardia });
    expect(aTardia.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(aTardia)).toMatchObject({
      code: "date_out_of_range",
      field: "occurredOn",
    });
    // La contracuenta ya es la tardía: mover la fecha antes de su apertura también falla.
    const alTardia = await nuevo(transferencia({ toAccountId: tardia, occurredOn: "2026-11-15" }));
    const antes = await editar(m.ana.sesion, alTardia.id, { version: 1, occurredOn: "2026-11-05" });
    expect(antes.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(antes)).toMatchObject({
      code: "date_out_of_range",
      field: "occurredOn",
    });
    const borde = await editar(m.ana.sesion, alTardia.id, { version: 1, occurredOn: "2026-11-10" });
    expect(borde.status).toBe(200);
  });
});

describe("F5-04b E-30 editar: cuerpo y tipos (c40)", () => {
  it.each([
    ["solo version", () => ({ version: 1 })],
    ["kind en el cuerpo", () => ({ version: 1, kind: "income", amount: "10.00" })],
    ["campo extra spaceId", () => ({ version: 1, amount: "10.00", spaceId: m.X })],
    ["campo extra holder", () => ({ version: 1, amount: "10.00", holder: { kind: "shared" } })],
    ["campo extra voided", () => ({ version: 1, amount: "10.00", voided: true })],
    ["sin version", () => ({ amount: "10.00" })],
    ["version 0", () => ({ version: 0, amount: "10.00" })],
    ["version como texto", () => ({ version: "1", amount: "10.00" })],
    ["monto 0", () => ({ version: 1, amount: "0.00" })],
    ["monto negativo", () => ({ version: 1, amount: "-5.00" })],
    ["fecha inválida", () => ({ version: 1, occurredOn: "2026-13-40" })],
    ["nota con carácter de control", () => ({ version: 1, note: "a\u0000b" })],
    ["nota de 141 caracteres", () => ({ version: 1, note: "x".repeat(141) })],
    ["id que no es uuid", () => ({ version: 1, categoryId: "no-es-uuid" })],
  ])("A-15 [c40]: %s → 400 invalid_request y no escribe", async (_n, armar) => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const antes = await huella(m.X);
    const res = await editar(m.ana.sesion, g.id, armar());
    expect(res.status).toBe(400);
    expect((await cuerpo<ProblemaJ>(res)).code).toBe("invalid_request");
    expect(await huella(m.X)).toBe(antes);
    expect((await fila(g.id)).version).toBe(1);
  });

  it("A-15 [c40]: solo version → 400 con la regla empty_patch", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const res = await editar(m.ana.sesion, g.id, { version: 1 });
    expect((await cuerpo<ProblemaJ>(res)).errors).toEqual([{ field: "body", rule: "empty_patch" }]);
  });

  it.each([
    ["categoryId en un ingreso", () => ingreso(), () => ({ categoryId: m.categorias.mercado })],
    ["subcategoryId en un ingreso", () => ingreso(), () => ({ subcategoryId: null })],
    ["toAccountId en un gasto", () => gasto(), () => ({ toAccountId: m.cuentas.bancoBeto })],
    ["fromAccountId en un gasto", () => gasto(), () => ({ fromAccountId: m.cuentas.bancoBeto })],
    [
      "accountId en una transferencia",
      () => transferencia(),
      () => ({ accountId: m.cuentas.conjunta }),
    ],
    [
      "categoryId en una transferencia",
      () => transferencia(),
      () => ({ categoryId: m.categorias.gatos }),
    ],
    ["subcategoryId en una transferencia", () => transferencia(), () => ({ subcategoryId: null })],
    [
      "fromAccountId en un reembolso",
      () => gasto({ kind: "refund" }),
      () => ({ fromAccountId: m.cuentas.conjunta }),
    ],
  ])("A-15 [c40]: %s → 400 invalid_request y no escribe", async (_n, base, extra) => {
    m = await buildWorld(p);
    const original = await nuevo(base());
    const antes = await huella(m.X);
    const res = await editar(m.ana.sesion, original.id, {
      version: 1,
      amount: "10.00",
      ...extra(),
    });
    expect(res.status).toBe(400);
    const j = await cuerpo<ProblemaJ>(res);
    expect(j.code).toBe("invalid_request");
    // El campo ajeno al tipo lo rechaza el esquema estricto: llega un `errors` con campo y regla (nunca el valor).
    expect(j.errors?.length ?? 0).toBeGreaterThan(0);
    expect(j.errors!.every((e) => e.field !== "" && /^[a-z_]+$/.test(e.rule))).toBe(true);
    expect(await huella(m.X)).toBe(antes);
    expect((await fila(original.id)).version).toBe(1);
  });

  it("A-15 [c40]: un reembolso se edita igual que un gasto (monto, categoría, subcategoría) y devuelve categoryAfter", async () => {
    m = await buildWorld(p);
    const r = await nuevo(gasto({ kind: "refund", amount: "50.00" }));
    const res = await editar(m.ana.sesion, r.id, {
      version: 1,
      amount: "70.00",
      categoryId: m.categorias.gatos,
    });
    expect(res.status).toBe(200);
    const j = await cuerpo<SalidaJ>(res);
    expect(j.movement).toMatchObject({ kind: "refund", amount: "70.00" });
    expect(j.categoryAfter?.categoryId).toBe(m.categorias.gatos);
    expect(j.previousCategoryAfter?.categoryId).toBe(m.categorias.mercado);
  });

  it("A-15 [c40]: un ajuste de saldo y un ajuste de cierre → 409 not_editable, también con un cuerpo de otro tipo (antes de mirar los campos)", async () => {
    m = await buildWorld(p);
    const saldo = await movimiento(p, m.X, m.ana, {
      kind: "balance_adjustment",
      cuenta: m.cuentas.nequiAna,
      monto: 500n,
      direction: "inflow",
    });
    // El ajuste de cierre no lo produce ninguna API de v1: se inserta por SQL.
    const { id: cierre } = await p.movement.create({
      data: {
        spaceId: m.X,
        kind: "closing_adjustment",
        direction: "outflow",
        amountCents: 700n,
        accountId: m.cuentas.nequiAna,
        occurredOn: new Date(`${HOY}T00:00:00.000Z`),
        createdById: m.ana.id,
        updatedById: m.ana.id,
      },
      select: { id: true },
    });
    const antes = await huella(m.X);
    for (const id of [saldo, cierre]) {
      for (const cambios of [{ amount: "100.00" }, { toAccountId: m.cuentas.bancoBeto }]) {
        const res = await editar(m.ana.sesion, id, { version: 1, ...cambios });
        expect(res.status).toBe(409);
        expect((await cuerpo<ProblemaJ>(res)).code).toBe("not_editable");
      }
    }
    expect(await huella(m.X)).toBe(antes);
    expect((await fila(saldo)).amountCents).toBe(500n);
  });

  it("A-15 [c40]: «solo version» y `kind` siguen siendo 400 también sobre un ajuste (el esquema permisivo va antes del bloqueo)", async () => {
    m = await buildWorld(p);
    const saldo = await movimiento(p, m.X, m.ana, {
      kind: "balance_adjustment",
      cuenta: m.cuentas.nequiAna,
      monto: 500n,
    });
    expect((await editar(m.ana.sesion, saldo, { version: 1 })).status).toBe(400);
    expect(
      (await editar(m.ana.sesion, saldo, { version: 1, kind: "income", amount: "1.00" })).status,
    ).toBe(400);
  });
});

// ───────────────────────────── 3. E-30 editar: versión, anulado, sin cambio (c41, c44) ─────────────────────────────

describe("F5-04b E-30 editar: A-3, sin cambio y anulado (c41, c44)", () => {
  it("A-3 [c41]: version vieja → 409 version_conflict y nada cambia, aunque los valores sean los mismos (la versión se mira antes que «sin cambio»)", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    expect((await editar(m.ana.sesion, g.id, { version: 1, amount: "150.00" })).status).toBe(200);
    const antes = await huella(m.X);
    const filaAntes = await fila(g.id);
    for (const cuerpoPatch of [
      { version: 1, amount: "999.00" },
      { version: 1, amount: "150.00" },
    ]) {
      const res = await editar(m.beto.sesion, g.id, cuerpoPatch);
      expect(res.status).toBe(409);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("version_conflict");
    }
    expect(await huella(m.X)).toBe(antes);
    expect(await fila(g.id)).toEqual(filaAntes);
  });

  it("A-3 [c41]: mismos valores que los guardados (normalizados) con la version vigente → 200 SIN escribir: ni version, ni updated_at, ni auditoría", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ note: "hola", subcategoryId: m.subcategorias.proteina }));
    const antes = await huella(m.X);
    const filaAntes = await fila(g.id);
    const res = await editar(m.beto.sesion, g.id, {
      version: 1,
      amount: "200.00",
      accountId: m.cuentas.nequiAna.toUpperCase(),
      categoryId: m.categorias.mercado.toUpperCase(),
      subcategoryId: m.subcategorias.proteina,
      occurredOn: HOY,
      note: "  hola  ",
    });
    expect(res.status).toBe(200);
    const j = await cuerpo<SalidaJ>(res);
    expect(j.movement).toMatchObject({ id: g.id, version: 1, amount: "200.00" });
    expect(j.categoryAfter?.categoryId).toBe(m.categorias.mercado);
    expect(j).not.toHaveProperty("previousCategoryAfter");
    expect(await huella(m.X)).toBe(antes);
    expect(await fila(g.id)).toEqual(filaAntes);
    expect(await auditoriaDe(g.id)).toHaveLength(1);
  });

  it("A-3 [c41]: subcategoryId ausente ≠ null; null sobre «sin subcategoría» y note «» sobre «sin nota» son sin cambio", async () => {
    m = await buildWorld(p);
    const sin = await nuevo(gasto());
    const antes = await huella(m.X);
    for (const cambios of [{ subcategoryId: null }, { note: "" }, { note: "   " }]) {
      const res = await editar(m.ana.sesion, sin.id, { version: 1, ...cambios });
      expect(res.status).toBe(200);
      expect((await cuerpo<SalidaJ>(res)).movement.version).toBe(1);
    }
    expect(await huella(m.X)).toBe(antes);
    // Con subcategoría guardada, `null` SÍ es un cambio (la quita) y sube la versión.
    const con = await nuevo(gasto({ subcategoryId: m.subcategorias.aseo }));
    const quita = await editar(m.ana.sesion, con.id, { version: 1, subcategoryId: null });
    expect((await cuerpo<SalidaJ>(quita)).movement.version).toBe(2);
    // Un monto distinto por un solo centavo también escribe.
    const distinto = await editar(m.ana.sesion, sin.id, { version: 1, amount: "200.01" });
    expect((await cuerpo<SalidaJ>(distinto)).movement.version).toBe(2);
  });

  it("A-13 / A-3 [c41]: el 200 «sin cambio» trae el categoryAfter leído AHORA (no el de la creación)", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    // Otra asignación posterior (por SQL) mueve la D: el sin cambio debe verla.
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(700));
    const esperada = await dSql(m.categorias.mercado, NOVIEMBRE);
    const res = await editar(m.ana.sesion, g.id, { version: 1, amount: "200.00" });
    expect(res.status).toBe(200);
    expect((await cuerpo<SalidaJ>(res)).categoryAfter).toEqual({
      categoryId: m.categorias.mercado,
      period: "2026-11",
      available: texto(esperada),
      status: "normal",
    });
    expect(await auditoriaDe(g.id)).toHaveLength(1);
  });

  it("A-3 [c41]: la validación de lo guardado archivado va después de «sin cambio»: mismos valores sobre una cuenta archivada → 200", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    await archivarCuenta(m.cuentas.nequiAna);
    const res = await editar(m.ana.sesion, g.id, { version: 1, amount: "200.00" });
    expect(res.status).toBe(200);
    expect((await cuerpo<SalidaJ>(res)).movement).toMatchObject({ version: 1, editable: false });
  });

  it("UC-15 [c44]: editar un movimiento anulado → 409 already_voided; la versión vieja da version_conflict (se mira antes)", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    expect((await anular(m.ana.sesion, g.id, 1)).status).toBe(200);
    const antes = await huella(m.X);
    const vigente = await editar(m.ana.sesion, g.id, { version: 2, amount: "150.00" });
    expect(vigente.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(vigente)).code).toBe("already_voided");
    const vieja = await editar(m.ana.sesion, g.id, { version: 1, amount: "150.00" });
    expect(vieja.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(vieja)).code).toBe("version_conflict");
    expect(await huella(m.X)).toBe(antes);
  });

  it("UC-15 [c44]: «sin cambio» sobre un anulado tampoco pasa: already_voided manda sobre el 200 sin cambio", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    await anular(m.ana.sesion, g.id, 1);
    const res = await editar(m.ana.sesion, g.id, { version: 2, amount: "200.00" });
    expect(res.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(res)).code).toBe("already_voided");
  });
});

// ───────────────────────────── 4. E-30 editar: referencias archivadas (c42, c43) ─────────────────────────────

describe("F5-04b E-30 editar: RN-21, A-10 (c42, c43)", () => {
  it("RN-21 [c42]: cuenta GUARDADA archivada → 409 resource_archived/accountId, aunque la edición la cambie por otra activa; nada se escribe", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    await archivarCuenta(m.cuentas.nequiAna);
    const antes = await huella(m.X);
    for (const cambios of [{ amount: "150.00" }, { accountId: m.cuentas.bancoBeto }]) {
      const res = await editar(m.ana.sesion, g.id, { version: 1, ...cambios });
      expect(res.status).toBe(409);
      expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
        code: "resource_archived",
        field: "accountId",
      });
    }
    expect(await huella(m.X)).toBe(antes);
    expect((await fila(g.id)).version).toBe(1);
  });

  it("RN-21 [c42]: transferencia con el destino archivado → toAccountId; con el origen archivado → fromAccountId; con los dos, fromAccountId", async () => {
    m = await buildWorld(p);
    const t = await nuevo(transferencia());
    await archivarCuenta(m.cuentas.bancoBeto);
    const destino = await editar(m.ana.sesion, t.id, { version: 1, amount: "250.00" });
    expect(destino.status).toBe(409);
    expect(await cuerpo<ProblemaJ>(destino)).toMatchObject({
      code: "resource_archived",
      field: "toAccountId",
    });
    await archivarCuenta(m.cuentas.nequiAna);
    const ambas = await editar(m.ana.sesion, t.id, { version: 1, amount: "250.00" });
    expect(await cuerpo<ProblemaJ>(ambas)).toMatchObject({
      code: "resource_archived",
      field: "fromAccountId",
    });
    const origen = await nuevo(
      transferencia({ fromAccountId: m.cuentas.conjunta, toAccountId: m.cuentas.tarjetaBeto }),
    );
    await archivarCuenta(m.cuentas.conjunta);
    const soloOrigen = await editar(m.ana.sesion, origen.id, { version: 1, amount: "10.00" });
    expect(await cuerpo<ProblemaJ>(soloOrigen)).toMatchObject({
      code: "resource_archived",
      field: "fromAccountId",
    });
  });

  it("RN-21 [c42]: categoría GUARDADA archivada → categoryId (aunque cambie a otra); con la cuenta también archivada gana accountId", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    await archivarCategoria(m.categorias.mercado);
    for (const cambios of [
      { note: "x" },
      { categoryId: m.categorias.gatos, subcategoryId: null },
    ]) {
      const res = await editar(m.ana.sesion, g.id, { version: 1, ...cambios });
      expect(res.status).toBe(409);
      expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
        code: "resource_archived",
        field: "categoryId",
      });
    }
    await archivarCuenta(m.cuentas.nequiAna);
    const ambas = await editar(m.ana.sesion, g.id, { version: 1, note: "y" });
    expect(await cuerpo<ProblemaJ>(ambas)).toMatchObject({
      code: "resource_archived",
      field: "accountId",
    });
  });

  it("RN-21 [c42]: una referencia NUEVA archivada es 422 invalid_reference (no 409): cuenta, destino, categoría y subcategoría", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const t = await nuevo(transferencia());
    await archivarCuenta(m.cuentas.conjunta);
    await archivarCategoria(m.categorias.motos);
    await archivarSubcategoria(m.subcategorias.aseo);
    const antes = await huella(m.X);
    const casos: [string, string, Record<string, unknown>, string][] = [
      ["cuenta nueva archivada", g.id, { accountId: m.cuentas.conjunta }, "accountId"],
      [
        "categoría nueva archivada",
        g.id,
        { categoryId: m.categorias.motos, subcategoryId: null },
        "categoryId",
      ],
      [
        "subcategoría nueva archivada",
        g.id,
        { subcategoryId: m.subcategorias.aseo },
        "subcategoryId",
      ],
      ["destino nuevo archivado", t.id, { toAccountId: m.cuentas.conjunta }, "toAccountId"],
      ["origen nuevo archivado", t.id, { fromAccountId: m.cuentas.conjunta }, "fromAccountId"],
    ];
    for (const [nombre, id, cambios, campo] of casos) {
      const res = await editar(m.ana.sesion, id, { version: 1, ...cambios });
      expect(res.status, nombre).toBe(422);
      expect(await cuerpo<ProblemaJ>(res), nombre).toMatchObject({
        code: "invalid_reference",
        field: campo,
      });
    }
    expect(await huella(m.X)).toBe(antes);
  });

  it("A-10 [c42]: inexistente, de otro espacio, archivada o borrada → el MISMO 422 byte a byte; también la categoría y el orden de los campos", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const archivada = await cuentaAbiertaEl("Archivada", "2026-01-01", m.ana);
    await archivarCuenta(archivada);
    const borrada = await cuentaAbiertaEl("Borrada", "2026-01-01", m.ana);
    await p.account.update({
      where: { id: borrada },
      data: { deletedAt: new Date() },
      select: { id: true },
    });
    const cuerpos = new Set<string>();
    for (const cuenta of [randomUUID(), m.cuentas.cajaCarla, archivada, borrada]) {
      const res = await editar(m.ana.sesion, g.id, { version: 1, accountId: cuenta });
      expect(res.status).toBe(422);
      cuerpos.add(await sinRequestId(res));
    }
    expect(cuerpos.size).toBe(1);
    expect(JSON.parse([...cuerpos][0]!)).toMatchObject({
      code: "invalid_reference",
      field: "accountId",
    });
    const categorias = new Set<string>();
    for (const categoria of [randomUUID(), m.categorias.hogar]) {
      const res = await editar(m.ana.sesion, g.id, {
        version: 1,
        categoryId: categoria,
        subcategoryId: null,
      });
      expect(res.status).toBe(422);
      categorias.add(await sinRequestId(res));
    }
    expect(categorias.size).toBe(1);
    expect(JSON.parse([...categorias][0]!)).toMatchObject({ field: "categoryId" });
    // Orden: la cuenta inválida gana a la categoría inválida.
    const ambas = await editar(m.ana.sesion, g.id, {
      version: 1,
      accountId: randomUUID(),
      categoryId: randomUUID(),
      subcategoryId: null,
    });
    expect(await cuerpo<ProblemaJ>(ambas)).toMatchObject({ field: "accountId" });
  });

  it("A-10 [c42]: la referencia nueva se valida CONTRA el espacio: una subcategoría de otro espacio o de otra categoría es subcategoryId", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    for (const sub of [m.subcategorias.luz, randomUUID()]) {
      const res = await editar(m.ana.sesion, g.id, { version: 1, subcategoryId: sub });
      expect(res.status).toBe(422);
      expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
        code: "invalid_reference",
        field: "subcategoryId",
      });
    }
  });

  it("A-10 / RN-21 [c43]: con la subcategoría guardada archivada (categoría activa) el movimiento sigue editable: se edita el monto y Aseo se conserva", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ subcategoryId: m.subcategorias.aseo }));
    await archivarSubcategoria(m.subcategorias.aseo);
    expect(await cuerpo<MovJ>(await leer(m.ana.sesion, g.id))).toMatchObject({
      editable: true,
      subcategory: { id: m.subcategorias.aseo },
    });
    const res = await editar(m.ana.sesion, g.id, { version: 1, amount: "150.00" });
    expect(res.status).toBe(200);
    const j = await cuerpo<SalidaJ>(res);
    expect(j.movement).toMatchObject({
      amount: "150.00",
      editable: true,
      subcategory: { id: m.subcategorias.aseo },
    });
    expect((await fila(g.id)).subcategoryId).toBe(m.subcategorias.aseo);
  });

  it("A-10 [c43]: reenviar el MISMO subcategoryId archivado vale y es «sin cambio» en ese campo (sola: 200 sin escribir; con otro cambio: solo ese)", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ subcategoryId: m.subcategorias.aseo }));
    await archivarSubcategoria(m.subcategorias.aseo);
    const sola = await editar(m.ana.sesion, g.id, {
      version: 1,
      subcategoryId: m.subcategorias.aseo,
    });
    expect(sola.status).toBe(200);
    expect((await cuerpo<SalidaJ>(sola)).movement.version).toBe(1);
    const conNota = await editar(m.ana.sesion, g.id, {
      version: 1,
      subcategoryId: m.subcategorias.aseo,
      note: "nota nueva",
    });
    expect(conNota.status).toBe(200);
    expect((await cuerpo<SalidaJ>(conNota)).movement).toMatchObject({
      version: 2,
      note: "nota nueva",
    });
    expect((await auditoriaDe(g.id))[1]!.changes).toEqual({ note: [null, "nota nueva"] });
  });

  it("A-10 [c43]: elegir como NUEVA otra subcategoría archivada sí es 422", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ subcategoryId: m.subcategorias.proteina }));
    await archivarSubcategoria(m.subcategorias.aseo);
    const res = await editar(m.ana.sesion, g.id, {
      version: 1,
      subcategoryId: m.subcategorias.aseo,
    });
    expect(res.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
      code: "invalid_reference",
      field: "subcategoryId",
    });
  });
});

// ───────────────────────────── 5. E-31 anular (c45–c49) ─────────────────────────────

describe("F5-04b E-31 anular (c45–c49)", () => {
  it("UC-15 anular [c45]: anular un gasto de 200 en Mercado → 200 voided/editable false/readOnlyReason voided; saldo y D vuelven; sigue en la tabla y en E-27; auditoría void con voidedById; categoryAfter de Mercado", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(1000));
    const saldoPrevio = await saldoSql(m.cuentas.nequiAna);
    const dPrevia = await dSql(m.categorias.mercado, NOVIEMBRE);
    const g = await nuevo(gasto());
    const creada = await fila(g.id);
    expect(await saldoSql(m.cuentas.nequiAna)).toBe(saldoPrevio - centavos(200));
    const res = await anular(m.beto.sesion, g.id, 1);
    expect(res.status).toBe(200);
    const j = await cuerpo<SalidaJ>(res);
    expect(j.movement).toMatchObject({
      id: g.id,
      voided: true,
      editable: false,
      readOnlyReason: "voided",
      version: 2,
    });
    expect(Object.keys(j).sort()).toEqual(["categoryAfter", "movement"]);
    expect(await saldoSql(m.cuentas.nequiAna)).toBe(saldoPrevio);
    expect(await dSql(m.categorias.mercado, NOVIEMBRE)).toBe(dPrevia);
    expect(j.categoryAfter).toEqual({
      categoryId: m.categorias.mercado,
      period: "2026-11",
      available: texto(dPrevia),
      status: "normal",
    });
    // Sigue en la tabla (no se borra) y se lee por E-27.
    const f = await fila(g.id);
    expect(f.updatedAt.getTime()).toBeGreaterThan(creada.updatedAt.getTime());
    expect(f.voidedAt).not.toBeNull();
    expect(f).toMatchObject({ voidedById: m.beto.id, updatedById: m.beto.id, version: 2 });
    expect(await cuerpo<MovJ>(await leer(m.ana.sesion, g.id))).toMatchObject({
      voided: true,
      editable: false,
    });
    const eventos = await auditoriaDe(g.id);
    expect(eventos.map((e) => e.action)).toEqual(["create", "void"]);
    expect(eventos[1]).toMatchObject({ actorId: m.beto.id, spaceId: m.X });
    expect(eventos[1]!.changes).toMatchObject({ voidedById: [null, m.beto.id] });
  });

  it("UC-15 anular [c45]: anular un ingreso y una transferencia no trae categoryAfter", async () => {
    m = await buildWorld(p);
    const i = await nuevo(ingreso());
    const t = await nuevo(transferencia());
    for (const id of [i.id, t.id]) {
      const res = await anular(m.ana.sesion, id, 1);
      expect(res.status).toBe(200);
      expect(Object.keys(await cuerpo<SalidaJ>(res))).toEqual(["movement"]);
    }
  });

  it("UC-15 dos veces [c46]: anular de nuevo con la version vigente → 409 already_voided; con la vieja → 409 version_conflict (se mira antes)", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    expect((await anular(m.ana.sesion, g.id, 1)).status).toBe(200);
    const antes = await huella(m.X);
    const vigente = await anular(m.ana.sesion, g.id, 2);
    expect(vigente.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(vigente)).code).toBe("already_voided");
    const vieja = await anular(m.ana.sesion, g.id, 1);
    expect(vieja.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(vieja)).code).toBe("version_conflict");
    expect(await huella(m.X)).toBe(antes);
    expect((await fila(g.id)).version).toBe(2);
  });

  it("A-3 [c46]: anular con una version que no es la vigente de un movimiento VIVO → 409 version_conflict y no se anula", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    expect((await editar(m.ana.sesion, g.id, { version: 1, amount: "150.00" })).status).toBe(200);
    const res = await anular(m.ana.sesion, g.id, 1);
    expect(res.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(res)).code).toBe("version_conflict");
    expect((await fila(g.id)).voidedAt).toBeNull();
  });

  it("RN-17 [c47]: con PA = 50, anular un ingreso de 200 → 200 y PA = −150 (se permite)", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(150));
    const i = await nuevo(ingreso());
    expect(await paSql(m.X)).toBe(centavos(50));
    const res = await anular(m.ana.sesion, i.id, 1);
    expect(res.status).toBe(200);
    expect(await paSql(m.X)).toBe(-centavos(150));
    expect(await saldoSql(m.cuentas.conjunta)).toBe(0n);
  });

  it("RN-21 / A-15 [c48]: anular con la cuenta archivada → 409 resource_archived/accountId; el origen o el destino de una transferencia → fromAccountId / toAccountId; la categoría → categoryId", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ accountId: m.cuentas.conjunta }));
    const t1 = await nuevo(
      transferencia({ fromAccountId: m.cuentas.tarjetaBeto, toAccountId: m.cuentas.bancoBeto }),
    );
    const t2 = await nuevo(
      transferencia({ fromAccountId: m.cuentas.nequiAna, toAccountId: m.cuentas.bancoBeto }),
    );
    const c = await nuevo(gasto({ categoryId: m.categorias.ropa }));
    await archivarCuenta(m.cuentas.conjunta);
    await archivarCuenta(m.cuentas.tarjetaBeto);
    await archivarCuenta(m.cuentas.bancoBeto);
    await archivarCategoria(m.categorias.ropa);
    const antes = await huella(m.X);
    const casos: [string, string, string][] = [
      ["cuenta del gasto", g.id, "accountId"],
      ["origen de una transferencia", t1.id, "fromAccountId"],
      ["destino de una transferencia", t2.id, "toAccountId"],
      ["categoría", c.id, "categoryId"],
    ];
    for (const [nombre, id, campo] of casos) {
      const res = await anular(m.ana.sesion, id, 1);
      expect(res.status, nombre).toBe(409);
      expect(await cuerpo<ProblemaJ>(res), nombre).toMatchObject({
        code: "resource_archived",
        field: campo,
      });
    }
    expect(await huella(m.X)).toBe(antes);
    for (const id of [g.id, t1.id, t2.id, c.id]) expect((await fila(id)).voidedAt).toBeNull();
  });

  it("A-15 [c48]: anular un ajuste de saldo → 200 (los ajustes se anulan, no se editan); con su cuenta archivada → 409 accountId; el ajuste de cierre también se anula", async () => {
    m = await buildWorld(p);
    // Un ajuste por la API (E-25): gasto de 200 → saldo −200 → ajustar a 0.
    await nuevo(gasto());
    const ajuste = await ajustarSaldo(m.ana.sesion, m.cuentas.nequiAna, "0.00", "-200.00");
    expect(ajuste.status).toBe(201);
    const idAjuste = (await cuerpo<{ movement: MovJ }>(ajuste)).movement.id;
    const saldoAntes = await saldoSql(m.cuentas.nequiAna);
    expect(saldoAntes).toBe(0n);
    const res = await anular(m.ana.sesion, idAjuste, 1);
    expect(res.status).toBe(200);
    const j = await cuerpo<SalidaJ>(res);
    expect(j.movement).toMatchObject({ kind: "balance_adjustment", voided: true, version: 2 });
    expect(j).not.toHaveProperty("categoryAfter");
    expect(await saldoSql(m.cuentas.nequiAna)).toBe(-centavos(200));
    expect((await auditoriaDe(idAjuste)).map((e) => e.action)).toEqual(["create", "void"]);
    const { id: cierre } = await p.movement.create({
      data: {
        spaceId: m.X,
        kind: "closing_adjustment",
        direction: "inflow",
        amountCents: 700n,
        accountId: m.cuentas.bancoBeto,
        occurredOn: new Date(`${HOY}T00:00:00.000Z`),
        createdById: m.ana.id,
        updatedById: m.ana.id,
      },
      select: { id: true },
    });
    expect((await anular(m.ana.sesion, cierre, 1)).status).toBe(200);
    // Ajuste sobre una cuenta archivada: el 409 aplica también a los ajustes.
    const otro = await movimiento(p, m.X, m.ana, {
      kind: "balance_adjustment",
      cuenta: m.cuentas.conjunta,
      monto: 100n,
    });
    await archivarCuenta(m.cuentas.conjunta);
    const archivado = await anular(m.ana.sesion, otro, 1);
    expect(archivado.status).toBe(409);
    expect(await cuerpo<ProblemaJ>(archivado)).toMatchObject({
      code: "resource_archived",
      field: "accountId",
    });
  });

  it("UC-15 [c49]: anular una transferencia de 300 devuelve las dos cuentas; PA y D quedan iguales", async () => {
    m = await buildWorld(p);
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(1000));
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(400));
    const saldos = await saldosDeX();
    const pa = await paSql(m.X);
    const ds = await todasLasD(NOVIEMBRE);
    const t = await nuevo(transferencia());
    const movida = await saldosDeX();
    expect(movida.nequiAna).toBe(saldos.nequiAna! - centavos(300));
    expect(movida.bancoBeto).toBe(saldos.bancoBeto! + centavos(300));
    expect((await anular(m.ana.sesion, t.id, 1)).status).toBe(200);
    expect(await saldosDeX()).toEqual(saldos);
    expect(await paSql(m.X)).toBe(pa);
    expect(await todasLasD(NOVIEMBRE)).toEqual(ds);
  });

  it("CT-01 [c45]: anular un movimiento que no existe es el 404 canónico; el cuerpo mal formado (sin version, con campos extra) es 400", async () => {
    m = await buildWorld(p);
    const res = await anular(m.ana.sesion, randomUUID(), 1);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(CUERPO_404);
    const g = await nuevo(gasto());
    for (const mal of [{}, { version: 1, amount: "1.00" }, { version: "1" }, { version: 0 }]) {
      const r = await llamar(
        m.ana.sesion,
        R.anular.POST,
        "POST",
        rutaVoid(m.X, g.id),
        { spaceId: m.X, movementId: g.id },
        mal,
      );
      expect(r.status).toBe(400);
      expect((await cuerpo<ProblemaJ>(r)).code).toBe("invalid_request");
    }
    expect((await fila(g.id)).voidedAt).toBeNull();
  });
});

// ───────────────────────────── 6. concurrencia (c58) ─────────────────────────────

describe("F5-04b CT-05 concurrencia (c58)", () => {
  /** Calienta las conexiones de las rutas antes de tomar el bloqueo (R83): los 2 s miden solo la espera. */
  const calentar = (s: Sesion[]) => async () => {
    await Promise.all(
      s.map((x) =>
        llamar(x, R.contexto.GET, "GET", `/api/v1/spaces/${m.X}/movement-entry-context`, {
          spaceId: m.X,
        }),
      ),
    );
  };

  it("CT-05 [c58]: Ana y Beto editan el mismo gasto con la misma version a la vez → un 200 y un 409 version_conflict; version 2, una sola auditoría de update", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const params = { spaceId: m.X, movementId: g.id };
    const [a, b] = await carrera(
      p,
      m,
      [
        conQuien(
          R.movimiento.PATCH,
          rutaMov(m.X, g.id),
          params,
          { version: 1, amount: "150.00" },
          "PATCH",
        ),
        conQuien(
          R.movimiento.PATCH,
          rutaMov(m.X, g.id),
          params,
          { version: 1, amount: "120.00" },
          "PATCH",
        ),
      ],
      { p0: m.ana.sesion, p1: m.beto.sesion },
      calentar([m.ana.sesion, m.beto.sesion]),
    );
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    const perdedora = [a!, b!].find((r) => r.status === 409)!;
    expect((await cuerpo<ProblemaJ>(perdedora)).code).toBe("version_conflict");
    const ganadora = await cuerpo<SalidaJ>([a!, b!].find((r) => r.status === 200)!);
    const f = await fila(g.id);
    expect(f.version).toBe(2);
    expect(f.amountCents).toBe(centavos(Number(ganadora.movement.amount)));
    expect((await auditoriaDe(g.id)).map((e) => e.action)).toEqual(["create", "update"]);
  });

  it("CT-05 [c58]: editar contra anular con la misma version → un 200 y un 409 version_conflict; el movimiento queda en version 2 con un solo evento nuevo", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const params = { spaceId: m.X, movementId: g.id };
    const [a, b] = await carrera(
      p,
      m,
      [
        conQuien(
          R.movimiento.PATCH,
          rutaMov(m.X, g.id),
          params,
          { version: 1, amount: "150.00" },
          "PATCH",
        ),
        conQuien(R.anular.POST, rutaVoid(m.X, g.id), params, { version: 1 }),
      ],
      { p0: m.ana.sesion, p1: m.beto.sesion },
      calentar([m.ana.sesion, m.beto.sesion]),
    );
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    expect((await cuerpo<ProblemaJ>([a!, b!].find((r) => r.status === 409)!)).code).toBe(
      "version_conflict",
    );
    const f = await fila(g.id);
    expect(f.version).toBe(2);
    const eventos = (await auditoriaDe(g.id)).map((e) => e.action);
    expect(eventos).toHaveLength(2);
    // Si ganó la anulación, la edición NO se aplicó; si ganó la edición, no quedó anulado.
    if (eventos[1] === "void") {
      expect(f.voidedAt).not.toBeNull();
      expect(f.amountCents).toBe(20000n);
    } else {
      expect(eventos[1]).toBe("update");
      expect(f.voidedAt).toBeNull();
      expect(f.amountCents).toBe(15000n);
    }
  });

  it("CT-05 [c58]: dos anulaciones simultáneas con la misma version → un 200 y un 409 version_conflict; una sola auditoría void", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const params = { spaceId: m.X, movementId: g.id };
    const pedir = conQuien(R.anular.POST, rutaVoid(m.X, g.id), params, { version: 1 });
    const [a, b] = await carrera(
      p,
      m,
      [pedir, pedir],
      { p0: m.ana.sesion, p1: m.beto.sesion },
      calentar([m.ana.sesion, m.beto.sesion]),
    );
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    expect((await cuerpo<ProblemaJ>([a!, b!].find((r) => r.status === 409)!)).code).toBe(
      "version_conflict",
    );
    expect((await auditoriaDe(g.id)).map((e) => e.action)).toEqual(["create", "void"]);
  });
});

// ───────────────────────────── 7. autorización y auditoría (parte de c59 y c60) ─────────────────────────────

const registro = RUTAS as unknown as Record<string, DefinicionRuta | undefined>;
const PATH_MOV = "/api/v1/spaces/:spaceId/movements/:movementId";

describe("F5-04b T-3 y auditoría de E-27, E-30 y E-31 (c59, c60)", () => {
  it("T-3 [c59]: E-27, E-30 y E-31 están en el registro con su método, ruta, perfil member, entrada y errores; maxDuration 25 en las dos rutas", () => {
    expect(registro["E-27"]).toMatchObject({ method: "GET", path: PATH_MOV, access: "member" });
    expect(registro["E-30"]).toMatchObject({ method: "PATCH", path: PATH_MOV, access: "member" });
    expect(registro["E-31"]).toMatchObject({
      method: "POST",
      path: `${PATH_MOV}/void`,
      access: "member",
    });
    expect([...(registro["E-27"]?.errors ?? [])]).toEqual([]);
    expect([...(registro["E-30"]?.errors ?? [])].sort()).toEqual([
      "already_voided",
      "date_out_of_range",
      "invalid_reference",
      "not_editable",
      "resource_archived",
      "version_conflict",
    ]);
    expect([...(registro["E-31"]?.errors ?? [])].sort()).toEqual([
      "already_voided",
      "resource_archived",
      "version_conflict",
    ]);
    for (const id of ["E-27", "E-30", "E-31"]) {
      expect(Object.keys(registro[id]?.output ?? {}), id).toEqual(["200"]);
    }
    expect(registro["E-27"]?.input).toBeUndefined();
    expect(registro["E-30"]?.input).toBeDefined();
    expect(registro["E-31"]?.input).toBeDefined();
    expect(R.movimiento.maxDuration).toBe(25);
    expect(R.anular.maxDuration).toBe(25);
  });

  it("T-3 [c59]: An 401, SE 404 y Ot 404 (cuerpo canónico) en E-27, E-30 y E-31 aunque el cuerpo sea válido; Pr y Co pasan; las denegadas no escriben", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const antes = await huella(m.X);
    const filaAntes = await fila(g.id);
    const todas = (s: Quien) => [
      () => leer(s, g.id),
      () => editar(s, g.id, { version: 1, amount: "150.00" }),
      () => anular(s, g.id, 1),
    ];
    for (const llamarRuta of todas(null)) {
      const res = await llamarRuta();
      expect(res.status).toBe(401);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("unauthenticated");
    }
    for (const intruso of [m.dani.sesion, m.carla.sesion]) {
      for (const llamarRuta of todas(intruso)) {
        const res = await llamarRuta();
        expect(res.status).toBe(404);
        expect(await res.text()).toBe(CUERPO_404);
      }
    }
    expect(await huella(m.X)).toBe(antes);
    expect(await fila(g.id)).toEqual(filaAntes);
    expect((await leer(m.ana.sesion, g.id)).status).toBe(200);
    expect((await editar(m.beto.sesion, g.id, { version: 1, amount: "150.00" })).status).toBe(200);
    expect((await anular(m.ana.sesion, g.id, 2)).status).toBe(200);
  });

  it("T-3 [c59]: un spaceId o un movementId mal formado o inventado da el mismo 404 canónico en las tres rutas", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    for (const malo of ["no-es-uuid", randomUUID()]) {
      for (const res of [
        await leer(m.ana.sesion, g.id, malo),
        await editar(m.ana.sesion, g.id, { version: 1, amount: "150.00" }, malo),
        await anular(m.ana.sesion, g.id, 1, malo),
        await leer(m.ana.sesion, malo),
        await editar(m.ana.sesion, malo, { version: 1, amount: "150.00" }),
        await anular(m.ana.sesion, malo, 1),
      ]) {
        expect(res.status).toBe(404);
        expect(await res.text()).toBe(CUERPO_404);
      }
    }
    expect((await fila(g.id)).version).toBe(1);
  });

  it("CT-01 capa 2 [c60]: Carla (en Y) pide E-27, E-30 y E-31 sobre un movimiento de X → el 404 canónico, byte a byte igual al de un UUID inventado y al de uno mal formado; nada cambia", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const antesX = await huella(m.X);
    const antesY = await huella(m.Y);
    const filaAntes = await fila(g.id);
    const cuerpos = new Set<string>();
    for (const id of [g.id, randomUUID(), "no-es-uuid"]) {
      for (const res of [
        await leer(m.carla.sesion, id, m.Y),
        await editar(m.carla.sesion, id, { version: 1, amount: "150.00" }, m.Y),
        await anular(m.carla.sesion, id, 1, m.Y),
      ]) {
        expect(res.status).toBe(404);
        cuerpos.add(await res.text());
      }
    }
    expect([...cuerpos]).toEqual([CUERPO_404]);
    expect(await huella(m.X)).toBe(antesX);
    expect(await huella(m.Y)).toBe(antesY);
    expect(await fila(g.id)).toEqual(filaAntes);
  });

  it("CT-07 [c60]: crear, editar y anular dejan su audit_event con el antes y el después, montos como texto de centavos; moneo_app no puede editar ni borrar audit_event", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ note: "inicial" }));
    expect(
      (await editar(m.beto.sesion, g.id, { version: 1, amount: "150.00", note: "final" })).status,
    ).toBe(200);
    expect((await anular(m.ana.sesion, g.id, 2)).status).toBe(200);
    const eventos = await auditoriaDe(g.id);
    expect(eventos.map((e) => [e.action, e.actorId])).toEqual([
      ["create", m.ana.id],
      ["update", m.beto.id],
      ["void", m.ana.id],
    ]);
    expect(eventos[0]!.changes).toMatchObject({
      amountCents: [null, "20000"],
      note: [null, "inicial"],
    });
    expect(eventos[1]!.changes).toEqual({
      amountCents: ["20000", "15000"],
      note: ["inicial", "final"],
    });
    expect(eventos[2]!.changes).toMatchObject({ voidedById: [null, m.ana.id] });
    const sqlstate = (err: unknown) =>
      (err as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } }).meta
        ?.driverAdapterError?.cause?.originalCode;
    const evento = eventos[1]!;
    // 42501 = permiso denegado (moneo_app solo tiene INSERT y SELECT sobre audit_event).
    expect(
      sqlstate(
        await p.auditEvent
          .updateMany({ where: { id: evento.id }, data: { actorId: m.ana.id } })
          .catch((x: unknown) => x),
      ),
    ).toBe("42501");
    expect(
      sqlstate(
        await p.auditEvent.deleteMany({ where: { id: evento.id } }).catch((x: unknown) => x),
      ),
    ).toBe("42501");
    expect(await auditoriaDe(g.id)).toHaveLength(3);
  });

  it("CT-07 / M-5 [c60]: moneo_app no puede tocar las columnas que la edición no escribe (kind, client_request_id, created_by_id, space_id) pero sí las suyas", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    const sqlstate = (err: unknown) =>
      (err as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } }).meta
        ?.driverAdapterError?.cause?.originalCode;
    for (const data of [
      { kind: "income" as const },
      { clientRequestId: randomUUID() },
      { createdById: m.beto.id },
    ]) {
      expect(
        sqlstate(
          await p.movement.updateMany({ where: { id: g.id }, data }).catch((x: unknown) => x),
        ),
      ).toBe("42501");
    }
    expect((await p.movement.updateMany({ where: { id: g.id }, data: { note: "ok" } })).count).toBe(
      1,
    );
  });
});

// ───────────────────────────── 8. orden de validación y frontera de Bogotá (revisor, pasada 1) ─────────────────────────────

describe("F5-04b orden de validación de E-30 y E-31 (EN-28.5) y «hoy» de Bogotá", () => {
  it("EN-28.5 [c38/c41]: origen = destino (400) gana a version_conflict; un campo de otro tipo (400) también", async () => {
    m = await buildWorld(p);
    const t = await nuevo(transferencia());
    expect((await editar(m.ana.sesion, t.id, { version: 1, amount: "250.00" })).status).toBe(200);
    const igual = await editar(m.ana.sesion, t.id, { version: 1, toAccountId: m.cuentas.nequiAna });
    expect(igual.status).toBe(400);
    expect((await cuerpo<ProblemaJ>(igual)).errors).toEqual([
      { field: "toAccountId", rule: "same_account" },
    ]);
    const ajeno = await editar(m.ana.sesion, t.id, { version: 1, categoryId: m.categorias.gatos });
    expect(ajeno.status).toBe(400);
    expect((await cuerpo<ProblemaJ>(ajeno)).code).toBe("invalid_request");
  });

  it("EN-28.5 [c42]: la referencia GUARDADA archivada (409) gana a una referencia NUEVA inválida (422)", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    await archivarCategoria(m.categorias.mercado);
    const res = await editar(m.ana.sesion, g.id, { version: 1, accountId: randomUUID() });
    expect(res.status).toBe(409);
    expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
      code: "resource_archived",
      field: "categoryId",
    });
  });

  it("EN-28.5 [c39/c42]: una referencia nueva inválida (422 invalid_reference) gana a una fecha inválida (422 date_out_of_range)", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    // Control: la fecha, sola, es un 422 date_out_of_range (mañana respecto al reloj fijado).
    const sola = await editar(m.ana.sesion, g.id, { version: 1, occurredOn: "2026-11-21" });
    expect((await cuerpo<ProblemaJ>(sola)).code).toBe("date_out_of_range");
    const res = await editar(m.ana.sesion, g.id, {
      version: 1,
      subcategoryId: randomUUID(),
      occurredOn: "2026-11-21",
    });
    expect(res.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
      code: "invalid_reference",
      field: "subcategoryId",
    });
  });

  it("EN-28.5 [c48]: en E-31 version_conflict gana a resource_archived, y already_voided gana a resource_archived", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto());
    await archivarCuenta(m.cuentas.nequiAna);
    const vieja = await anular(m.ana.sesion, g.id, 7);
    expect((await cuerpo<ProblemaJ>(vieja)).code).toBe("version_conflict");
    // Ya anulado (por SQL, para poder tener la cuenta archivada) con la version vigente: already_voided.
    await p.movement.update({
      where: { id: g.id },
      data: { voidedAt: new Date(), voidedById: m.ana.id, version: { increment: 1 } },
      select: { id: true },
    });
    const dos = await anular(m.ana.sesion, g.id, 2);
    expect((await cuerpo<ProblemaJ>(dos)).code).toBe("already_voided");
  });

  it("RN-06 / M-19 [c39]: con la hora UTC ya en el día siguiente pero Bogotá aún en noviembre, «hoy» y el periodo son de Bogotá (E-30 y E-31)", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(1000));
    const g = await nuevo(gasto({ occurredOn: "2026-11-10" }));
    // 2026-12-01 03:00 UTC = 2026-11-30 22:00 en Bogotá. Es ≤ hoy real (2026-12-04): los CHECK no interfieren.
    fijarReloj(() => new Date("2026-12-01T03:00:00.000Z"));
    const futura = await editar(m.ana.sesion, g.id, { version: 1, occurredOn: "2026-12-01" });
    expect(futura.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(futura)).toMatchObject({
      code: "date_out_of_range",
      field: "occurredOn",
    });
    const hoy = await editar(m.ana.sesion, g.id, {
      version: 1,
      occurredOn: "2026-11-30",
      amount: "150.00",
    });
    expect(hoy.status).toBe(200);
    const j = await cuerpo<SalidaJ>(hoy);
    expect(j.categoryAfter?.period).toBe("2026-11");
    const anulada = await cuerpo<SalidaJ>(await anular(m.ana.sesion, g.id, 2));
    expect(anulada.categoryAfter).toMatchObject({
      period: "2026-11",
      available: texto(await dSql(m.categorias.mercado, NOVIEMBRE)),
    });
  });
});
