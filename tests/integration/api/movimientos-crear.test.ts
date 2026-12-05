/**
 * F5-04a · E-28 (contexto de registro) y E-29 (crear ingreso, gasto, reembolso y transferencia) por su
 * route.ts de verdad (manejar + withPolicy + servicio + repositorio + locks) contra Postgres real como
 * `moneo_app`. Casos aprobados por el autor el 2026-12-04 (`Claude outputs/F5-04a/casos.md`, 1–31 y la
 * parte de E-28/E-29 de 59 y 60). El título de cada prueba empieza por su origen (RN-08, A-4, M-20…) y
 * lleva el número de caso: `[c24]`. Los casos U (dominio puro) viven en `src/domain/movimientos`.
 *
 * Reloj de la app fijado en 2026-11-20 (Bogotá): periodo actual = noviembre de 2026. Es ≤ hoy real, así
 * que los CHECK de no futuro (que usan el `now()` de la base) no interfieren. Los movimientos se crean
 * por E-29; `movimiento()` / `p.movement.*` por SQL solo para estados que la API no produce todavía
 * (anular y editar llegan en F5-04b) o para fijar `created_at` (c31); cada uso lo comenta.
 * Saldos, E, PA y D se comprueban con SQL escrito AQUÍ (`11-…` §4), nunca con `disponibleCategoria` ni
 * con la respuesta de la API. La sesión es un doble (`fijarVerificador`); la membresía, el bloqueo y los
 * índices son reales. `MONEO_INVARIANTE_TX=1` está encendida en toda la integración: ninguna prueba de
 * este archivo debe dispararla.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import type { Actor } from "@/server/shared/auth/politica";
import { withSpaceLock, withSpaceRead, type Tx } from "@/server/shared/db/locks";
import { esViolacionUnica } from "@/server/shared/db/violaciones";
import { clasificar, ErrorApi } from "@/server/shared/http/errores";
import { CUERPO_404 } from "@/server/shared/http/problem";
import { fijarReloj } from "@/server/shared/reloj";
import { crearMovimiento } from "@/server/movements/movements.service";
import type { DefinicionRuta } from "@/contracts/shared/routes";
import { RUTAS } from "@/contracts/shared/routes";
import { carrera } from "./_carrera";
import {
  asignacion,
  buildWorld,
  clientePrueba,
  fijarSaldo,
  nuevaPersona,
  URL_APP,
  type Mundo,
  type Persona,
} from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");
/** Nombre de la cabecera de idempotencia (A-4); el valor siempre sale de `randomUUID()` o de una constante neutra. */
const CABECERA = "Idempotency-Key";
const VALOR_NO_UUID = "esto-no-es-un-uuid";
const INDICE_CLAVE = "movement_space_id_created_by_id_client_request_id_key";
/** El reloj de la app: 2026-11-20 12:00 en Bogotá. */
const AHORA_APP = new Date("2026-11-20T17:00:00.000Z");
const HOY = "2026-11-20";
const NOVIEMBRE = "2026-11-01";

type Args = { params?: Promise<Record<string, string>> };
type Ruta = (peticion: Request, args?: Args) => Promise<Response>;
type Rutas = {
  movimientos: { POST: Ruta; maxDuration: number };
  contexto: { GET: Ruta; maxDuration: number };
  ajustar: { POST: Ruta };
  archivar: { POST: Ruta };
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
    contexto: await import(`${base}/movement-entry-context/route`),
    ajustar: await import(`${base}/accounts/[accountId]/balance-adjustments/route`),
    archivar: await import(`${base}/accounts/[accountId]/archive/route`),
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
type TitularJ = { kind: string; profileId?: string; displayName?: string };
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
  holder: TitularJ;
  createdBy: { profileId: string; displayName: string };
  voided: boolean;
  editable: boolean;
  readOnlyReason?: string;
  version: number;
};
type CreadoJ = {
  movement: MovJ;
  categoryAfter?: { categoryId: string; period: string; available: string; status: string };
};
type ProblemaJ = {
  code: string;
  status: number;
  field?: string;
  movementId?: string;
  errors?: { field: string; rule: string }[];
};
type ContextoJ = {
  today: string;
  accounts: { id: string; name: string; type: string; holder: TitularJ; isMine: boolean }[];
  categories: {
    id: string;
    name: string;
    group: string;
    subcategories: { id: string; name: string }[];
  }[];
  recents: { categoryId: string; subcategoryId: string | null }[];
};
const cuerpo = async <T>(res: Response) => (await res.json()) as T;
/** El cuerpo de un problema sin el `requestId` (que cambia en cada respuesta). */
const sinRequestId = async (res: Response) =>
  (await res.text()).replace(/,?"requestId":"[^"]+"/, "");

const rutaE29 = (spaceId: string) => `/api/v1/spaces/${spaceId}/movements`;
const rutaE28 = (spaceId: string) => `/api/v1/spaces/${spaceId}/movement-entry-context`;

function llamar(
  s: Quien,
  handler: Ruta,
  metodo: "GET" | "POST",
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

/** E-29. `clave = null` omite la cabecera. */
const crear = (s: Quien, X: string, datos: unknown, clave: string | null = randomUUID()) =>
  llamar(
    s,
    R.movimientos.POST,
    "POST",
    rutaE29(X),
    { spaceId: X },
    datos,
    clave === null ? {} : { [CABECERA]: clave },
  );
const contexto = (s: Quien, X: string) =>
  llamar(s, R.contexto.GET, "GET", rutaE28(X), { spaceId: X });

const centavos = (pesos: number) => BigInt(Math.round(pesos * 100));

/** Cuerpos de E-29 con valores por defecto del mundo `m`. */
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
  amount: "1000.00",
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

let m: Mundo;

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
async function saldoTotalSql(spaceId: string): Promise<bigint> {
  const cuentas = await p.account.findMany({
    where: { spaceId, deletedAt: null },
    select: { id: true },
  });
  let total = 0n;
  for (const c of cuentas) total += await saldoSql(c.id);
  return total;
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
/** G(c, mes) = gastos − reembolsos de c con fecha dentro de ese mes. */
async function gSql(spaceId: string, categoria: string, periodo: string): Promise<bigint> {
  const f = await p.$queryRaw<{ v: bigint }[]>`
    SELECT COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_cents ELSE -amount_cents END), 0)::bigint AS v
      FROM movement
     WHERE space_id = ${spaceId}::uuid AND category_id = ${categoria}::uuid
       AND kind IN ('expense', 'refund') AND voided_at IS NULL
       AND occurred_on >= ${periodo}::date AND occurred_on < (${periodo}::date + INTERVAL '1 month')::date`;
  return f[0]!.v;
}
/** Gastos del mes en cuentas cuyo titular es esa persona (la serie de Estadísticas, sin E-46). */
async function gastosDeTitularSql(
  spaceId: string,
  titular: string,
  periodo: string,
): Promise<bigint> {
  const f = await p.$queryRaw<{ v: bigint }[]>`
    SELECT COALESCE(SUM(x.amount_cents), 0)::bigint AS v
      FROM movement x JOIN account a ON a.id = x.account_id
     WHERE x.space_id = ${spaceId}::uuid AND x.kind = 'expense' AND x.voided_at IS NULL
       AND a.holder_profile_id = ${titular}::uuid
       AND x.occurred_on >= ${periodo}::date AND x.occurred_on < (${periodo}::date + INTERVAL '1 month')::date`;
  return f[0]!.v;
}
/** Todas las D de las categorías de X al periodo, para «ningún D cambió». */
async function todasLasD(periodo: string): Promise<Record<string, bigint>> {
  const salida: Record<string, bigint> = {};
  for (const [nombre, id] of Object.entries(m.categorias)) {
    if (nombre !== "hogar") salida[nombre] = await dSql(m.X, id, periodo);
  }
  return salida;
}

/** Conteo por tabla de todo lo que una escritura podría tocar en el espacio (c20: «cero escrituras»). */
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

/** Una cuenta con apertura y titular a la medida, insertada como `moneo_app` (la API no deja fijar la apertura de otro día). */
async function cuentaAbiertaEl(
  spaceId: string,
  nombre: string,
  abiertaEl: string,
  titular: Persona | null,
): Promise<string> {
  const { id } = await p.account.create({
    data: {
      spaceId,
      name: nombre,
      type: "wallet",
      holderKind: titular ? "member" : "shared",
      holderProfileId: titular?.id ?? null,
      openedOn: new Date(`${abiertaEl}T00:00:00.000Z`),
      openingBalanceCents: 0n,
      createdById: (titular ?? m.ana).id,
      updatedById: (titular ?? m.ana).id,
    },
    select: { id: true },
  });
  return id;
}
/** Archiva por SQL una cuenta de saldo 0: aquí solo importa el estado (c28 sí lo hace por la API). */
const archivarPorSql = (cuenta: string) =>
  p.account.update({
    where: { id: cuenta },
    data: { archivedAt: new Date() },
    select: { id: true },
  });

const movimientosDe = (clave: string) => p.movement.findMany({ where: { clientRequestId: clave } });
const auditoriaDe = (entidad: string) =>
  p.auditEvent.findMany({ where: { entity: "movement", entityId: entidad } });

// ───────────────────────────── 1. cuerpo de E-29 ─────────────────────────────

describe("F5-04a cuerpo de E-29 (CT-06, RN-07, RN-08, A-1, A-15)", () => {
  it.each([
    ["0", "0"],
    ["0.00", "0.00"],
    ["negativo", "-200"],
    ["un solo decimal", "200.5"],
    ["coma decimal", "200,00"],
    ["número JSON", 200],
  ])(
    "CT-06 [c1]: amount %s → 400 invalid_request con field amount; nada escrito",
    async (_n, valor) => {
      m = await buildWorld(p);
      const antes = await huella(m.X);
      const res = await crear(m.ana.sesion, m.X, ingreso({ amount: valor }));
      expect(res.status).toBe(400);
      const j = await cuerpo<ProblemaJ>(res);
      expect(j.code).toBe("invalid_request");
      expect(j.errors?.map((e) => e.field)).toContain("amount");
      expect(await huella(m.X)).toBe(antes);
    },
  );

  it("A-1 [c2]: 999999999.99 → 201; 1000000000.00 → 400 en amount y no escribe", async () => {
    m = await buildWorld(p);
    const ok = await crear(m.ana.sesion, m.X, ingreso({ amount: "999999999.99" }));
    expect(ok.status).toBe(201);
    expect((await cuerpo<CreadoJ>(ok)).movement.amount).toBe("999999999.99");
    const antes = await huella(m.X);
    const res = await crear(m.ana.sesion, m.X, ingreso({ amount: "1000000000.00" }));
    expect(res.status).toBe(400);
    // La regla que sale hoy es `money_format` (10 dígitos enteros fallan la regex antes del tope); el caso decía
    // `money_too_large`, que con el esquema actual de `PositiveMoney` no es alcanzable (ver reporte).
    expect((await cuerpo<ProblemaJ>(res)).errors).toEqual([
      { field: "amount", rule: "money_format" },
    ]);
    expect(await huella(m.X)).toBe(antes);
  });

  it.each([
    ["ingreso con categoryId", () => ingreso({ categoryId: m.categorias.mercado })],
    ["gasto sin categoryId", () => gasto({ categoryId: undefined })],
    ["reembolso sin categoryId", () => gasto({ kind: "refund", categoryId: undefined })],
    ["transferencia con categoryId", () => transferencia({ categoryId: m.categorias.mercado })],
    [
      "transferencia con accountId en vez de fromAccountId",
      () => transferencia({ fromAccountId: undefined, accountId: m.cuentas.nequiAna }),
    ],
    ["kind balance_adjustment", () => ingreso({ kind: "balance_adjustment", direction: "inflow" })],
    ["kind closing_adjustment", () => ingreso({ kind: "closing_adjustment" })],
    ["kind desconocido", () => ingreso({ kind: "regalo" })],
    ["campo extra spaceId", () => ingreso({ spaceId: m.X })],
    ["campo extra version", () => ingreso({ version: 1 })],
    ["campo extra holder", () => ingreso({ holder: { kind: "shared" } })],
    ["campo extra createdById", () => ingreso({ createdById: m.ana.id })],
    ["campo extra voided", () => ingreso({ voided: true })],
  ])("RN-07 / RN-08 / A-15 [c3]: %s → 400 y no escribe", async (_n, armar) => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const res = await crear(m.ana.sesion, m.X, armar());
    expect(res.status).toBe(400);
    expect((await cuerpo<ProblemaJ>(res)).code).toBe("invalid_request");
    expect(await huella(m.X)).toBe(antes);
  });

  it.each([
    ["se recorta", "  hola  ", 201, "hola"],
    ["vacía → null", "", 201, null],
    ["solo espacios → null", "   ", 201, null],
    ["140 caracteres", "a".repeat(140), 201, "a".repeat(140)],
    ["140 tras recortar (con espacios alrededor)", `  ${"b".repeat(140)}  `, 201, "b".repeat(140)],
    ["141 caracteres", "c".repeat(141), 400, undefined],
    ["con carácter de control (NUL)", "a\u0000b", 400, undefined],
    ["con un salto de línea en medio", "a\nb", 400, undefined],
  ])("nota [c4]: %s", async (_n, nota, estado, guardada) => {
    m = await buildWorld(p);
    const res = await crear(m.ana.sesion, m.X, ingreso({ note: nota }));
    expect(res.status).toBe(estado);
    if (estado === 201) {
      const j = await cuerpo<CreadoJ>(res);
      expect(j.movement.note).toBe(guardada);
      expect((await p.movement.findUniqueOrThrow({ where: { id: j.movement.id } })).note).toBe(
        guardada,
      );
    } else {
      expect(await p.movement.count({ where: { spaceId: m.X } })).toBe(0);
    }
  });

  it("nota ausente [c4]: se guarda null", async () => {
    m = await buildWorld(p);
    const j = await cuerpo<CreadoJ>(await crear(m.ana.sesion, m.X, ingreso()));
    expect(j.movement.note).toBeNull();
  });

  it("RN-10 misma cuenta [c5]: fromAccountId = toAccountId → 400 invalid_request con errors [{toAccountId, same_account}]; nada escrito", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const res = await crear(m.ana.sesion, m.X, transferencia({ toAccountId: m.cuentas.nequiAna }));
    expect(res.status).toBe(400);
    const j = await cuerpo<ProblemaJ>(res);
    expect(j.code).toBe("invalid_request");
    expect(j.errors).toEqual([{ field: "toAccountId", rule: "same_account" }]);
    expect(await huella(m.X)).toBe(antes);
  });

  it("A-4 cabecera [c6]: sin Idempotency-Key → 400 idempotency_key_missing; con un valor que no es UUID → 400 invalid_request en Idempotency-Key; nada escrito", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const sin = await crear(m.ana.sesion, m.X, ingreso(), null);
    expect(sin.status).toBe(400);
    expect((await cuerpo<ProblemaJ>(sin)).code).toBe("idempotency_key_missing");
    const mala = await crear(m.ana.sesion, m.X, ingreso(), VALOR_NO_UUID);
    expect(mala.status).toBe(400);
    const j = await cuerpo<ProblemaJ>(mala);
    expect(j.code).toBe("invalid_request");
    expect(j.errors?.map((e) => e.field)).toEqual([CABECERA]);
    expect(await huella(m.X)).toBe(antes);
  });

  it("T-2 [c6]: sin la cabecera, An recibe 401, SE 404 y Ot 404 (la política va antes que la cabecera); Pr y Co sí llegan al 400", async () => {
    m = await buildWorld(p);
    const sin = (s: Quien) => crear(s, m.X, ingreso(), null);
    expect((await sin(null)).status).toBe(401);
    for (const intruso of [m.dani.sesion, m.carla.sesion]) {
      const res = await sin(intruso);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe(CUERPO_404);
    }
    for (const miembro of [m.ana.sesion, m.beto.sesion]) {
      const res = await sin(miembro);
      expect(res.status).toBe(400);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("idempotency_key_missing");
    }
  });
});

// ───────────────────────────── 2. gasto, ingreso y reembolso ─────────────────────────────

describe("F5-04a crear gasto, ingreso y reembolso (UC-11, UC-12, RN-08, RN-09, RN-18, RN-14)", () => {
  it("UC-11 [c7]: Mercado con A(nov) 600 y G 0; Ana gasta 200 desde Nequi Ana → 201 con holder y createdBy Ana, editable, versión 1; la cuenta baja 200; categoryAfter 400; los gastos de Ana en noviembre suben 200; una auditoría", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(600));
    const saldoAntes = await saldoSql(m.cuentas.nequiAna);
    const gastosAntes = await gastosDeTitularSql(m.X, m.ana.id, NOVIEMBRE);
    const res = await crear(m.ana.sesion, m.X, gasto({ note: "mercado" }));
    expect(res.status).toBe(201);
    expect(res.headers.get("Idempotent-Replayed")).toBeNull();
    const j = await cuerpo<CreadoJ>(res);
    expect(j.movement).toMatchObject({
      kind: "expense",
      amount: "200.00",
      account: { id: m.cuentas.nequiAna, name: "Nequi Ana" },
      category: { id: m.categorias.mercado, name: "Mercado", group: "needs" },
      occurredOn: HOY,
      note: "mercado",
      holder: { kind: "member", profileId: m.ana.id, displayName: "Ana" },
      createdBy: { profileId: m.ana.id, displayName: "Ana" },
      voided: false,
      editable: true,
      version: 1,
    });
    expect(j.movement.direction).toBeUndefined();
    expect(j.movement.toAccount).toBeUndefined();
    expect(j.movement.readOnlyReason).toBeUndefined();
    expect(j.categoryAfter).toEqual({
      categoryId: m.categorias.mercado,
      period: "2026-11",
      available: "400.00",
      status: "normal",
    });
    expect(await saldoSql(m.cuentas.nequiAna)).toBe(saldoAntes - centavos(200));
    expect(await dSql(m.X, m.categorias.mercado, NOVIEMBRE)).toBe(centavos(400));
    expect(await gastosDeTitularSql(m.X, m.ana.id, NOVIEMBRE)).toBe(gastosAntes + centavos(200));
    const eventos = await auditoriaDe(j.movement.id);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({ action: "create", actorId: m.ana.id, spaceId: m.X });
    expect((eventos[0]!.changes as Record<string, unknown[]>).amountCents).toEqual([null, "20000"]);
  });

  it("UC-11 A8 [c8]: Beto registra un gasto en Nequi Ana → holder Ana, createdBy Beto", async () => {
    m = await buildWorld(p);
    const j = await cuerpo<CreadoJ>(await crear(m.beto.sesion, m.X, gasto()));
    expect(j.movement.holder).toEqual({ kind: "member", profileId: m.ana.id, displayName: "Ana" });
    expect(j.movement.createdBy).toEqual({ profileId: m.beto.id, displayName: "Beto" });
  });

  it("RN-08 [c9]: gasto de 200 en Proteína con D(Mercado) 600 → D(Mercado) 400; categoryAfter es el de Mercado y la subcategoría sale en el movimiento", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(600));
    const j = await cuerpo<CreadoJ>(
      await crear(m.ana.sesion, m.X, gasto({ subcategoryId: m.subcategorias.proteina })),
    );
    expect(j.movement.subcategory).toEqual({ id: m.subcategorias.proteina, name: "Proteína" });
    expect(j.categoryAfter).toMatchObject({
      categoryId: m.categorias.mercado,
      available: "400.00",
    });
    expect(await dSql(m.X, m.categorias.mercado, NOVIEMBRE)).toBe(centavos(400));
  });

  it("RN-08 / A-10 [c10]: gasto en Gatos con la subcategoría Proteína (de Mercado) → 422 invalid_reference en subcategoryId; nada escrito", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const res = await crear(
      m.ana.sesion,
      m.X,
      gasto({ categoryId: m.categorias.gatos, subcategoryId: m.subcategorias.proteina }),
    );
    expect(res.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
      code: "invalid_reference",
      field: "subcategoryId",
    });
    expect(await huella(m.X)).toBe(antes);
  });

  it("UC-12 / RN-07 [c11]: PA 0; ingreso de 1.000 en Conjunta → 201 sin categoryAfter; PA 1.000 y el saldo total sube 1.000", async () => {
    m = await buildWorld(p);
    expect(await paSql(m.X)).toBe(0n);
    const totalAntes = await saldoTotalSql(m.X);
    const res = await crear(m.ana.sesion, m.X, ingreso());
    expect(res.status).toBe(201);
    const j = await cuerpo<CreadoJ>(res);
    expect(j).not.toHaveProperty("categoryAfter");
    expect(j.movement).toMatchObject({
      kind: "income",
      holder: { kind: "shared" },
      account: { name: "Conjunta" },
    });
    expect(j.movement.category).toBeUndefined();
    expect(await paSql(m.X)).toBe(centavos(1000));
    expect(await saldoTotalSql(m.X)).toBe(totalAntes + centavos(1000));
  });

  it("RN-09 [c12]: Ropa sin gastos en octubre; reembolso de 100 con fecha 2026-10-15 → G(Ropa, oct) −100, D(Ropa, nov) 100, PA igual; categoryAfter 100.00", async () => {
    m = await buildWorld(p);
    expect(await gSql(m.X, m.categorias.ropa, "2026-10-01")).toBe(0n);
    const paAntes = await paSql(m.X);
    const res = await crear(m.ana.sesion, m.X, {
      kind: "refund",
      amount: "100.00",
      accountId: m.cuentas.nequiAna,
      categoryId: m.categorias.ropa,
      occurredOn: "2026-10-15",
    });
    expect(res.status).toBe(201);
    const j = await cuerpo<CreadoJ>(res);
    expect(j.movement.kind).toBe("refund");
    expect(j.categoryAfter).toEqual({
      categoryId: m.categorias.ropa,
      period: "2026-11",
      available: "100.00",
      status: "normal",
    });
    expect(await gSql(m.X, m.categorias.ropa, "2026-10-01")).toBe(centavos(-100));
    expect(await dSql(m.X, m.categorias.ropa, NOVIEMBRE)).toBe(centavos(100));
    expect(await paSql(m.X)).toBe(paAntes);
  });

  it("RN-18 / UC-11 A5 [c13]: Gatos con D 50; gasto de 80 → 201 (no bloquea) y categoryAfter −30.00", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.gatos, NOVIEMBRE, centavos(50));
    const res = await crear(
      m.ana.sesion,
      m.X,
      gasto({ categoryId: m.categorias.gatos, amount: "80.00" }),
    );
    expect(res.status).toBe(201);
    expect((await cuerpo<CreadoJ>(res)).categoryAfter?.available).toBe("-30.00");
    expect(await dSql(m.X, m.categorias.gatos, NOVIEMBRE)).toBe(centavos(-30));
  });

  it("RN-14 [c14]: Tarjeta Beto en −300.000; la cuota de 110.000 en «Celular» la deja en −410.000; la transferencia de 410.000 desde Bancolombia Beto la deja en 0 y no cambia PA ni ningún D", async () => {
    m = await buildWorld(p);
    const tarjeta = m.cuentas.tarjetaBeto;
    await fijarSaldo(p, m.X, m.beto, tarjeta, centavos(-300_000));
    const { id: celular } = await p.category.create({
      data: {
        spaceId: m.X,
        name: "Celular",
        nameKey: "celular",
        group: "needs",
        createdById: m.beto.id,
        updatedById: m.beto.id,
      },
      select: { id: true },
    });
    const cuota = await crear(m.beto.sesion, m.X, {
      kind: "expense",
      amount: "110000.00",
      accountId: tarjeta,
      categoryId: celular,
      occurredOn: HOY,
    });
    expect(cuota.status).toBe(201);
    expect(await saldoSql(tarjeta)).toBe(centavos(-410_000));
    const paAntes = await paSql(m.X);
    const dAntes = await todasLasD(NOVIEMBRE);
    const dCelularAntes = await dSql(m.X, celular, NOVIEMBRE);
    const tr = await crear(m.beto.sesion, m.X, {
      kind: "transfer" as const,
      amount: "410000.00",
      fromAccountId: m.cuentas.bancoBeto,
      toAccountId: tarjeta,
      occurredOn: HOY,
    });
    expect(tr.status).toBe(201);
    expect(await saldoSql(tarjeta)).toBe(0n);
    expect(await paSql(m.X)).toBe(paAntes);
    expect(await todasLasD(NOVIEMBRE)).toEqual(dAntes);
    expect(await dSql(m.X, celular, NOVIEMBRE)).toBe(dCelularAntes);
  });
});

// ───────────────────────────── 3. transferencias ─────────────────────────────

describe("F5-04a transferencias (UC-13, RN-10, M-20, D1 de F5-02)", () => {
  it("UC-13 [c15]: 300 de Nequi Ana a Bancolombia Beto → 201 con UNA fila; saldo total, PA y todos los D iguales; Ana −300, Beto +300; sin categoryAfter; holder = el de la cuenta de origen", async () => {
    m = await buildWorld(p);
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(500));
    await fijarSaldo(p, m.X, m.beto, m.cuentas.bancoBeto, centavos(300));
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(100));
    const totalAntes = await saldoTotalSql(m.X);
    const paAntes = await paSql(m.X);
    const dAntes = await todasLasD(NOVIEMBRE);
    const filasAntes = await p.movement.count({ where: { spaceId: m.X } });
    const res = await crear(m.ana.sesion, m.X, transferencia());
    expect(res.status).toBe(201);
    const j = await cuerpo<CreadoJ>(res);
    expect(j).not.toHaveProperty("categoryAfter");
    expect(j.movement).toMatchObject({
      kind: "transfer" as const,
      amount: "300.00",
      account: { id: m.cuentas.nequiAna, name: "Nequi Ana" },
      toAccount: { id: m.cuentas.bancoBeto, name: "Bancolombia Beto" },
      holder: { kind: "member", profileId: m.ana.id, displayName: "Ana" },
    });
    expect(j.movement.direction).toBeUndefined();
    expect(j.movement.category).toBeUndefined();
    expect(await p.movement.count({ where: { spaceId: m.X } })).toBe(filasAntes + 1);
    const fila = await p.movement.findUniqueOrThrow({ where: { id: j.movement.id } });
    expect(fila).toMatchObject({ direction: null, counterAccountId: m.cuentas.bancoBeto });
    expect(await saldoTotalSql(m.X)).toBe(totalAntes);
    expect(await paSql(m.X)).toBe(paAntes);
    expect(await todasLasD(NOVIEMBRE)).toEqual(dAntes);
    expect(await saldoSql(m.cuentas.nequiAna)).toBe(centavos(200));
    expect(await saldoSql(m.cuentas.bancoBeto)).toBe(centavos(600));
  });

  it("RN-10 sobrepago [c16]: Tarjeta Beto en −250; una transferencia de 300 hacia ella → +50", async () => {
    m = await buildWorld(p);
    await fijarSaldo(p, m.X, m.beto, m.cuentas.tarjetaBeto, centavos(-250));
    const res = await crear(
      m.beto.sesion,
      m.X,
      transferencia({ fromAccountId: m.cuentas.bancoBeto, toAccountId: m.cuentas.tarjetaBeto }),
    );
    expect(res.status).toBe(201);
    expect(await saldoSql(m.cuentas.tarjetaBeto)).toBe(centavos(50));
  });

  it("M-20 fechas [c17]: destino abierto el 2026-11-10; transferir con fecha 2026-11-05 → 422 date_out_of_range en occurredOn; igual si la abierta después es la de origen; con 2026-11-10 → 201", async () => {
    m = await buildWorld(p);
    const nueva = await cuentaAbiertaEl(m.X, "Abierta tarde", "2026-11-10", m.ana);
    const antes = await huella(m.X);
    const haciaNueva = await crear(
      m.ana.sesion,
      m.X,
      transferencia({ toAccountId: nueva, occurredOn: "2026-11-05" }),
    );
    expect(haciaNueva.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(haciaNueva)).toMatchObject({
      code: "date_out_of_range",
      field: "occurredOn",
    });
    const desdeNueva = await crear(
      m.ana.sesion,
      m.X,
      transferencia({
        fromAccountId: nueva,
        toAccountId: m.cuentas.nequiAna,
        occurredOn: "2026-11-05",
      }),
    );
    expect(desdeNueva.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(desdeNueva)).toMatchObject({
      code: "date_out_of_range",
      field: "occurredOn",
    });
    expect(await huella(m.X)).toBe(antes);
    const ok = await crear(
      m.ana.sesion,
      m.X,
      transferencia({ toAccountId: nueva, occurredOn: "2026-11-10" }),
    );
    expect(ok.status).toBe(201);
  });

  it("A-10 en las dos patas [c18]: toAccountId archivada, de Y o inventada → 422 invalid_reference en toAccountId con el mismo cuerpo; igual con fromAccountId; cero escrituras", async () => {
    m = await buildWorld(p);
    const archivada = await cuentaAbiertaEl(m.X, "Archivada", "2026-01-01", m.ana);
    await archivarPorSql(archivada);
    const antes = await huella(m.X);
    for (const campo of ["toAccountId", "fromAccountId"] as const) {
      const cuerpos: string[] = [];
      for (const malo of [archivada, m.cuentas.cajaCarla, randomUUID()]) {
        const res = await crear(
          m.ana.sesion,
          m.X,
          campo === "toAccountId"
            ? transferencia({ toAccountId: malo })
            : transferencia({ fromAccountId: malo, toAccountId: m.cuentas.bancoBeto }),
        );
        expect(res.status).toBe(422);
        expect(await cuerpo<ProblemaJ>(res.clone())).toMatchObject({
          code: "invalid_reference",
          field: campo,
        });
        cuerpos.push(await sinRequestId(res));
      }
      expect(new Set(cuerpos).size).toBe(1);
    }
    expect(await huella(m.X)).toBe(antes);
  });

  it("UC-13 A4 [c19]: falla forzada al escribir el audit_event → no queda ni el movimiento ni la auditoría y los dos saldos no cambian; reintentar con la MISMA clave → 201 (la clave quedó libre)", async () => {
    m = await buildWorld(p);
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(500));
    const clave = randomUUID();
    const actor: Actor = { profileId: m.ana.id, spaceId: m.X, rol: "owner" };
    const antes = await huella(m.X);
    const saldos = [await saldoSql(m.cuentas.nequiAna), await saldoSql(m.cuentas.bancoBeto)];
    // El `Proxy` sobre `tx` (patrón de F5-01b): la escritura de la auditoría de un movimiento revienta DESPUÉS
    // de haber insertado el movimiento, así que lo que se comprueba es que la transacción deshace las dos filas.
    const conAuditoriaRota = (tx: Tx): Tx =>
      new Proxy(tx, {
        get(obj, k) {
          if (k !== "auditEvent") return Reflect.get(obj, k) as unknown;
          return new Proxy(obj.auditEvent, {
            get(a, kk) {
              if (kk !== "create") return Reflect.get(a, kk) as unknown;
              return () => Promise.reject(new Error("falla forzada de la auditoría"));
            },
          });
        },
      });
    const entrada = {
      kind: "transfer" as const,
      amount: 30000n as never,
      fromAccountId: m.cuentas.nequiAna,
      toAccountId: m.cuentas.bancoBeto,
      occurredOn: HOY,
      note: null,
    };
    const err = await crearMovimiento(actor, clave, entrada, {
      ahora: () => AHORA_APP,
      withSpaceRead,
      withSpaceLock: (a, s, fn) => withSpaceLock(a, s, (tx) => fn(conAuditoriaRota(tx)), p),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ErrorApi);
    expect(clasificar(err).codigo).toBe("internal");
    expect(await huella(m.X)).toBe(antes);
    expect(await movimientosDe(clave)).toHaveLength(0);
    expect([await saldoSql(m.cuentas.nequiAna), await saldoSql(m.cuentas.bancoBeto)]).toEqual(
      saldos,
    );
    const reintento = await crear(m.ana.sesion, m.X, transferencia(), clave);
    expect(reintento.status).toBe(201);
    expect(await movimientosDe(clave)).toHaveLength(1);
    expect(await saldoSql(m.cuentas.nequiAna)).toBe(saldos[0]! - centavos(300));
  });
});

// ───────────────────────────── 4. referencias, fechas y archivados ─────────────────────────────

describe("F5-04a referencias, fechas y archivados al crear (A-10, RN-06, RN-15, UC-18)", () => {
  it("A-10 / CT-02 [c20]: accountId, categoryId y subcategoryId inexistente, de Y o archivado → 422 invalid_reference con su field; por campo, los tres cuerpos idénticos byte a byte; cero escrituras", async () => {
    m = await buildWorld(p);
    const archivada = await cuentaAbiertaEl(m.X, "Archivada", "2026-01-01", m.ana);
    await archivarPorSql(archivada);
    // Estados que hacen falta ARCHIVADOS: la categoría Ropa y la subcategoría Aseo.
    await p.category.update({ where: { id: m.categorias.ropa }, data: { archivedAt: new Date() } });
    await p.subcategory.update({
      where: { id: m.subcategorias.aseo },
      data: { archivedAt: new Date() },
    });
    const antes = await huella(m.X);
    const casos: [string, unknown[], (v: unknown) => Record<string, unknown>][] = [
      ["accountId", [randomUUID(), m.cuentas.cajaCarla, archivada], (v) => gasto({ accountId: v })],
      [
        "categoryId",
        [randomUUID(), m.categorias.hogar, m.categorias.ropa],
        (v) => gasto({ categoryId: v }),
      ],
      [
        "subcategoryId",
        [randomUUID(), m.subcategorias.luz, m.subcategorias.aseo],
        (v) => gasto({ subcategoryId: v }),
      ],
    ];
    for (const [campo, malos, armar] of casos) {
      const cuerpos: string[] = [];
      for (const malo of malos) {
        const res = await crear(m.ana.sesion, m.X, armar(malo));
        expect(res.status, `${campo}=${String(malo)}`).toBe(422);
        expect(await cuerpo<ProblemaJ>(res.clone())).toMatchObject({
          code: "invalid_reference",
          field: campo,
        });
        cuerpos.push(await sinRequestId(res));
      }
      expect(new Set(cuerpos).size, campo).toBe(1);
    }
    expect(await huella(m.X)).toBe(antes);
  });

  it("A-10 [c20]: una cuenta BORRADA tampoco vale como referencia (mismo 422 en accountId)", async () => {
    m = await buildWorld(p);
    const borrada = await cuentaAbiertaEl(m.X, "Borrada", "2026-01-01", m.ana);
    await p.account.update({ where: { id: borrada }, data: { deletedAt: new Date() } });
    const antes = await huella(m.X);
    const res = await crear(m.ana.sesion, m.X, gasto({ accountId: borrada }));
    expect(res.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
      code: "invalid_reference",
      field: "accountId",
    });
    expect(await huella(m.X)).toBe(antes);
  });

  it("UC-18 [c21]: con la categoría Mercado activa, la subcategoría Aseo archivada → 422 en subcategoryId (antes de archivar, 201); la categoría Ropa archivada → 422 en categoryId", async () => {
    m = await buildWorld(p);
    const antesDeArchivar = await crear(
      m.ana.sesion,
      m.X,
      gasto({ subcategoryId: m.subcategorias.aseo }),
    );
    expect(antesDeArchivar.status).toBe(201);
    await p.subcategory.update({
      where: { id: m.subcategorias.aseo },
      data: { archivedAt: new Date() },
    });
    await p.category.update({ where: { id: m.categorias.ropa }, data: { archivedAt: new Date() } });
    const sub = await crear(m.ana.sesion, m.X, gasto({ subcategoryId: m.subcategorias.aseo }));
    expect(sub.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(sub)).toMatchObject({
      code: "invalid_reference",
      field: "subcategoryId",
    });
    const cat = await crear(m.ana.sesion, m.X, gasto({ categoryId: m.categorias.ropa }));
    expect(cat.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(cat)).toMatchObject({
      code: "invalid_reference",
      field: "categoryId",
    });
  });

  it("RN-06 [c22]: cuenta abierta el 2026-10-15; gasto con fecha 2026-10-10 → 422 date_out_of_range en occurredOn; con 2026-10-15 → 201", async () => {
    m = await buildWorld(p);
    const cuenta = await cuentaAbiertaEl(m.X, "Vieja", "2026-10-15", m.ana);
    const antes = await huella(m.X);
    const res = await crear(
      m.ana.sesion,
      m.X,
      gasto({ accountId: cuenta, occurredOn: "2026-10-10" }),
    );
    expect(res.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
      code: "date_out_of_range",
      field: "occurredOn",
    });
    expect(await huella(m.X)).toBe(antes);
    const ok = await crear(
      m.ana.sesion,
      m.X,
      gasto({ accountId: cuenta, occurredOn: "2026-10-15" }),
    );
    expect(ok.status).toBe(201);
  });

  it("RN-15 [c23] (I): a las 23:30 del 20-nov en Bogotá (ya 21-nov en UTC) «hoy» es el 20: el 20 → 201, el 21 → 422, E-28 dice today 2026-11-20 y categoryAfter.period es 2026-11", async () => {
    m = await buildWorld(p);
    fijarReloj(() => new Date("2026-11-21T04:30:00.000Z"));
    expect((await crear(m.ana.sesion, m.X, ingreso({ occurredOn: "2026-11-21" }))).status).toBe(
      422,
    );
    const ok = await crear(m.ana.sesion, m.X, gasto({ occurredOn: "2026-11-20" }));
    expect(ok.status).toBe(201);
    expect((await cuerpo<CreadoJ>(ok)).categoryAfter?.period).toBe("2026-11");
    expect((await cuerpo<ContextoJ>(await contexto(m.ana.sesion, m.X))).today).toBe("2026-11-20");
    // Frontera de mes: 04:59 UTC del 1-dic es 23:59 del 30-nov en Bogotá → todavía noviembre.
    fijarReloj(() => new Date("2026-12-01T04:59:00.000Z"));
    const dic = await crear(m.ana.sesion, m.X, gasto({ occurredOn: "2026-12-01" }));
    expect(dic.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(dic)).toMatchObject({
      code: "date_out_of_range",
      field: "occurredOn",
    });
    const nov = await crear(m.ana.sesion, m.X, gasto({ occurredOn: "2026-11-30" }));
    expect(nov.status).toBe(201);
    expect((await cuerpo<CreadoJ>(nov)).categoryAfter?.period).toBe("2026-11");
    // Un minuto después (05:00 UTC) ya es diciembre en Bogotá.
    fijarReloj(() => new Date("2026-12-01T05:00:00.000Z"));
    const dic2 = await crear(m.ana.sesion, m.X, gasto({ occurredOn: "2026-12-01" }));
    expect(dic2.status).toBe(201);
    expect((await cuerpo<CreadoJ>(dic2)).categoryAfter?.period).toBe("2026-12");
  });

  it("RN-15 [c23] (I): con el reloj en 2026-11-20, la fecha 2026-11-21 → 422 date_out_of_range (la base la aceptaría: lo decide el servicio); 2026-11-20 → 201", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const manana = await crear(m.ana.sesion, m.X, ingreso({ occurredOn: "2026-11-21" }));
    expect(manana.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(manana)).toMatchObject({
      code: "date_out_of_range",
      field: "occurredOn",
    });
    expect(await huella(m.X)).toBe(antes);
    // Prueba de que el 422 es del servicio: la misma fecha SÍ entra a la tabla (el CHECK de M-19 usa el
    // `now()` real de la base, que es posterior). Se inserta a mano como `moneo_app`.
    const control = await p.movement.create({
      data: {
        spaceId: m.X,
        kind: "income",
        direction: "inflow",
        amountCents: 100n,
        accountId: m.cuentas.conjunta,
        occurredOn: new Date("2026-11-21T00:00:00.000Z"),
        createdById: m.ana.id,
        updatedById: m.ana.id,
      },
      select: { id: true },
    });
    expect(control.id).toBeTruthy();
    const hoy = await crear(m.ana.sesion, m.X, ingreso({ occurredOn: HOY }));
    expect(hoy.status).toBe(201);
  });
});

// ───────────────────────────── 5. idempotencia ─────────────────────────────

describe("F5-04a idempotencia (A-4, CT-04, M-11, §4)", () => {
  it("A-4 repetido [c24]: misma clave y mismo cuerpo dos veces → 201 y luego 200 con Idempotent-Replayed: true, el mismo id, una fila y una auditoría", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(600));
    const clave = randomUUID();
    const primera = await crear(m.ana.sesion, m.X, gasto(), clave);
    expect(primera.status).toBe(201);
    expect(primera.headers.get("Idempotent-Replayed")).toBeNull();
    const segunda = await crear(m.ana.sesion, m.X, gasto(), clave);
    expect(segunda.status).toBe(200);
    expect(segunda.headers.get("Idempotent-Replayed")).toBe("true");
    const a = await cuerpo<CreadoJ>(primera);
    const b = await cuerpo<CreadoJ>(segunda);
    expect(b.movement.id).toBe(a.movement.id);
    expect(b).toEqual(a);
    expect(await movimientosDe(clave)).toHaveLength(1);
    expect(await auditoriaDe(a.movement.id)).toHaveLength(1);
    expect(await saldoSql(m.cuentas.nequiAna)).toBe(centavos(-200));
  });

  it.each([
    ["otro monto", { amount: "201.00" }],
    ["otra nota", { note: "otra nota" }],
  ])(
    "A-4 otro cuerpo [c25]: la misma clave con %s → 422 idempotency_key_reused con movementId = el movimiento guardado; nada escrito",
    async (_n, cambio) => {
      m = await buildWorld(p);
      const clave = randomUUID();
      const primera = await cuerpo<CreadoJ>(
        await crear(m.ana.sesion, m.X, gasto({ note: "original" }), clave),
      );
      const antes = await huella(m.X);
      const res = await crear(m.ana.sesion, m.X, gasto({ note: "original", ...cambio }), clave);
      expect(res.status).toBe(422);
      const j = await cuerpo<ProblemaJ>(res);
      expect(j.code).toBe("idempotency_key_reused");
      expect(j.movementId).toBe(primera.movement.id);
      expect(await huella(m.X)).toBe(antes);
    },
  );

  it("A-4 simultáneas [c26]: dos POST con la misma clave a la vez → una fila; una respuesta 201 y la otra 200 con Idempotent-Replayed: true y el mismo id", async () => {
    m = await buildWorld(p);
    const clave = randomUUID();
    const pedir = () => (quien: string) =>
      R.movimientos.POST(
        new Request(`${ORIGEN}${rutaE29(m.X)}`, {
          method: "POST",
          headers: {
            origin: ORIGEN,
            "content-type": "application/json",
            "x-quien": quien,
            [CABECERA]: clave,
          },
          body: JSON.stringify(gasto()),
        }),
        { params: Promise.resolve({ spaceId: m.X }) },
      );
    // El plazo de la espera (3 s, menor que el lock_timeout de 5 s) lo pone `carrera()`; aquí no se mide tiempo.
    // R83: las conexiones de las rutas se abren ANTES de tomar el bloqueo, para que los 2 s midan solo la espera.
    const calentar = () => Promise.all([contexto(m.ana.sesion, m.X), contexto(m.ana.sesion, m.X)]);
    const [a, b] = await carrera(
      p,
      m,
      [pedir(), pedir()],
      { p0: m.ana.sesion, p1: m.ana.sesion },
      calentar,
    );
    expect([a!.status, b!.status].sort()).toEqual([200, 201]);
    const repetida = [a!, b!].find((r) => r.status === 200)!;
    const nueva = [a!, b!].find((r) => r.status === 201)!;
    expect(repetida.headers.get("Idempotent-Replayed")).toBe("true");
    expect(nueva.headers.get("Idempotent-Replayed")).toBeNull();
    const ja = await cuerpo<CreadoJ>(repetida);
    const jb = await cuerpo<CreadoJ>(nueva);
    expect(ja.movement.id).toBe(jb.movement.id);
    expect(await movimientosDe(clave)).toHaveLength(1);
    expect(await auditoriaDe(jb.movement.id)).toHaveLength(1);
  });

  it("M-11 alcance [c27]: Beto usa la clave de Ana con el MISMO cuerpo → 201 y un movimiento nuevo; Carla en Y con la clave de Ana → 201 en Y y nunca devuelve el de X", async () => {
    m = await buildWorld(p);
    const clave = randomUUID();
    const deAna = await cuerpo<CreadoJ>(await crear(m.ana.sesion, m.X, ingreso(), clave));
    const resBeto = await crear(m.beto.sesion, m.X, ingreso(), clave);
    expect(resBeto.status).toBe(201);
    const deBeto = await cuerpo<CreadoJ>(resBeto);
    expect(deBeto.movement.id).not.toBe(deAna.movement.id);
    expect(deBeto.movement.createdBy.profileId).toBe(m.beto.id);
    const resCarla = await crear(
      m.carla.sesion,
      m.Y,
      { kind: "income", amount: "1000.00", accountId: m.cuentas.cajaCarla, occurredOn: HOY },
      clave,
    );
    expect(resCarla.status).toBe(201);
    const deCarla = await cuerpo<CreadoJ>(resCarla);
    expect([deAna.movement.id, deBeto.movement.id]).not.toContain(deCarla.movement.id);
    expect(
      (await p.movement.findUniqueOrThrow({ where: { id: deCarla.movement.id } })).spaceId,
    ).toBe(m.Y);
    expect(await p.movement.count({ where: { clientRequestId: clave } })).toBe(3);
  });

  it("M-11 alcance [c27]: la misma persona con una membresía TERMINADA en otro espacio que ya usó la clave → en su espacio actual la clave es nueva (la búsqueda filtra por espacio)", async () => {
    m = await buildWorld(p);
    const persona = await nuevaPersona(p, "Viajera");
    const clave = randomUUID();
    const crearEspacio = async (nombre: string, termina: boolean) => {
      const { id } = await p.space.create({
        data: { kind: "shared", name: nombre, createdById: persona.id },
        select: { id: true },
      });
      // Estado que v1 no produce (salir de un espacio es v1.1): membresía terminada insertada a mano.
      await p.membership.create({
        data: {
          spaceId: id,
          profileId: persona.id,
          role: "owner",
          createdAt: new Date(Date.now() - (termina ? 7_200_000 : 3_600_000)),
          endedAt: termina ? new Date(Date.now() - 3_600_000) : null,
        },
      });
      const cuenta = await p.account.create({
        data: {
          spaceId: id,
          name: "Caja",
          type: "cash",
          holderKind: "member",
          holderProfileId: persona.id,
          openedOn: new Date("2026-01-01T00:00:00.000Z"),
          openingBalanceCents: 0n,
          createdById: persona.id,
          updatedById: persona.id,
        },
        select: { id: true },
      });
      return { id, cuenta: cuenta.id };
    };
    const vieja = await crearEspacio("Vieja", true);
    const actual = await crearEspacio("Actual", false);
    const previo = await p.movement.create({
      data: {
        spaceId: vieja.id,
        kind: "income",
        direction: "inflow",
        amountCents: 5000n,
        accountId: vieja.cuenta,
        occurredOn: new Date("2026-11-01T00:00:00.000Z"),
        clientRequestId: clave,
        createdById: persona.id,
        updatedById: persona.id,
      },
      select: { id: true },
    });
    const res = await crear(
      persona.sesion,
      actual.id,
      { kind: "income", amount: "1000.00", accountId: actual.cuenta, occurredOn: HOY },
      clave,
    );
    expect(res.status).toBe(201);
    const j = await cuerpo<CreadoJ>(res);
    expect(j.movement.id).not.toBe(previo.id);
    expect(j.movement.account.id).toBe(actual.cuenta);
  });

  it("A-4 orden [c28]: repetir tras archivar la cuenta (ajuste a 0 y archivar por la API) → 200 con el movimiento, solo lectura por cuenta archivada y categoryAfter leído AHORA", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(600));
    const clave = randomUUID();
    const primera = await cuerpo<CreadoJ>(await crear(m.ana.sesion, m.X, gasto(), clave));
    expect(primera.categoryAfter?.available).toBe("400.00");
    como(m.ana.sesion);
    const cuenta = m.cuentas.nequiAna;
    const aj = await R.ajustar.POST(
      new Request(`${ORIGEN}/api/v1/spaces/${m.X}/accounts/${cuenta}/balance-adjustments`, {
        method: "POST",
        headers: { origin: ORIGEN, "content-type": "application/json" },
        body: JSON.stringify({ targetBalance: "0.00", expectedBalance: "-200.00" }),
      }),
      { params: Promise.resolve({ spaceId: m.X, accountId: cuenta }) },
    );
    expect(aj.status).toBe(201);
    const arch = await R.archivar.POST(
      new Request(`${ORIGEN}/api/v1/spaces/${m.X}/accounts/${cuenta}/archive`, {
        method: "POST",
        headers: { origin: ORIGEN, "content-type": "application/json" },
        body: JSON.stringify({ version: 1 }),
      }),
      { params: Promise.resolve({ spaceId: m.X, accountId: cuenta }) },
    );
    expect(arch.status).toBe(200);
    // Otra asignación (octubre) DESPUÉS del primer envío: el disponible de noviembre sube 100.
    await asignacion(p, m.X, m.ana, m.categorias.mercado, "2026-10-01", centavos(100));
    const repetida = await crear(m.ana.sesion, m.X, gasto(), clave);
    expect(repetida.status).toBe(200);
    expect(repetida.headers.get("Idempotent-Replayed")).toBe("true");
    const j = await cuerpo<CreadoJ>(repetida);
    expect(j.movement.id).toBe(primera.movement.id);
    expect(j.movement).toMatchObject({ editable: false, readOnlyReason: "account_archived" });
    expect(j.categoryAfter?.available).toBe("500.00");
    expect(await movimientosDe(clave)).toHaveLength(1);
  });

  it("A-4 orden [c28]: repetir tras archivar la CATEGORÍA → 200 con el movimiento y solo lectura por categoría archivada", async () => {
    m = await buildWorld(p);
    const clave = randomUUID();
    const primera = await cuerpo<CreadoJ>(await crear(m.ana.sesion, m.X, gasto(), clave));
    await p.category.update({
      where: { id: m.categorias.mercado },
      data: { archivedAt: new Date() },
    });
    const repetida = await crear(m.ana.sesion, m.X, gasto(), clave);
    expect(repetida.status).toBe(200);
    const j = await cuerpo<CreadoJ>(repetida);
    expect(j.movement).toMatchObject({
      id: primera.movement.id,
      editable: false,
      readOnlyReason: "category_archived",
    });
  });

  it("A-4 orden [c28]: repetir tras anularlo → 200 con voided: true, solo lectura por anulado y categoryAfter sin ese gasto", async () => {
    m = await buildWorld(p);
    await asignacion(p, m.X, m.ana, m.categorias.mercado, NOVIEMBRE, centavos(600));
    const clave = randomUUID();
    const primera = await cuerpo<CreadoJ>(await crear(m.ana.sesion, m.X, gasto(), clave));
    // Anular llega en F5-04b (E-31): el estado se arma por SQL.
    await p.movement.update({
      where: { id: primera.movement.id },
      data: { voidedAt: new Date(), voidedById: m.ana.id },
    });
    const repetida = await crear(m.ana.sesion, m.X, gasto(), clave);
    expect(repetida.status).toBe(200);
    expect(repetida.headers.get("Idempotent-Replayed")).toBe("true");
    const j = await cuerpo<CreadoJ>(repetida);
    expect(j.movement).toMatchObject({
      id: primera.movement.id,
      voided: true,
      editable: false,
      readOnlyReason: "voided",
    });
    expect(j.categoryAfter?.available).toBe("600.00");
  });

  it("A-4 orden [c28]: repetir tras editarlo → 422 idempotency_key_reused (caso límite aceptado) con movementId", async () => {
    m = await buildWorld(p);
    const clave = randomUUID();
    const primera = await cuerpo<CreadoJ>(await crear(m.ana.sesion, m.X, gasto(), clave));
    // Editar llega en F5-04b (E-30): el estado se arma por SQL (`moneo_app` puede actualizar estas columnas).
    await p.movement.update({
      where: { id: primera.movement.id },
      data: { amountCents: 15000n, version: { increment: 1 }, updatedById: m.beto.id },
    });
    const res = await crear(m.ana.sesion, m.X, gasto(), clave);
    expect(res.status).toBe(422);
    const j = await cuerpo<ProblemaJ>(res);
    expect(j.code).toBe("idempotency_key_reused");
    expect(j.movementId).toBe(primera.movement.id);
  });

  it("D3 [c29]: choque forzado con movement_space_id_created_by_id_client_request_id_key (la búsqueda se salta con un Proxy sobre tx) → un error que NO es de la API y se clasifica 500; no se traduce; la fila original queda intacta", async () => {
    m = await buildWorld(p);
    const clave = randomUUID();
    const primera = await cuerpo<CreadoJ>(await crear(m.ana.sesion, m.X, gasto(), clave));
    const antes = await huella(m.X);
    const actor: Actor = { profileId: m.ana.id, spaceId: m.X, rol: "owner" };
    // El `Proxy` sobre `tx`: la búsqueda de la clave (`movement.findFirst`) devuelve «no hay» aunque la fila
    // exista, así que el INSERT llega al índice. Acopla la prueba al uso de `findFirst` en esa búsqueda.
    const sinBusqueda = (tx: Tx): Tx =>
      new Proxy(tx, {
        get(obj, k) {
          if (k !== "movement") return Reflect.get(obj, k) as unknown;
          return new Proxy(obj.movement, {
            get(mv, kk) {
              if (kk === "findFirst" || kk === "findUnique") return () => Promise.resolve(null);
              return Reflect.get(mv, kk) as unknown;
            },
          });
        },
      });
    const err = await crearMovimiento(
      actor,
      clave,
      {
        kind: "expense" as const,
        amount: 20000n as never,
        accountId: m.cuentas.nequiAna,
        categoryId: m.categorias.mercado,
        occurredOn: HOY,
        note: null,
      },
      {
        ahora: () => AHORA_APP,
        withSpaceRead,
        withSpaceLock: (a, s, fn) => withSpaceLock(a, s, (tx) => fn(sinBusqueda(tx)), p),
      },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ErrorApi);
    expect(esViolacionUnica(err, INDICE_CLAVE)).toBe(true);
    expect(clasificar(err).codigo).toBe("internal");
    expect(await huella(m.X)).toBe(antes);
    expect((await movimientosDe(clave)).map((f) => f.id)).toEqual([primera.movement.id]);
  });

  it("Transferencia idempotente [c30]: la misma transferencia con la misma clave dos veces → una fila y Nequi Ana baja 300 una sola vez", async () => {
    m = await buildWorld(p);
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(500));
    const clave = randomUUID();
    const a = await crear(m.ana.sesion, m.X, transferencia(), clave);
    const b = await crear(m.ana.sesion, m.X, transferencia(), clave);
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.headers.get("Idempotent-Replayed")).toBe("true");
    expect((await cuerpo<CreadoJ>(a)).movement.id).toBe((await cuerpo<CreadoJ>(b)).movement.id);
    expect(await movimientosDe(clave)).toHaveLength(1);
    expect(await saldoSql(m.cuentas.nequiAna)).toBe(centavos(200));
  });
});

// ───────────────────────────── 6. contexto de registro (E-28) ─────────────────────────────

describe("F5-04a contexto de registro · E-28", () => {
  /** Un movimiento de Ana o Beto por SQL con `created_at` explícito: el orden de `recents` no depende del reloj de la base. */
  async function pasado(
    autor: Persona,
    kind: "expense" | "refund",
    categoryId: string,
    subcategoryId: string | null,
    haceMin: number,
    anulado = false,
  ) {
    await p.movement.create({
      data: {
        spaceId: m.X,
        kind,
        direction: kind === "expense" ? "outflow" : "inflow",
        amountCents: 100n,
        accountId: m.cuentas.nequiAna,
        categoryId,
        subcategoryId,
        occurredOn: new Date("2026-11-10T00:00:00.000Z"),
        createdAt: new Date(Date.now() - haceMin * 60_000),
        createdById: autor.id,
        updatedById: autor.id,
        voidedAt: anulado ? new Date() : null,
        voidedById: anulado ? autor.id : null,
      },
    });
  }

  it("E-28 [c31]: today 2026-11-20; accounts solo activas (sin archivadas ni borradas), con isMine, en el orden del actor → compartidas → del otro, cada grupo por nombre; categories solo activas con subcategorías activas en el orden de E-32; recents del actor sin anulados ni archivados; nada de Y", async () => {
    m = await buildWorld(p);
    // Cuentas: una más de Ana (para ver el orden por nombre), una archivada y una borrada.
    const ahorros = await cuentaAbiertaEl(m.X, "Ahorros Ana", "2026-01-01", m.ana);
    const archivada = await cuentaAbiertaEl(m.X, "Archivada Ana", "2026-01-01", m.ana);
    await archivarPorSql(archivada);
    const borrada = await cuentaAbiertaEl(m.X, "Borrada Ana", "2026-01-01", m.ana);
    await p.account.update({ where: { id: borrada }, data: { deletedAt: new Date() } });
    // Categorías: Ropa y la subcategoría Aseo archivadas; «Viajes» (wants) solo con un gasto anulado.
    await p.category.update({ where: { id: m.categorias.ropa }, data: { archivedAt: new Date() } });
    await p.subcategory.update({
      where: { id: m.subcategorias.aseo },
      data: { archivedAt: new Date() },
    });
    const { id: viajes } = await p.category.create({
      data: {
        spaceId: m.X,
        name: "Viajes",
        nameKey: "viajes",
        group: "wants",
        createdById: m.ana.id,
        updatedById: m.ana.id,
      },
      select: { id: true },
    });
    // Recientes de Ana (más viejo → más nuevo): Gatos, Mercado/Proteína, Mercado, Gatos (reembolso: mismo par),
    // Ropa (archivada), Mercado/Aseo (archivada), Viajes (anulado). Beto: Motos (no aparece para Ana).
    // Estados por SQL (la API no deja fijar `created_at`); el más reciente de todos sí va por E-29.
    await pasado(m.ana, "expense", m.categorias.gatos, null, 70);
    await pasado(m.ana, "expense", m.categorias.mercado, m.subcategorias.proteina, 60);
    await pasado(m.ana, "expense", m.categorias.mercado, null, 50);
    await pasado(m.ana, "refund", m.categorias.gatos, null, 40);
    await pasado(m.ana, "expense", m.categorias.ropa, null, 30);
    await pasado(m.ana, "expense", m.categorias.mercado, m.subcategorias.aseo, 20);
    await pasado(m.ana, "expense", viajes, null, 10, true);
    await pasado(m.beto, "expense", m.categorias.motos, null, 5);
    const nuevo = await crear(
      m.ana.sesion,
      m.X,
      gasto({ subcategoryId: m.subcategorias.proteina }),
    );
    expect(nuevo.status).toBe(201);

    const res = await contexto(m.ana.sesion, m.X);
    expect(res.status).toBe(200);
    const j = await cuerpo<ContextoJ>(res);
    expect(j.today).toBe(HOY);
    expect(j.accounts.map((a) => [a.name, a.isMine])).toEqual([
      ["Ahorros Ana", true],
      ["Nequi Ana", true],
      ["Conjunta", false],
      ["Bancolombia Beto", false],
      ["Tarjeta Beto", false],
    ]);
    expect(j.accounts.map((a) => a.id)).not.toContain(archivada);
    expect(j.accounts.map((a) => a.id)).not.toContain(borrada);
    expect(j.accounts.find((a) => a.id === ahorros)).toMatchObject({
      type: "wallet",
      holder: { kind: "member", profileId: m.ana.id, displayName: "Ana" },
    });
    expect(j.accounts.find((a) => a.name === "Conjunta")?.holder).toEqual({ kind: "shared" });
    expect(j.categories).toEqual([
      { id: m.categorias.gatos, name: "Gatos", group: "needs", subcategories: [] },
      {
        id: m.categorias.mercado,
        name: "Mercado",
        group: "needs",
        subcategories: [{ id: m.subcategorias.proteina, name: "Proteína" }],
      },
      { id: m.categorias.motos, name: "Motos", group: "wants", subcategories: [] },
      { id: viajes, name: "Viajes", group: "wants", subcategories: [] },
    ]);
    expect(j.recents).toEqual([
      { categoryId: m.categorias.mercado, subcategoryId: m.subcategorias.proteina },
      { categoryId: m.categorias.gatos, subcategoryId: null },
      { categoryId: m.categorias.mercado, subcategoryId: null },
    ]);
    const texto = JSON.stringify(j);
    for (const ajeno of [m.cuentas.cajaCarla, m.categorias.hogar, m.subcategorias.luz]) {
      expect(texto).not.toContain(ajeno);
    }
  });

  it("E-28 [c31]: la vista de Beto invierte isMine y sus recents son los suyos (Motos); la de Carla solo trae lo de Y", async () => {
    m = await buildWorld(p);
    await pasado(m.ana, "expense", m.categorias.gatos, null, 30);
    await pasado(m.beto, "expense", m.categorias.motos, null, 20);
    const beto = await cuerpo<ContextoJ>(await contexto(m.beto.sesion, m.X));
    expect(beto.accounts.map((a) => [a.name, a.isMine])).toEqual([
      ["Bancolombia Beto", true],
      ["Tarjeta Beto", true],
      ["Conjunta", false],
      ["Nequi Ana", false],
    ]);
    expect(beto.recents).toEqual([{ categoryId: m.categorias.motos, subcategoryId: null }]);
    const carla = await cuerpo<ContextoJ>(await contexto(m.carla.sesion, m.Y));
    expect(carla.accounts.map((a) => a.name)).toEqual(["Caja Carla"]);
    expect(carla.categories).toEqual([
      {
        id: m.categorias.hogar,
        name: "Hogar",
        group: "needs",
        subcategories: [{ id: m.subcategorias.luz, name: "Luz" }],
      },
    ]);
    expect(carla.recents).toEqual([]);
  });

  it("E-28 [c31]: recents trae como máximo 8 pares distintos, los más recientes", async () => {
    m = await buildWorld(p);
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      const { id } = await p.category.create({
        data: {
          spaceId: m.X,
          name: `Extra ${i}`,
          nameKey: `extra ${i}`,
          group: "wants",
          createdById: m.ana.id,
          updatedById: m.ana.id,
        },
        select: { id: true },
      });
      ids.push(id);
      await pasado(m.ana, "expense", id, null, 100 - i);
    }
    const j = await cuerpo<ContextoJ>(await contexto(m.ana.sesion, m.X));
    expect(j.recents).toHaveLength(8);
    expect(j.recents.map((r) => r.categoryId)).toEqual(ids.slice(2).reverse());
  });
});

// ───────────────────────────── 7. autorización y auditoría (parte de c59 y c60) ─────────────────────────────

const registro = RUTAS as unknown as Record<string, DefinicionRuta | undefined>;

describe("F5-04a T-3 y auditoría de E-28 y E-29 (c59, c60)", () => {
  it("T-3 [c59]: E-28 y E-29 están en el registro con su método, ruta, perfil member y errores; maxDuration 25 en las dos rutas", () => {
    expect(registro["E-28"]).toMatchObject({
      method: "GET",
      path: "/api/v1/spaces/:spaceId/movement-entry-context",
      access: "member",
    });
    expect(registro["E-29"]).toMatchObject({
      method: "POST",
      path: "/api/v1/spaces/:spaceId/movements",
      access: "member",
    });
    expect([...(registro["E-28"]?.errors ?? [])]).toEqual([]);
    expect([...(registro["E-29"]?.errors ?? [])].sort()).toEqual([
      "date_out_of_range",
      "idempotency_key_missing",
      "idempotency_key_reused",
      "invalid_reference",
    ]);
    expect(Object.keys(registro["E-29"]?.output ?? {}).sort()).toEqual(["200", "201"]);
    expect(Object.keys(registro["E-28"]?.output ?? {})).toEqual(["200"]);
    expect(registro["E-29"]?.input).toBeDefined();
    expect(R.movimientos.maxDuration).toBe(25);
    expect(R.contexto.maxDuration).toBe(25);
  });

  it("T-3 [c59]: An 401, SE 404 y Ot 404 (cuerpo canónico) en E-28 y en E-29 aunque el cuerpo y la cabecera sean válidos; Pr y Co pasan; las denegadas no escriben", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    expect((await contexto(null, m.X)).status).toBe(401);
    expect((await crear(null, m.X, ingreso())).status).toBe(401);
    for (const intruso of [m.dani.sesion, m.carla.sesion]) {
      for (const res of [await contexto(intruso, m.X), await crear(intruso, m.X, ingreso())]) {
        expect(res.status).toBe(404);
        expect(await res.text()).toBe(CUERPO_404);
      }
    }
    expect(await huella(m.X)).toBe(antes);
    for (const miembro of [m.ana.sesion, m.beto.sesion]) {
      expect((await contexto(miembro, m.X)).status).toBe(200);
      expect((await crear(miembro, m.X, ingreso())).status).toBe(201);
    }
  });

  it("T-3 [c59]: un spaceId mal formado o inventado en E-28 y E-29 da el mismo 404 canónico", async () => {
    m = await buildWorld(p);
    for (const malo of ["no-es-uuid", randomUUID()]) {
      const a = await contexto(m.ana.sesion, malo);
      const b = await crear(m.ana.sesion, malo, ingreso());
      for (const res of [a, b]) {
        expect(res.status).toBe(404);
        expect(await res.text()).toBe(CUERPO_404);
      }
    }
  });

  it("CT-07 [c60]: crear deja su audit_event (movement/create) con el antes y el después, montos como texto de centavos; moneo_app no puede editar ni borrar audit_event", async () => {
    m = await buildWorld(p);
    const j = await cuerpo<CreadoJ>(
      await crear(
        m.ana.sesion,
        m.X,
        gasto({ note: "con nota", subcategoryId: m.subcategorias.proteina }),
      ),
    );
    const eventos = await auditoriaDe(j.movement.id);
    expect(eventos).toHaveLength(1);
    const e = eventos[0]!;
    expect(e).toMatchObject({ action: "create", actorId: m.ana.id, spaceId: m.X });
    expect(e.changes).toMatchObject({
      kind: [null, "expense"],
      amountCents: [null, "20000"],
      accountId: [null, m.cuentas.nequiAna],
      categoryId: [null, m.categorias.mercado],
      subcategoryId: [null, m.subcategorias.proteina],
      occurredOn: [null, HOY],
      note: [null, "con nota"],
    });
    const sqlstate = (err: unknown) =>
      (err as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } }).meta
        ?.driverAdapterError?.cause?.originalCode;
    // 42501 = permiso denegado (moneo_app solo tiene INSERT y SELECT sobre audit_event).
    expect(
      sqlstate(
        await p.auditEvent
          .updateMany({ where: { id: e.id }, data: { actorId: m.beto.id } })
          .catch((x: unknown) => x),
      ),
    ).toBe("42501");
    expect(
      sqlstate(await p.auditEvent.deleteMany({ where: { id: e.id } }).catch((x: unknown) => x)),
    ).toBe("42501");
    expect(await auditoriaDe(j.movement.id)).toHaveLength(1);
  });

  it("CT-07 [c60]: una transferencia deja UNA auditoría con las dos cuentas", async () => {
    m = await buildWorld(p);
    const j = await cuerpo<CreadoJ>(await crear(m.ana.sesion, m.X, transferencia()));
    const eventos = await auditoriaDe(j.movement.id);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]!.changes).toMatchObject({
      kind: [null, "transfer"],
      amountCents: [null, "30000"],
      accountId: [null, m.cuentas.nequiAna],
      counterAccountId: [null, m.cuentas.bancoBeto],
    });
  });
});
