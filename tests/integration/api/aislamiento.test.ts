/**
 * G5 [g5] · RN-11 / CT-01: una escritura VÁLIDA en un espacio no toca ninguna fila de otro espacio. Por el `route.ts` real
 * (manejar + withPolicy + servicio + repositorio) contra Postgres real como `moneo_app`.
 *
 * Para cada una de las 24 escrituras (las 22 de `RUTAS` que no son GET y llevan `:spaceId`, más E-11 y E-17): se arma el
 * mundo, se prepara por la API lo que la escritura necesita, se toma la FOTO de los espacios (todas las filas, con todas sus
 * columnas, de las 9 tablas con `space_id`, en texto y ordenadas por `id`; no conteos: un UPDATE de más no cambia un conteo),
 * se escribe y se comprueba: (1) la respuesta es 2xx; (2) la foto del espacio donde se escribe cambió (si no, el caso no probó
 * nada); (3) la foto de los demás es idéntica.
 *
 * Dónde se escribe: X (Ana) casi siempre; E-14 en Z (Eva; X está lleno); E-17 en Z (Dani, con el token de Z); E-11 en el
 * espacio nuevo (Dani). Las fotos se leen como dueño (sin RLS). El reloj de la app se fija en el «ahora» real de la prueba.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { fijarReloj, fechaBogota } from "@/server/shared/reloj";
import { periodoAnterior } from "@/domain/plan/asignacion";
import { RUTAS, type IdRuta } from "@/contracts/shared/routes";
import { asignacion, buildWorld, clientePrueba, movimiento, URL_APP, type Mundo } from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");
const CABECERA = ["Idempotency", "Key"].join("-");

const URL_DUENO = process.env.TEST_OWNER_DATABASE_URL;
if (!URL_DUENO) throw new Error("Falta TEST_OWNER_DATABASE_URL (README, «Pruebas de la base»).");

type Ruta = (
  peticion: Request,
  args?: { params?: Promise<Record<string, string>> },
) => Promise<Response>;

/** El módulo `route.ts` de cada endpoint que la prueba llama (las 24 escrituras y E-44, que da la huella de E-45). */
const BASE = "@/app/api/v1/spaces/[spaceId]";
const MODULOS: Record<string, readonly [string, "GET" | "POST" | "PUT" | "PATCH"]> = {
  "E-11": ["@/app/api/v1/spaces/route", "POST"],
  "E-14": [`${BASE}/invitations/route`, "POST"],
  "E-15": [`${BASE}/invitations/[invitationId]/revoke/route`, "POST"],
  "E-17": ["@/app/api/v1/invitations/accept/route", "POST"],
  "E-20": [`${BASE}/accounts/route`, "POST"],
  "E-21": [`${BASE}/accounts/[accountId]/route`, "PATCH"],
  "E-22": [`${BASE}/accounts/[accountId]/archive/route`, "POST"],
  "E-23": [`${BASE}/accounts/[accountId]/unarchive/route`, "POST"],
  "E-24": [`${BASE}/accounts/[accountId]/delete/route`, "POST"],
  "E-25": [`${BASE}/accounts/[accountId]/balance-adjustments/route`, "POST"],
  "E-29": [`${BASE}/movements/route`, "POST"],
  "E-30": [`${BASE}/movements/[movementId]/route`, "PATCH"],
  "E-31": [`${BASE}/movements/[movementId]/void/route`, "POST"],
  "E-33": [`${BASE}/categories/route`, "POST"],
  "E-34": [`${BASE}/categories/[categoryId]/route`, "PATCH"],
  "E-35": [`${BASE}/categories/[categoryId]/archive/route`, "POST"],
  "E-36": [`${BASE}/categories/[categoryId]/unarchive/route`, "POST"],
  "E-37": [`${BASE}/categories/[categoryId]/subcategories/route`, "POST"],
  "E-38": [`${BASE}/subcategories/[subcategoryId]/route`, "PATCH"],
  "E-39": [`${BASE}/subcategories/[subcategoryId]/archive/route`, "POST"],
  "E-40": [`${BASE}/subcategories/[subcategoryId]/unarchive/route`, "POST"],
  "E-42": [`${BASE}/plan/[period]/allocations/[categoryId]/route`, "PUT"],
  "E-43": [`${BASE}/plan/[period]/allocation-moves/route`, "POST"],
  "E-44": [`${BASE}/plan/[period]/repeat-previous/route`, "GET"],
  "E-45": [`${BASE}/plan/[period]/repeat-previous/route`, "POST"],
};
const H: Record<string, Ruta> = {};

let p: PrismaClient;
let dueno: pg.Pool;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", URL_APP);
  vi.stubEnv("APP_ORIGIN", ORIGEN);
  vi.stubEnv("RATE_LIMIT_HASH_KEY", LLAVE);
  vi.stubEnv("SUPABASE_URL", "http://supa.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", CLAVE_PUBLICA);
  for (const [id, [modulo, metodo]] of Object.entries(MODULOS)) {
    const mod = (await import(/* @vite-ignore */ modulo)) as Record<string, Ruta>;
    H[id] = mod[metodo]!;
  }
  p = clientePrueba();
  // Calienta el pool de la app y la conexión del dueño (la primera conexión de un archivo a veces tarda más).
  await buildWorld(p);
  dueno = new pg.Pool({ connectionString: URL_DUENO, max: 1 });
  await dueno.query("SELECT 1");
}, 60_000);
afterEach(() => {
  fijarReloj(undefined);
});
afterAll(async () => {
  fijarVerificador(undefined);
  vi.unstubAllEnvs();
  await Promise.all([p.$disconnect(), dueno.end()]);
});

// ───────────────────────────── la foto ─────────────────────────────

/** Las 9 tablas con datos de un espacio y la columna que dice a qué espacio pertenece cada fila. */
const TABLAS = [
  ["space", "id"],
  ["membership", "space_id"],
  ["invitation", "space_id"],
  ["account", "space_id"],
  ["category", "space_id"],
  ["subcategory", "space_id"],
  ["allocation", "space_id"],
  ["movement", "space_id"],
  ["audit_event", "space_id"],
] as const;
type Foto = Record<string, string[]>;

/** Todas las filas, con todas sus columnas, en texto y ordenadas por `id`. */
async function foto(spaceId: string): Promise<Foto> {
  const f: Foto = {};
  for (const [tabla, columna] of TABLAS) {
    const r = await dueno.query<{ fila: string }>(
      `SELECT t::text AS fila FROM ${tabla} t WHERE t.${columna} = $1 ORDER BY t.id`,
      [spaceId],
    );
    f[tabla] = r.rows.map((x) => x.fila);
  }
  return f;
}
const filas = (f: Foto) => Object.values(f).reduce((s, l) => s + l.length, 0);

// ───────────────────────────── llamadas ─────────────────────────────

type Params = Record<string, string>;

function llamar(
  id: string,
  sesion: Sesion,
  params: Params,
  cuerpo?: unknown,
  cabeceras: Record<string, string> = {},
): Promise<Response> {
  const def = RUTAS[id as IdRuta];
  let url: string = def.path;
  for (const [k, v] of Object.entries(params)) url = url.replace(`:${k}`, v);
  fijarVerificador(() => Promise.resolve(sesion));
  const lectura = def.method === "GET";
  return H[id]!(
    new Request(`${ORIGEN}${url}`, {
      method: def.method,
      headers: lectura
        ? cabeceras
        : { origin: ORIGEN, "content-type": "application/json", ...cabeceras },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    }),
    { params: Promise.resolve(params) },
  );
}

/** Una llamada de preparación: debe responder 2xx, o la prueba no empezó bien. */
async function preparar<T = unknown>(
  id: string,
  sesion: Sesion,
  params: Params,
  cuerpo?: unknown,
  cabeceras?: Record<string, string>,
): Promise<T> {
  const res = await llamar(id, sesion, params, cuerpo, cabeceras);
  const texto = await res.text();
  expect(res.status, `preparación ${id}: ${texto}`).toBeLessThan(300);
  return (texto === "" ? undefined : JSON.parse(texto)) as T;
}

// ───────────────────────────── los 24 casos ─────────────────────────────

type Ctx = {
  m: Mundo;
  /** Hoy en Bogotá (`YYYY-MM-DD`), del reloj fijado. */
  hoy: string;
  /** `YYYY-MM` del reloj y el anterior. */
  periodo: string;
  anterior: string;
};
type Caso = {
  /** Dónde se escribe: un espacio del mundo, o el que la respuesta crea (E-11). */
  donde: "X" | "Z" | "nuevo";
  /** Lo que la escritura necesita, por la API; va ANTES de la primera foto. Devuelve lo que `escribir` usa. */
  preparar?: (c: Ctx) => Promise<Record<string, string | number>>;
  escribir: (c: Ctx, d: Record<string, string | number>) => Promise<Response>;
};

const sX = (c: Ctx) => ({ spaceId: c.m.X });
const ingreso = (c: Ctx, monto = "1000.00") =>
  preparar(
    "E-29",
    c.m.ana.sesion,
    sX(c),
    { kind: "income", amount: monto, accountId: c.m.cuentas.nequiAna, occurredOn: c.hoy },
    { [CABECERA]: randomUUID() },
  );
/** Un gasto creado por E-29; devuelve su id. */
async function gasto(c: Ctx): Promise<string> {
  const r = await preparar<{ movement: { id: string } }>(
    "E-29",
    c.m.ana.sesion,
    sX(c),
    {
      kind: "expense",
      amount: "23500.00",
      accountId: c.m.cuentas.nequiAna,
      categoryId: c.m.categorias.mercado,
      occurredOn: c.hoy,
    },
    { [CABECERA]: randomUUID() },
  );
  return r.movement.id;
}
const archivar = (c: Ctx, id: string, params: Params, version = 1) =>
  preparar(id, c.m.ana.sesion, { spaceId: c.m.X, ...params }, { version });

const CASOS: Record<string, Caso> = {
  "E-11": {
    donde: "nuevo",
    escribir: (c) =>
      llamar("E-11", c.m.dani.sesion, {}, { name: "Casa nueva", seedCategories: [] }),
  },
  "E-14": {
    donde: "Z",
    escribir: (c) => llamar("E-14", c.m.eva.sesion, { spaceId: c.m.Z }, {}),
  },
  "E-15": {
    donde: "X",
    escribir: (c) =>
      llamar("E-15", c.m.ana.sesion, { spaceId: c.m.X, invitationId: c.m.invitacionX }, {}),
  },
  "E-17": {
    donde: "Z",
    escribir: (c) => llamar("E-17", c.m.dani.sesion, {}, { token: c.m.tokenZ }),
  },
  "E-20": {
    donde: "X",
    escribir: (c) =>
      llamar("E-20", c.m.ana.sesion, sX(c), {
        name: "Nu",
        type: "wallet",
        holder: { kind: "shared" },
        openedOn: c.hoy,
        openingBalance: "800.00",
      }),
  },
  "E-21": {
    donde: "X",
    escribir: (c) =>
      llamar(
        "E-21",
        c.m.ana.sesion,
        { spaceId: c.m.X, accountId: c.m.cuentas.nequiAna },
        { name: "Nequi Ana 2", version: 1 },
      ),
  },
  "E-22": {
    donde: "X",
    escribir: (c) =>
      llamar(
        "E-22",
        c.m.ana.sesion,
        { spaceId: c.m.X, accountId: c.m.cuentas.nequiAna },
        { version: 1 },
      ),
  },
  "E-23": {
    donde: "X",
    preparar: async (c) => {
      await archivar(c, "E-22", { accountId: c.m.cuentas.nequiAna });
      return {};
    },
    escribir: (c) =>
      llamar(
        "E-23",
        c.m.ana.sesion,
        { spaceId: c.m.X, accountId: c.m.cuentas.nequiAna },
        { version: 2 },
      ),
  },
  "E-24": {
    donde: "X",
    escribir: (c) =>
      llamar(
        "E-24",
        c.m.ana.sesion,
        { spaceId: c.m.X, accountId: c.m.cuentas.conjunta },
        { version: 1 },
      ),
  },
  "E-25": {
    donde: "X",
    escribir: (c) =>
      llamar(
        "E-25",
        c.m.ana.sesion,
        { spaceId: c.m.X, accountId: c.m.cuentas.nequiAna },
        { targetBalance: "10.00", expectedBalance: "0.00" },
      ),
  },
  "E-29": {
    donde: "X",
    escribir: (c) =>
      llamar(
        "E-29",
        c.m.ana.sesion,
        sX(c),
        {
          kind: "expense",
          amount: "23500.00",
          accountId: c.m.cuentas.nequiAna,
          categoryId: c.m.categorias.mercado,
          occurredOn: c.hoy,
        },
        { [CABECERA]: randomUUID() },
      ),
  },
  "E-30": {
    donde: "X",
    preparar: async (c) => ({ movementId: await gasto(c) }),
    escribir: (c, d) =>
      llamar(
        "E-30",
        c.m.ana.sesion,
        { spaceId: c.m.X, movementId: String(d.movementId) },
        { version: 1, amount: "150.00" },
      ),
  },
  "E-31": {
    donde: "X",
    preparar: async (c) => ({ movementId: await gasto(c) }),
    escribir: (c, d) =>
      llamar(
        "E-31",
        c.m.ana.sesion,
        { spaceId: c.m.X, movementId: String(d.movementId) },
        { version: 1 },
      ),
  },
  "E-33": {
    donde: "X",
    escribir: (c) => llamar("E-33", c.m.ana.sesion, sX(c), { name: "Salud", group: "needs" }),
  },
  "E-34": {
    donde: "X",
    escribir: (c) =>
      llamar(
        "E-34",
        c.m.ana.sesion,
        { spaceId: c.m.X, categoryId: c.m.categorias.mercado },
        { name: "Mercado y más", version: 1 },
      ),
  },
  "E-35": {
    donde: "X",
    escribir: (c) =>
      llamar(
        "E-35",
        c.m.ana.sesion,
        { spaceId: c.m.X, categoryId: c.m.categorias.gatos },
        { version: 1 },
      ),
  },
  "E-36": {
    donde: "X",
    preparar: async (c) => {
      await archivar(c, "E-35", { categoryId: c.m.categorias.gatos });
      return {};
    },
    escribir: (c) =>
      llamar(
        "E-36",
        c.m.ana.sesion,
        { spaceId: c.m.X, categoryId: c.m.categorias.gatos },
        { version: 2 },
      ),
  },
  "E-37": {
    donde: "X",
    escribir: (c) =>
      llamar(
        "E-37",
        c.m.ana.sesion,
        { spaceId: c.m.X, categoryId: c.m.categorias.mercado },
        { name: "Frutas" },
      ),
  },
  "E-38": {
    donde: "X",
    escribir: (c) =>
      llamar(
        "E-38",
        c.m.ana.sesion,
        { spaceId: c.m.X, subcategoryId: c.m.subcategorias.proteina },
        { name: "Carnes", version: 1 },
      ),
  },
  "E-39": {
    donde: "X",
    escribir: (c) =>
      llamar(
        "E-39",
        c.m.ana.sesion,
        { spaceId: c.m.X, subcategoryId: c.m.subcategorias.aseo },
        { version: 1 },
      ),
  },
  "E-40": {
    donde: "X",
    preparar: async (c) => {
      await archivar(c, "E-39", { subcategoryId: c.m.subcategorias.aseo });
      return {};
    },
    escribir: (c) =>
      llamar(
        "E-40",
        c.m.ana.sesion,
        { spaceId: c.m.X, subcategoryId: c.m.subcategorias.aseo },
        { version: 2 },
      ),
  },
  "E-42": {
    donde: "X",
    preparar: async (c) => {
      await ingreso(c);
      return {};
    },
    escribir: (c) =>
      llamar(
        "E-42",
        c.m.ana.sesion,
        { spaceId: c.m.X, period: c.periodo, categoryId: c.m.categorias.mercado },
        { amount: "600.00", version: null },
      ),
  },
  "E-43": {
    donde: "X",
    preparar: async (c) => {
      await ingreso(c);
      await preparar(
        "E-42",
        c.m.ana.sesion,
        { spaceId: c.m.X, period: c.periodo, categoryId: c.m.categorias.mercado },
        { amount: "600.00", version: null },
      );
      return {};
    },
    escribir: (c) =>
      llamar(
        "E-43",
        c.m.ana.sesion,
        { spaceId: c.m.X, period: c.periodo },
        {
          fromCategoryId: c.m.categorias.mercado,
          toCategoryId: c.m.categorias.gatos,
          amount: "100.00",
          fromVersion: 1,
          toVersion: null,
        },
      ),
  },
  "E-45": {
    donde: "X",
    preparar: async (c) => {
      await ingreso(c);
      await preparar(
        "E-42",
        c.m.ana.sesion,
        { spaceId: c.m.X, period: c.anterior, categoryId: c.m.categorias.mercado },
        { amount: "300.00", version: null },
      );
      const v = await preparar<{ fingerprint: string }>("E-44", c.m.ana.sesion, {
        spaceId: c.m.X,
        period: c.periodo,
      });
      return { fingerprint: v.fingerprint };
    },
    escribir: (c, d) =>
      llamar(
        "E-45",
        c.m.ana.sesion,
        { spaceId: c.m.X, period: c.periodo },
        { fingerprint: String(d.fingerprint) },
      ),
  },
};

// ───────────────────────────── la prueba ─────────────────────────────

describe("RN-11 / CT-01 [g5] una escritura válida en un espacio no toca ninguna fila de otro espacio", () => {
  it("la lista de casos es exactamente las de RUTAS que no son GET y llevan :spaceId, más E-11 y E-17 (24)", () => {
    const deRutas = Object.values(RUTAS)
      .filter((r) => r.method !== "GET" && r.path.includes(":spaceId"))
      .map((r) => r.id as string);
    const esperadas = [...deRutas, "E-11", "E-17"].sort();
    expect(Object.keys(CASOS).sort()).toEqual(esperadas);
    expect(esperadas).toHaveLength(24);
  });

  it("la foto cubre todas las tablas de `public` con una columna space_id (si nace una tabla nueva, entra en la foto)", async () => {
    const r = await dueno.query<{ t: string }>(
      "SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'space_id'",
    );
    const conSpaceId = TABLAS.filter(([, col]) => col === "space_id").map(([t]) => t as string);
    expect(r.rows.map((x) => x.t).sort()).toEqual(conSpaceId.sort());
  });

  for (const [id, caso] of Object.entries(CASOS)) {
    it(`${id} escribe en ${caso.donde === "nuevo" ? "el espacio nuevo" : caso.donde}: 2xx, su foto cambia y la de los demás queda idéntica`, async () => {
      const m = await buildWorld(p);
      const t0 = new Date();
      fijarReloj(() => t0);
      const hoy = fechaBogota(t0);
      const periodo = hoy.slice(0, 7);
      const c: Ctx = { m, hoy, periodo, anterior: periodoAnterior(periodo) };

      // Y y Z no pueden estar vacíos: un «idéntica» sobre nada no prueba nada.
      await movimiento(p, m.Y, m.carla, {
        kind: "income",
        cuenta: m.cuentas.cajaCarla,
        monto: 1_000_000n,
      });
      await movimiento(p, m.Y, m.carla, {
        kind: "expense",
        cuenta: m.cuentas.cajaCarla,
        monto: 100_000n,
        categoria: m.categorias.hogar,
      });
      await asignacion(p, m.Y, m.carla, m.categorias.hogar, `${periodo}-01`, 500_000n);

      const datos = (await caso.preparar?.(c)) ?? {};

      const antes = { X: await foto(m.X), Y: await foto(m.Y), Z: await foto(m.Z) };
      for (const t of ["space", "membership", "account", "category", "subcategory"]) {
        expect(antes.Y[t]?.length, `la foto de Y no tiene filas en ${t}`).toBeGreaterThan(0);
      }
      for (const t of ["allocation", "movement"]) {
        expect(antes.Y[t]?.length, `la foto de Y no tiene filas en ${t}`).toBeGreaterThan(0);
      }
      for (const t of ["space", "membership", "invitation"]) {
        expect(antes.Z[t]?.length, `la foto de Z no tiene filas en ${t}`).toBeGreaterThan(0);
      }
      const abiertas = await dueno.query(
        "SELECT 1 FROM invitation WHERE space_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL",
        [m.Z],
      );
      expect(abiertas.rowCount, "Z debe tener una invitación abierta").toBe(1);

      const res = await caso.escribir(c, datos);
      const texto = await res.text();
      expect(res.status, `${id}: ${texto}`).toBeGreaterThanOrEqual(200);
      expect(res.status, `${id}: ${texto}`).toBeLessThan(300);

      const despues = { X: await foto(m.X), Y: await foto(m.Y), Z: await foto(m.Z) };
      const nuevo =
        caso.donde === "nuevo"
          ? await foto((JSON.parse(texto) as { spaceId: string }).spaceId)
          : undefined;

      // (2) donde se escribe, algo cambió.
      if (nuevo) {
        expect(filas(nuevo), "el espacio nuevo debe tener filas").toBeGreaterThan(0);
      } else {
        const donde = caso.donde as "X" | "Z";
        expect(despues[donde], `${id} no cambió la foto de ${donde}`).not.toEqual(antes[donde]);
      }
      // (3) los demás, idénticos fila por fila.
      for (const otro of ["X", "Y", "Z"] as const) {
        if (otro === caso.donde) continue;
        expect(despues[otro], `${id} tocó el espacio ${otro}`).toEqual(antes[otro]);
      }
    });
  }
});
