/**
 * F5-04c · E-26 (lista de movimientos, A-6) por su route.ts de verdad (manejar + withPolicy + servicio +
 * repositorio) contra Postgres real como `moneo_app`. Casos aprobados por el autor el 2026-12-04
 * (`Claude outputs/F5-04c/casos.md`: 50–53 y la fila E-26 de 59; c45 en su parte de E-26 la cubre c50). Cada título
 * empieza por su origen y lleva el número de caso: `[c51]`.
 *
 * Reloj de la app fijado en 2026-11-20 (Bogotá). Los movimientos se crean por E-29 y se anulan por E-31; solo
 * c50 y c52 insertan por SQL, porque necesitan lo que la API no deja fijar (`created_at` repetido, un `id`
 * elegido): cada uso lo comenta. El orden esperado sale de un `ORDER BY` escrito AQUÍ, no del repositorio.
 * La sesión es un doble (`fijarVerificador`); la membresía y la base son reales.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { codificarCursor, decodificarCursor } from "@/server/shared/http/cursor";
import { CUERPO_404 } from "@/server/shared/http/problem";
import { listarMovimientos } from "@/server/movements/movements.service";
import { withSpaceRead } from "@/server/shared/db/locks";
import { fijarReloj } from "@/server/shared/reloj";
import type { DefinicionRuta } from "@/contracts/shared/routes";
import { RUTAS } from "@/contracts/shared/routes";
import { buildWorld, clientePrueba, URL_APP, type Mundo, type Persona } from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");
const CABECERA = ["Idempotency", "Key"].join("-");
/** El reloj de la app: 2026-11-20 12:00 en Bogotá. */
const AHORA_APP = new Date("2026-11-20T17:00:00.000Z");
const HOY = "2026-11-20";

type Args = { params?: Promise<Record<string, string>> };
type Ruta = (peticion: Request, args?: Args) => Promise<Response>;
type Rutas = {
  movimientos: { GET: Ruta; POST: Ruta; maxDuration: number };
  movimiento: { GET: Ruta };
  anular: { POST: Ruta };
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
  };
  p = clientePrueba();
  // Calienta el pool de la app (R84: la primera conexión de un archivo a veces tarda más que el plazo de 5 s).
  m = await buildWorld(p);
  await lista(m.ana.sesion);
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
  amount: string;
  account: Ref;
  toAccount?: Ref;
  occurredOn: string;
  voided: boolean;
  editable: boolean;
  readOnlyReason?: string;
  version: number;
};
type ListaJ = { items: MovJ[]; nextCursor: string | null };
type ProblemaJ = {
  code: string;
  status: number;
  errors?: { field: string; rule: string }[];
};
const cuerpo = async <T>(res: Response) => (await res.json()) as T;

const rutaColeccion = (spaceId: string) => `/api/v1/spaces/${spaceId}/movements`;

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

let m: Mundo;

/** E-26 con la consulta ya armada (`a=1&b=2`). */
const lista = (s: Quien, consulta = "", spaceId = m.X) =>
  llamar(
    s,
    R.movimientos.GET,
    "GET",
    `${rutaColeccion(spaceId)}${consulta ? `?${consulta}` : ""}`,
    { spaceId },
  );
/** E-26 que debe dar 200. */
async function listaOk(consulta = "", quien: Persona = m.ana): Promise<ListaJ> {
  const res = await lista(quien.sesion, consulta);
  expect(res.status, consulta).toBe(200);
  return cuerpo<ListaJ>(res);
}
/** E-29 (para armar estados por la API). */
const crear = (s: Quien, datos: unknown) =>
  llamar(s, R.movimientos.POST, "POST", rutaColeccion(m.X), { spaceId: m.X }, datos, {
    [CABECERA]: randomUUID(),
  });
async function nuevo(datos: unknown, quien: Persona = m.ana): Promise<MovJ> {
  const res = await crear(quien.sesion, datos);
  expect(res.status).toBe(201);
  return (await cuerpo<{ movement: MovJ }>(res)).movement;
}
/** E-31. */
const anular = (s: Quien, id: string, version: number) =>
  llamar(
    s,
    R.anular.POST,
    "POST",
    `${rutaColeccion(m.X)}/${id}/void`,
    { spaceId: m.X, movementId: id },
    { version },
  );
/** E-27. */
const leer = (s: Quien, id: string) =>
  llamar(s, R.movimiento.GET, "GET", `${rutaColeccion(m.X)}/${id}`, {
    spaceId: m.X,
    movementId: id,
  });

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

/** El orden esperado, escrito aquí: `occurred_on DESC, created_at DESC, id DESC` (A-6). */
async function ordenSql(spaceId: string): Promise<string[]> {
  const filas = await p.$queryRaw<{ id: string }[]>`
    SELECT id::text AS id FROM movement WHERE space_id = ${spaceId}::uuid
     ORDER BY occurred_on DESC, created_at DESC, id DESC`;
  return filas.map((f) => f.id);
}
const ids = (l: ListaJ) => l.items.map((i) => i.id);

/** Conteo por tabla de todo lo que una escritura podría tocar en el espacio («cero escrituras»). */
async function huella(spaceId: string): Promise<string> {
  return JSON.stringify({
    movimientos: await p.movement.count({ where: { spaceId } }),
    auditoria: await p.auditEvent.count({ where: { spaceId } }),
    asignaciones: await p.allocation.count({ where: { spaceId } }),
    cuentas: await p.account.count({ where: { spaceId } }),
    categorias: await p.category.count({ where: { spaceId } }),
  });
}

/**
 * Un movimiento insertado POR SQL con el `id` y el `created_at` a la medida: E-29 no deja fijarlos y c50 los
 * necesita (el desempate por `id`) y c52 también (un cursor armado con el id de un movimiento de Y).
 */
async function insertar(
  spaceId: string,
  autor: Persona,
  c: {
    id?: string;
    cuenta: string;
    fecha: string;
    creado: Date;
    kind?: "income" | "expense";
    categoria?: string;
    anulado?: boolean;
  },
): Promise<string> {
  const kind = c.kind ?? "income";
  const { id } = await p.movement.create({
    data: {
      ...(c.id ? { id: c.id } : {}),
      spaceId,
      kind,
      direction: kind === "income" ? "inflow" : "outflow",
      amountCents: 100n,
      accountId: c.cuenta,
      categoryId: kind === "expense" ? (c.categoria ?? null) : null,
      occurredOn: new Date(`${c.fecha}T00:00:00.000Z`),
      createdAt: c.creado,
      createdById: autor.id,
      updatedById: autor.id,
      voidedAt: c.anulado ? new Date() : null,
      voidedById: c.anulado ? autor.id : null,
    },
    select: { id: true },
  });
  return id;
}

// ───────────────────────────── c50 · orden ─────────────────────────────

describe("F5-04c E-26 · orden y anulados (c50, parte de E-26 de c45)", () => {
  it("A-6 [c50]: occurred_on desc, created_at desc, id desc; con fechas repetidas y el MISMO created_at forzado en dos, decide el id", async () => {
    m = await buildWorld(p);
    const t = (s: number) => new Date(Date.UTC(2026, 10, 19, 12, 0, s));
    // Se insertan por SQL (comentado arriba). Los dos del mismo día y del mismo `created_at` entran con el id MENOR
    // primero: sin el desempate por `id desc`, el orden físico (id menor antes) saldría al revés.
    const cola = randomUUID().slice(24);
    const bajo = `00000000-0000-4000-8000-${cola}`;
    const alto = `ffffffff-0000-4000-8000-${cola}`;
    await insertar(m.X, m.ana, {
      id: bajo,
      cuenta: m.cuentas.nequiAna,
      fecha: "2026-11-15",
      creado: t(0),
    });
    await insertar(m.X, m.ana, {
      id: alto,
      cuenta: m.cuentas.nequiAna,
      fecha: "2026-11-15",
      creado: t(0),
    });
    await insertar(m.X, m.ana, { cuenta: m.cuentas.nequiAna, fecha: "2026-11-18", creado: t(5) });
    await insertar(m.X, m.beto, { cuenta: m.cuentas.bancoBeto, fecha: "2026-11-18", creado: t(9) });
    await insertar(m.X, m.beto, { cuenta: m.cuentas.conjunta, fecha: "2026-11-01", creado: t(1) });
    await insertar(m.X, m.ana, { cuenta: m.cuentas.nequiAna, fecha: "2026-10-31", creado: t(2) });
    await insertar(m.X, m.ana, { cuenta: m.cuentas.nequiAna, fecha: "2026-11-19", creado: t(3) });
    const esperado = await ordenSql(m.X);
    expect(esperado).toHaveLength(7);
    // Sanidad de la prueba: el desempate por id se ejerce (los dos del mismo día y created_at salen alto, bajo).
    expect(esperado.indexOf(alto)).toBe(esperado.indexOf(bajo) - 1);
    const l = await listaOk();
    expect(ids(l)).toEqual(esperado);
    expect(l.nextCursor).toBeNull();
  });

  it("A-6 [c50]: created_at desc entre movimientos del mismo día (el más reciente primero)", async () => {
    m = await buildWorld(p);
    const viejo = await insertar(m.X, m.ana, {
      cuenta: m.cuentas.nequiAna,
      fecha: "2026-11-10",
      creado: new Date("2026-11-10T10:00:00.000Z"),
    });
    const reciente = await insertar(m.X, m.ana, {
      cuenta: m.cuentas.nequiAna,
      fecha: "2026-11-10",
      creado: new Date("2026-11-10T11:00:00.000Z"),
    });
    expect(ids(await listaOk())).toEqual([reciente, viejo]);
  });

  it("RN-23 [c50][c45]: un anulado sale marcado (voided, editable false, readOnlyReason voided); includeVoided=false lo quita; el defecto es incluirlo", async () => {
    m = await buildWorld(p);
    const a = await nuevo(gasto({ occurredOn: "2026-11-10" }));
    const b = await nuevo(gasto({ occurredOn: "2026-11-11", amount: "50.00" }));
    expect((await anular(m.ana.sesion, a.id, 1)).status).toBe(200);
    const todos = await listaOk();
    const sinParametro = todos.items.find((i) => i.id === a.id)!;
    expect(sinParametro).toMatchObject({
      voided: true,
      editable: false,
      readOnlyReason: "voided",
      version: 2,
    });
    expect(todos.items.find((i) => i.id === b.id)).toMatchObject({ voided: false, editable: true });
    expect(ids(await listaOk("includeVoided=true"))).toEqual(ids(todos));
    const sin = await listaOk("includeVoided=false");
    expect(ids(sin)).toEqual([b.id]);
    expect(sin.items.every((i) => !i.voided)).toBe(true);
  });

  it("[c50] cada ítem es EXACTAMENTE el `Movement` de E-27 (editable y readOnlyReason de soloLectura: cuenta o categoría archivada)", async () => {
    m = await buildWorld(p);
    const g = await nuevo(gasto({ occurredOn: "2026-11-10" }));
    const t = await nuevo(transferencia({ occurredOn: "2026-11-11" }));
    const i = await nuevo(ingreso({ occurredOn: "2026-11-12" }));
    // Estados que la API no produce sin saldo 0 / D = 0: aquí solo importa el archivo (como en c32 de F5-04b).
    await p.account.update({
      where: { id: m.cuentas.bancoBeto },
      data: { archivedAt: new Date() },
      select: { id: true },
    });
    await p.category.update({
      where: { id: m.categorias.mercado },
      data: { archivedAt: new Date() },
      select: { id: true },
    });
    const l = await listaOk();
    expect(ids(l)).toEqual([i.id, t.id, g.id]);
    for (const item of l.items) {
      const res = await leer(m.ana.sesion, item.id);
      expect(item, `ítem ${item.id} distinto de E-27`).toEqual(await cuerpo<MovJ>(res));
    }
    expect(l.items.find((x) => x.id === t.id)).toMatchObject({
      editable: false,
      readOnlyReason: "account_archived",
    });
    expect(l.items.find((x) => x.id === g.id)).toMatchObject({
      editable: false,
      readOnlyReason: "category_archived",
    });
    expect(l.items.find((x) => x.id === i.id)).toMatchObject({ editable: true });
  });

  it("[c50] una página se arma con UNA sola consulta (sin N+1), también con transferencias, categorías y anulados", async () => {
    m = await buildWorld(p);
    await nuevo(gasto({ occurredOn: "2026-11-10", subcategoryId: m.subcategorias.proteina }));
    await nuevo(transferencia({ occurredOn: "2026-11-11" }));
    const a = await nuevo(ingreso({ occurredOn: "2026-11-12" }));
    expect((await anular(m.ana.sesion, a.id, 1)).status).toBe(200);
    let consultas = 0;
    const conteo = (tx: object) =>
      new Proxy(tx, {
        get(objetivo, propiedad, receptor) {
          const v = Reflect.get(objetivo, propiedad, receptor) as unknown;
          if (propiedad === "$queryRaw" || propiedad === "$executeRaw") {
            return (...args: unknown[]) => {
              consultas += 1;
              return (v as (...a: unknown[]) => unknown).apply(objetivo, args);
            };
          }
          // Cualquier acceso a un modelo (`tx.movement.findMany`…) también es una consulta.
          if (
            v !== null &&
            typeof v === "object" &&
            typeof propiedad === "string" &&
            !propiedad.startsWith("$")
          ) {
            return new Proxy(v, {
              get(o, k, r) {
                const f = Reflect.get(o, k, r) as unknown;
                return typeof f === "function"
                  ? (...args: unknown[]) => {
                      consultas += 1;
                      return (f as (...a: unknown[]) => unknown).apply(o, args);
                    }
                  : f;
              },
            });
          }
          return v;
        },
      });
    const salida = await listarMovimientos(
      { profileId: m.ana.id, spaceId: m.X, rol: "owner" },
      { limit: 50, includeVoided: true },
      {
        ahora: () => AHORA_APP,
        withSpaceLock: (() => {
          throw new Error("la lista no escribe");
        }) as never,
        withSpaceRead: (id, fn) => withSpaceRead(id, (tx, s) => fn(conteo(tx) as typeof tx, s), p),
      },
    );
    expect(salida.items).toHaveLength(3);
    expect(consultas).toBe(1);
  });
});

// ───────────────────────────── c51 · cursor ─────────────────────────────

describe("F5-04c E-26 · cursor (c51)", () => {
  async function sieteMovimientos(): Promise<string[]> {
    m = await buildWorld(p);
    // Siete por la API, con fechas distintas y dos del mismo día; todas anteriores a «hoy».
    const fechas = [
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-03",
      "2026-11-05",
      "2026-11-07",
      "2026-11-09",
    ];
    for (const [k, f] of fechas.entries()) {
      await nuevo(gasto({ occurredOn: f, amount: `${k + 1}.00` }), k % 2 === 0 ? m.ana : m.beto);
    }
    return ordenSql(m.X);
  }

  it("A-6 [c51]: 7 movimientos y limit=3 → 3, 3 y 1, con nextCursor null al final; la unión es la lista completa, sin repetidos", async () => {
    const completa = await sieteMovimientos();
    expect(completa).toHaveLength(7);
    const p1 = await listaOk("limit=3");
    expect(p1.items).toHaveLength(3);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await listaOk(`limit=3&cursor=${p1.nextCursor}`);
    expect(p2.items).toHaveLength(3);
    expect(p2.nextCursor).not.toBeNull();
    const p3 = await listaOk(`limit=3&cursor=${p2.nextCursor}`);
    expect(p3.items).toHaveLength(1);
    expect(p3.nextCursor).toBeNull();
    const union = [...ids(p1), ...ids(p2), ...ids(p3)];
    expect(union).toEqual(completa);
    expect(new Set(union).size).toBe(7);
  });

  it("A-6 [c51]: con limit=1 sobre filas con la MISMA fecha y el MISMO created_at, el cursor desempata por id (sin saltos ni repetidos)", async () => {
    m = await buildWorld(p);
    const t = new Date("2026-11-19T12:00:00.000Z");
    // Por SQL (comentado arriba): cuatro con la misma fecha y el mismo created_at, ids elegidos.
    const cola = randomUUID().slice(24);
    const elegidos = ["00000000", "55555555", "aaaaaaaa", "ffffffff"].map(
      (x) => `${x}-0000-4000-8000-${cola}`,
    );
    for (const id of elegidos) {
      await insertar(m.X, m.ana, {
        id,
        cuenta: m.cuentas.nequiAna,
        fecha: "2026-11-15",
        creado: t,
      });
    }
    const otro = await insertar(m.X, m.ana, {
      cuenta: m.cuentas.nequiAna,
      fecha: "2026-11-15",
      creado: new Date("2026-11-19T11:00:00.000Z"),
    });
    const completa = await ordenSql(m.X);
    expect(completa).toEqual([...elegidos].reverse().concat(otro));
    const vistos: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i += 1) {
      const pagina: ListaJ = await listaOk(`limit=1${cursor ? `&cursor=${cursor}` : ""}`);
      vistos.push(...ids(pagina));
      cursor = pagina.nextCursor;
      if (cursor === null) break;
    }
    expect(vistos).toEqual(completa);
  });

  it("A-6 [c51]: el cursor de una página es la posición [occurred_on, created_at, id] del ÚLTIMO ítem devuelto", async () => {
    await sieteMovimientos();
    const p1 = await listaOk("limit=3");
    const ultimo = p1.items[2]!;
    const c = decodificarCursor(p1.nextCursor!);
    expect(c.id).toBe(ultimo.id);
    expect(c.occurredOn).toBe(ultimo.occurredOn);
    const fila = await p.movement.findUniqueOrThrow({ where: { id: ultimo.id } });
    expect(new Date(c.createdAt).getTime()).toBe(fila.createdAt.getTime());
  });

  it("A-6 [c51]: exactamente `limit` filas → nextCursor null (se leen limit + 1); una menos de lo que hay → hay cursor", async () => {
    await sieteMovimientos();
    const justo = await listaOk("limit=7");
    expect(justo.items).toHaveLength(7);
    expect(justo.nextCursor).toBeNull();
    const faltaUno = await listaOk("limit=6");
    expect(faltaUno.items).toHaveLength(6);
    expect(faltaUno.nextCursor).not.toBeNull();
    const pasado = await listaOk("limit=100");
    expect(pasado.items).toHaveLength(7);
    expect(pasado.nextCursor).toBeNull();
    // El tamaño por defecto es 50: 7 caben y no hay cursor.
    expect((await listaOk()).nextCursor).toBeNull();
  });

  it("A-6 / A-4 [c51]: si Beto registra uno con fecha de HOY por E-29 entre la página 1 y la 2, no aparece repetido ni desplaza a nadie", async () => {
    const completa = await sieteMovimientos();
    const p1 = await listaOk("limit=3");
    const nuevoHoy = await nuevo(gasto({ occurredOn: HOY, amount: "999.00" }), m.beto);
    const p2 = await listaOk(`limit=3&cursor=${p1.nextCursor}`);
    const p3 = await listaOk(`limit=3&cursor=${p2.nextCursor}`);
    expect(p3.nextCursor).toBeNull();
    const union = [...ids(p1), ...ids(p2), ...ids(p3)];
    expect(union).toEqual(completa);
    expect(union).not.toContain(nuevoHoy.id);
    // Una lista nueva sí lo trae, primero.
    const fresca = await listaOk();
    expect(fresca.items[0]!.id).toBe(nuevoHoy.id);
    expect(fresca.items).toHaveLength(8);
  });
});

// ───────────────────────────── c52 · validación ─────────────────────────────

describe("F5-04c E-26 · validación del cursor y del límite (c52)", () => {
  it("A-6 [c52]: limit 0, 101, abc, vacío, negativo o decimal → 400 invalid_request con field limit; nada escrito", async () => {
    m = await buildWorld(p);
    await nuevo(gasto());
    const antes = await huella(m.X);
    for (const malo of ["0", "101", "abc", "", "-1", "1.5", "1e1", "0050x"]) {
      const res = await lista(m.ana.sesion, `limit=${malo}`);
      expect(res.status, `limit=${malo}`).toBe(400);
      const j = await cuerpo<ProblemaJ>(res);
      expect(j.code).toBe("invalid_request");
      expect(j.errors?.map((e) => e.field)).toEqual(["limit"]);
    }
    for (const bueno of ["1", "50", "100"]) {
      expect((await lista(m.ana.sesion, `limit=${bueno}`)).status).toBe(200);
    }
    expect(await huella(m.X)).toBe(antes);
  });

  it("A-6 [c52]: cursor que no es base64url, que no es la tupla o con una fecha imposible → 400 invalid_cursor", async () => {
    m = await buildWorld(p);
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v), "utf8").toString("base64url");
    const uuid = randomUUID();
    const malos = [
      "no-es-base64url!!",
      "a/b+c=",
      Buffer.from("hola", "utf8").toString("base64url"),
      b64({ occurredOn: "2026-11-01" }),
      b64([1, 2, 3]),
      b64(["2026-11-01", "no-es-fecha", uuid]),
      b64(["2026-11-01", "2026-11-01T00:00:00.000Z", "no-es-uuid"]),
      b64(["2026-13-45", "2026-11-01T00:00:00.000Z", uuid]),
      b64(["2026-02-30", "2026-11-01T00:00:00.000Z", uuid]),
      "A".repeat(300),
    ];
    for (const cursor of malos) {
      const res = await lista(m.ana.sesion, `cursor=${cursor}`);
      expect(res.status, cursor.slice(0, 40)).toBe(400);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("invalid_cursor");
    }
    const vacio = await lista(m.ana.sesion, "cursor=");
    expect(vacio.status).toBe(400);
    expect((await cuerpo<ProblemaJ>(vacio)).code).toBe("invalid_cursor");
  });

  it("CT-01 / S-5 [c52]: un cursor armado con el id, la fecha y el created_at de un movimiento de Y solo cambia dónde empieza la página: nunca devuelve filas de Y", async () => {
    m = await buildWorld(p);
    const enX = [
      await nuevo(gasto({ occurredOn: "2026-11-03" })),
      await nuevo(gasto({ occurredOn: "2026-11-04" })),
      await nuevo(gasto({ occurredOn: "2026-11-05" })),
    ].map((x) => x.id);
    // Por SQL: la API de X no puede crear un movimiento en Y (comentado arriba).
    const deY = await insertar(m.Y, m.carla, {
      cuenta: m.cuentas.cajaCarla,
      fecha: "2026-11-04",
      creado: new Date("2026-11-04T23:00:00.000Z"),
    });
    const fila = await p.movement.findUniqueOrThrow({ where: { id: deY } });
    const cursor = codificarCursor({
      occurredOn: "2026-11-04",
      createdAt: fila.createdAt.toISOString(),
      id: deY,
    });
    const l = await listaOk(`cursor=${cursor}`);
    expect(ids(l).every((id) => enX.includes(id))).toBe(true);
    expect(ids(l)).not.toContain(deY);
    // Solo lo que va DESPUÉS de esa posición (más viejo): el del 2026-11-03, no los del 04 ni 05.
    expect(ids(l)).toEqual([enX[0]]);
    // Y en el filtro: el id de Y nunca sale.
    for (const consulta of [
      `accountId=${m.cuentas.cajaCarla}`,
      `categoryId=${m.categorias.hogar}`,
    ]) {
      expect(await listaOk(consulta)).toEqual({ items: [], nextCursor: null });
    }
  });
});

// ───────────────────────────── c53 · filtros ─────────────────────────────

describe("F5-04c E-26 · filtros (c53)", () => {
  type Mundillo = {
    /** Por nombre, lo que se creó. */
    m: Record<string, string>;
    /** Todo en el orden de la lista. */
    orden: string[];
  };
  /**
   * Siete movimientos (el 7 anulado) por la API:
   *  m1 gasto Ana (Nequi Ana), Mercado/Proteína, 2026-10-31      m5 transferencia Nequi Ana → Conjunta, 2026-11-12
   *  m2 gasto Beto (Bancolombia), Gatos, 2026-11-01              m6 reembolso Ana (Nequi Ana), Ropa, 2026-09-30
   *  m3 ingreso en Conjunta, 2026-11-05                           m7 gasto Beto (Bancolombia), Mercado/Aseo, 2026-11-03, ANULADO
   *  m4 transferencia Nequi Ana → Bancolombia Beto, 2026-11-10
   */
  async function armar(): Promise<Mundillo> {
    m = await buildWorld(p);
    const x: Record<string, string> = {};
    x.m1 = (
      await nuevo(gasto({ occurredOn: "2026-10-31", subcategoryId: m.subcategorias.proteina }))
    ).id;
    x.m2 = (
      await nuevo(
        gasto({
          accountId: m.cuentas.bancoBeto,
          categoryId: m.categorias.gatos,
          occurredOn: "2026-11-01",
        }),
        m.beto,
      )
    ).id;
    x.m3 = (await nuevo(ingreso({ occurredOn: "2026-11-05" }))).id;
    x.m4 = (await nuevo(transferencia({ occurredOn: "2026-11-10" }))).id;
    x.m5 = (
      await nuevo(transferencia({ toAccountId: m.cuentas.conjunta, occurredOn: "2026-11-12" }))
    ).id;
    x.m6 = (
      await nuevo({
        kind: "refund",
        amount: "40.00",
        accountId: m.cuentas.nequiAna,
        categoryId: m.categorias.ropa,
        occurredOn: "2026-09-30",
      })
    ).id;
    const siete = await nuevo(
      gasto({
        accountId: m.cuentas.bancoBeto,
        subcategoryId: m.subcategorias.aseo,
        occurredOn: "2026-11-03",
      }),
      m.beto,
    );
    x.m7 = siete.id;
    expect((await anular(m.beto.sesion, siete.id, 1)).status).toBe(200);
    return { m: x, orden: await ordenSql(m.X) };
  }
  /** Lo esperado: la lista completa, en su orden, filtrada a esos nombres. */
  const de = (u: Mundillo, ...nombres: string[]) =>
    u.orden.filter((id) => nombres.some((n) => u.m[n] === id));

  it("A-6 [c53]: from y to son mes (YYYY-MM) y INCLUSIVOS: el último día de `to` sale y el primero del mes siguiente, no", async () => {
    const u = await armar();
    expect(ids(await listaOk("to=2026-10"))).toEqual(de(u, "m1", "m6"));
    expect(ids(await listaOk("from=2026-11"))).toEqual(de(u, "m2", "m3", "m4", "m5", "m7"));
    expect(ids(await listaOk("from=2026-10&to=2026-10"))).toEqual(de(u, "m1"));
    expect(ids(await listaOk("from=2026-09&to=2026-09"))).toEqual(de(u, "m6"));
    expect(ids(await listaOk("from=2026-09&to=2026-11"))).toEqual(u.orden);
    expect(ids(await listaOk("from=2026-12"))).toEqual([]);
    // from = to = el mes de un movimiento del día 1 y de otro del último día de octubre
    expect(ids(await listaOk("from=2026-11&to=2026-11"))).toEqual(
      de(u, "m2", "m3", "m4", "m5", "m7"),
    );
  });

  it("A-6 / M-20 [c53]: accountId = movimientos que TOCAN la cuenta (también la transferencia que solo la recibió) y los anulados", async () => {
    const u = await armar();
    expect(ids(await listaOk(`accountId=${m.cuentas.conjunta}`))).toEqual(de(u, "m3", "m5"));
    expect(ids(await listaOk(`accountId=${m.cuentas.bancoBeto}`))).toEqual(de(u, "m2", "m4", "m7"));
    expect(ids(await listaOk(`accountId=${m.cuentas.nequiAna}`))).toEqual(
      de(u, "m1", "m4", "m5", "m6"),
    );
    expect(ids(await listaOk(`accountId=${m.cuentas.tarjetaBeto}`))).toEqual([]);
  });

  it("A-6 [c53]: categoryId y subcategoryId (igualdad con la columna)", async () => {
    const u = await armar();
    expect(ids(await listaOk(`categoryId=${m.categorias.mercado}`))).toEqual(de(u, "m1", "m7"));
    expect(ids(await listaOk(`categoryId=${m.categorias.gatos}`))).toEqual(de(u, "m2"));
    expect(ids(await listaOk(`subcategoryId=${m.subcategorias.proteina}`))).toEqual(de(u, "m1"));
    expect(ids(await listaOk(`subcategoryId=${m.subcategorias.aseo}`))).toEqual(de(u, "m7"));
    expect(
      ids(
        await listaOk(`categoryId=${m.categorias.mercado}&subcategoryId=${m.subcategorias.aseo}`),
      ),
    ).toEqual(de(u, "m7"));
    expect(
      ids(await listaOk(`categoryId=${m.categorias.gatos}&subcategoryId=${m.subcategorias.aseo}`)),
    ).toEqual([]);
  });

  it("EN-28.6 [c53]: holder = movimientos que tocan alguna cuenta de ese titular; la transferencia Ana → Beto sale con los dos; shared trae solo lo que toca cuentas compartidas", async () => {
    const u = await armar();
    expect(ids(await listaOk(`holder=${m.ana.id}`))).toEqual(de(u, "m1", "m4", "m5", "m6"));
    expect(ids(await listaOk(`holder=${m.beto.id}`))).toEqual(de(u, "m2", "m4", "m7"));
    expect(ids(await listaOk("holder=shared"))).toEqual(de(u, "m3", "m5"));
    // La transferencia Ana → Beto está en los dos; la de Ana → Conjunta, en Ana y en shared.
    expect(ids(await listaOk(`holder=${m.ana.id}`))).toContain(u.m.m4);
    expect(ids(await listaOk(`holder=${m.beto.id}`))).toContain(u.m.m4);
    expect(ids(await listaOk(`holder=${m.beto.id}`))).not.toContain(u.m.m5);
    // Una cuenta con dos movimientos que la tocan por las dos patas no duplica la fila.
    expect(new Set(ids(await listaOk(`holder=${m.ana.id}`))).size).toBe(4);
  });

  it("A-6 [c53]: kind repetido (IN), uno solo, y combinaciones; includeVoided=false", async () => {
    const u = await armar();
    expect(ids(await listaOk("kind=expense&kind=refund"))).toEqual(de(u, "m1", "m2", "m6", "m7"));
    expect(ids(await listaOk("kind=transfer"))).toEqual(de(u, "m4", "m5"));
    expect(ids(await listaOk("kind=income"))).toEqual(de(u, "m3"));
    expect(ids(await listaOk("kind=income&kind=transfer&kind=refund"))).toEqual(
      de(u, "m3", "m4", "m5", "m6"),
    );
    expect(ids(await listaOk("kind=balance_adjustment&kind=closing_adjustment"))).toEqual([]);
    expect(ids(await listaOk("includeVoided=false"))).toEqual(
      u.orden.filter((id) => id !== u.m.m7),
    );
    // Uno combinado de verdad: titular + tipo + periodo + sin anulados.
    expect(
      ids(
        await listaOk(
          `holder=${m.ana.id}&kind=expense&from=2026-10&to=2026-10&includeVoided=false`,
        ),
      ),
    ).toEqual(de(u, "m1"));
    expect(
      ids(await listaOk(`accountId=${m.cuentas.bancoBeto}&from=2026-11&includeVoided=false`)),
    ).toEqual(de(u, "m2", "m4"));
    // Filtros y paginación juntos: la página sigue el MISMO filtro.
    const p1 = await listaOk(`holder=${m.ana.id}&limit=2`);
    const p2 = await listaOk(`holder=${m.ana.id}&limit=2&cursor=${p1.nextCursor}`);
    expect([...ids(p1), ...ids(p2)]).toEqual(de(u, "m1", "m4", "m5", "m6"));
    expect(p2.nextCursor).toBeNull();
  });

  it("S-5 [c53]: un UUID de Y y uno inventado en CADA filtro → 200 con lista vacía (nunca 404 ni filas de Y)", async () => {
    await armar();
    const ajenos: Record<string, string[]> = {
      accountId: [m.cuentas.cajaCarla, randomUUID()],
      categoryId: [m.categorias.hogar, randomUUID()],
      subcategoryId: [m.subcategorias.luz, randomUUID()],
      holder: [m.carla.id, randomUUID()],
    };
    for (const [filtro, valores] of Object.entries(ajenos)) {
      for (const v of valores) {
        const res = await lista(m.ana.sesion, `${filtro}=${v}`);
        expect(res.status, `${filtro}=${v}`).toBe(200);
        expect(await cuerpo<ListaJ>(res)).toEqual({ items: [], nextCursor: null });
      }
    }
  });

  it("A-8 [c53]: toda consulta con forma mala → 400 invalid_request con el `field` del parámetro; nada escrito", async () => {
    await armar();
    const antes = await huella(m.X);
    const malos: [string, string][] = [
      ["from=2026-13", "from"],
      ["from=2026-00", "from"],
      ["from=2026-1", "from"],
      ["from=0000-01", "from"],
      ["to=0000-12", "to"],
      ["to=9999-12", "to"],
      ["from=2026-11-01", "from"],
      ["from=nov", "from"],
      ["to=abc", "to"],
      ["to=2026-11-31", "to"],
      ["from=2026-11&to=2026-10", "from"],
      ["accountId=no-es-uuid", "accountId"],
      ["categoryId=123", "categoryId"],
      ["subcategoryId=x", "subcategoryId"],
      ["holder=otro", "holder"],
      ["holder=", "holder"],
      ["kind=expense&kind=desconocido", "kind"],
      ["kind=", "kind"],
      ["includeVoided=yes", "includeVoided"],
      ["includeVoided=TRUE", "includeVoided"],
      ["includeVoided=", "includeVoided"],
      ["foo=1", "foo"],
      ["from=2026-10&from=2026-11", "from"],
      ["accountId=" + randomUUID() + "&accountId=" + randomUUID(), "accountId"],
      ["limit=3&limit=4", "limit"],
      ["includeVoided=true&includeVoided=false", "includeVoided"],
    ];
    for (const [consulta, campo] of malos) {
      const res = await lista(m.ana.sesion, consulta);
      expect(res.status, consulta).toBe(400);
      const j = await cuerpo<ProblemaJ>(res);
      expect(j.code, consulta).toBe("invalid_request");
      expect(
        j.errors?.map((e) => e.field),
        consulta,
      ).toContain(campo);
    }
    expect(await huella(m.X)).toBe(antes);
  });

  it("A-8 [c53]: from > to → 400 con field from y rule from_after_to; un parámetro desconocido o repetido → rule unrecognized_keys", async () => {
    await armar();
    const r1 = await cuerpo<ProblemaJ>(await lista(m.ana.sesion, "from=2026-11&to=2026-10"));
    expect(r1.errors).toEqual([{ field: "from", rule: "from_after_to" }]);
    const r2 = await cuerpo<ProblemaJ>(await lista(m.ana.sesion, "foo=1"));
    expect(r2.errors).toEqual([{ field: "foo", rule: "unrecognized_keys" }]);
    const r3 = await cuerpo<ProblemaJ>(await lista(m.ana.sesion, "to=2026-10&to=2026-11"));
    expect(r3.errors).toEqual([{ field: "to", rule: "unrecognized_keys" }]);
    // Los extremos válidos del año (0001 y 9998) pasan; `from=9999-12` también se rechaza (mismo rango que `to`, por simplicidad).
    for (const ok of ["from=0001-01", "to=9998-12", "from=0001-01&to=9998-12"]) {
      expect((await lista(m.ana.sesion, ok)).status, ok).toBe(200);
    }
    expect((await lista(m.ana.sesion, "from=9999-12")).status).toBe(400);
    // from = to NO es un error.
    expect((await lista(m.ana.sesion, "from=2026-10&to=2026-10")).status).toBe(200);
  });
});

// ───────────────────────────── c59 · la fila de E-26 ─────────────────────────────

const registro = RUTAS as unknown as Record<
  string,
  (DefinicionRuta & { query?: unknown }) | undefined
>;

describe("F5-04c T-3 de E-26 (c59)", () => {
  it("T-3 [c59]: E-26 está en el registro (GET, ruta, perfil member, `query`, errores propios, salida 200) y maxDuration es 25", () => {
    expect(registro["E-26"]).toMatchObject({
      id: "E-26",
      method: "GET",
      path: "/api/v1/spaces/:spaceId/movements",
      access: "member",
    });
    expect([...(registro["E-26"]?.errors ?? [])].sort()).toEqual([
      "invalid_cursor",
      "invalid_request",
    ]);
    expect(Object.keys(registro["E-26"]?.output ?? {})).toEqual(["200"]);
    expect(registro["E-26"]?.input).toBeUndefined();
    expect(registro["E-26"]?.query).toBeDefined();
    expect(Object.keys(registro["E-26"]?.example.query ?? {}).length).toBeGreaterThan(0);
    expect(R.movimientos.maxDuration).toBe(25);
  });

  it("T-3 [c59]: openapi.json publica E-26 con sus parámetros `in: query` (kind con style form y explode true)", () => {
    const doc = JSON.parse(readFileSync("openapi.json", "utf8")) as {
      paths: Record<
        string,
        Record<
          string,
          {
            operationId?: string;
            parameters?: {
              name: string;
              in: string;
              required?: boolean;
              style?: string;
              explode?: boolean;
            }[];
          }
        >
      >;
    };
    const op = doc.paths["/api/v1/spaces/{spaceId}/movements"]?.get;
    expect(op?.operationId).toBe("E-26");
    const query = (op?.parameters ?? []).filter((x) => x.in === "query");
    expect(query.map((x) => x.name).sort()).toEqual(
      [
        "accountId",
        "categoryId",
        "cursor",
        "from",
        "holder",
        "includeVoided",
        "kind",
        "limit",
        "subcategoryId",
        "to",
      ].sort(),
    );
    expect(query.every((x) => x.required !== true)).toBe(true);
    expect(query.find((x) => x.name === "kind")).toMatchObject({ style: "form", explode: true });
  });

  it("T-3 [c59]: An 401, SE 404 y Ot 404 (cuerpo canónico) aunque la consulta sea inválida; Pr y Co pasan con el cuerpo exacto; no escriben", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    for (const consulta of ["", "limit=0&foo=1&from=2027-01&to=2026-01&cursor=zzz"]) {
      const res = await lista(null, consulta);
      expect(res.status, consulta).toBe(401);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("unauthenticated");
      for (const intruso of [m.dani.sesion, m.carla.sesion]) {
        const r = await lista(intruso, consulta);
        expect(r.status, consulta).toBe(404);
        expect(await r.text()).toBe(CUERPO_404);
      }
    }
    for (const quien of [m.ana, m.beto]) {
      const res = await lista(quien.sesion);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('{"items":[],"nextCursor":null}');
    }
    expect(await huella(m.X)).toBe(antes);
  });

  it("T-3 [c59]: un spaceId mal formado o inventado da el mismo 404 canónico", async () => {
    m = await buildWorld(p);
    for (const malo of ["no-es-uuid", randomUUID()]) {
      const res = await lista(m.ana.sesion, "", malo);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe(CUERPO_404);
    }
  });
});
