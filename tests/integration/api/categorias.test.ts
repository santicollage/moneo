/**
 * F5-03 · E-32 a E-40 (categorías y subcategorías), la semilla de E-11 y D(c, actual) por su route.ts de
 * verdad (manejar + withPolicy + servicio + repositorio + locks) contra Postgres real como `moneo_app`.
 * Casos aprobados por el autor el 2026-12-03 (`Claude outputs/F5-03/casos.md`, sin cambiar ningún número);
 * el título de cada prueba empieza por su origen (RN-21, RN-22, M-9…) y lleva el número de caso: `[c12]`.
 * Los casos U (dominio) viven en `src/domain/categorias` y `src/domain/plan`; el caso 28 (atomicidad de la
 * semilla), en `categorias-atomicidad.test.ts`; el 34, en `cuentas.test.ts`; el 35, en `refresco.test.ts`.
 *
 * Asignaciones y gastos (E-42 es de F5-05 y E-29 de F5-04) se insertan POR SQL como `moneo_app`
 * (`asignacion()` y `movimiento()` de `_mundo.ts`). El reloj de la app queda en 2026-11-15 (≤ hoy real:
 * los CHECK `allocation_not_future` y de movimientos usan el `now()` de la base): periodo actual =
 * noviembre de 2026, anterior = octubre.
 * La sesión es un doble (`fijarVerificador`); la membresía, el bloqueo y los índices son reales.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { withSpaceRead } from "@/server/shared/db/locks";
import { CUERPO_404 } from "@/server/shared/http/problem";
import { fijarReloj } from "@/server/shared/reloj";
import { SEMILLA } from "@/domain/categorias";
import { disponible } from "@/domain/plan/disponible";
import { disponibleCategoria } from "@/server/plan/plan.repo";
import { RUTAS, SUJETOS, type DefinicionRuta, type Sujeto } from "@/contracts/shared/routes";
import {
  asignacion,
  buildWorld,
  clientePrueba,
  fijarSaldo,
  movimiento,
  nuevaPersona,
  URL_APP,
  type Mundo,
  type Persona,
} from "./_mundo";
import { carrera, conQuien } from "./_carrera";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");

const OCT = "2026-10-01";
const NOV = "2026-11-01";
const DIC = "2026-12-01";
const AHORA_APP = new Date("2026-11-15T17:00:00.000Z");

type Args = { params?: Promise<Record<string, string>> };
type Ruta = (peticion: Request, args?: Args) => Promise<Response>;
type Rutas = {
  lista: { GET: Ruta; POST: Ruta; maxDuration: number };
  una: { PATCH: Ruta; maxDuration: number };
  archivar: { POST: Ruta; maxDuration: number };
  desarchivar: { POST: Ruta; maxDuration: number };
  subs: { POST: Ruta; maxDuration: number };
  sub: { PATCH: Ruta; maxDuration: number };
  subArchivar: { POST: Ruta; maxDuration: number };
  subDesarchivar: { POST: Ruta; maxDuration: number };
};
let R: Rutas;
let E11: Ruta;
let p: PrismaClient;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", URL_APP);
  vi.stubEnv("APP_ORIGIN", ORIGEN);
  vi.stubEnv("RATE_LIMIT_HASH_KEY", LLAVE);
  vi.stubEnv("SUPABASE_URL", "http://supa.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", CLAVE_PUBLICA);
  const base = "@/app/api/v1/spaces/[spaceId]";
  R = {
    lista: await import(`${base}/categories/route`),
    una: await import(`${base}/categories/[categoryId]/route`),
    archivar: await import(`${base}/categories/[categoryId]/archive/route`),
    desarchivar: await import(`${base}/categories/[categoryId]/unarchive/route`),
    subs: await import(`${base}/categories/[categoryId]/subcategories/route`),
    sub: await import(`${base}/subcategories/[subcategoryId]/route`),
    subArchivar: await import(`${base}/subcategories/[subcategoryId]/archive/route`),
    subDesarchivar: await import(`${base}/subcategories/[subcategoryId]/unarchive/route`),
  };
  E11 = (await import("@/app/api/v1/spaces/route")).POST;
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

type SubJ = { id: string; name: string; archived: boolean; version: number };
type CatJ = {
  id: string;
  name: string;
  group: string;
  archived: boolean;
  version: number;
  subcategories: SubJ[];
  returnedToUnassigned?: string;
};
type ProblemaJ = {
  code: string;
  status: number;
  archivedId?: string;
  field?: string;
  errors?: { field: string; rule: string }[];
};
const cuerpo = async <T>(res: Response) => (await res.json()) as T;

function llamar(
  s: Quien,
  handler: Ruta,
  metodo: "GET" | "POST" | "PATCH",
  ruta: string,
  params: Record<string, string>,
  datos?: unknown,
) {
  como(s);
  return handler(
    new Request(`${ORIGEN}${ruta}`, {
      method: metodo,
      headers: metodo === "GET" ? {} : { origin: ORIGEN, "content-type": "application/json" },
      body: datos === undefined ? undefined : JSON.stringify(datos),
    }),
    { params: Promise.resolve(params) },
  );
}

const B = (X: string) => `/api/v1/spaces/${X}`;
const listar = (s: Quien, X: string) =>
  llamar(s, R.lista.GET, "GET", `${B(X)}/categories`, { spaceId: X });
const crearCat = (s: Quien, X: string, d: unknown) =>
  llamar(s, R.lista.POST, "POST", `${B(X)}/categories`, { spaceId: X }, d);
const editarCat = (s: Quien, X: string, id: string, d: unknown) =>
  llamar(s, R.una.PATCH, "PATCH", `${B(X)}/categories/${id}`, { spaceId: X, categoryId: id }, d);
const archivarCat = (s: Quien, X: string, id: string, d: unknown) =>
  llamar(
    s,
    R.archivar.POST,
    "POST",
    `${B(X)}/categories/${id}/archive`,
    { spaceId: X, categoryId: id },
    d,
  );
const desarchivarCat = (s: Quien, X: string, id: string, d: unknown) =>
  llamar(
    s,
    R.desarchivar.POST,
    "POST",
    `${B(X)}/categories/${id}/unarchive`,
    { spaceId: X, categoryId: id },
    d,
  );
const crearSub = (s: Quien, X: string, catId: string, d: unknown) =>
  llamar(
    s,
    R.subs.POST,
    "POST",
    `${B(X)}/categories/${catId}/subcategories`,
    { spaceId: X, categoryId: catId },
    d,
  );
const renombrarSub = (s: Quien, X: string, id: string, d: unknown) =>
  llamar(
    s,
    R.sub.PATCH,
    "PATCH",
    `${B(X)}/subcategories/${id}`,
    { spaceId: X, subcategoryId: id },
    d,
  );
const archivarSub = (s: Quien, X: string, id: string, d: unknown) =>
  llamar(
    s,
    R.subArchivar.POST,
    "POST",
    `${B(X)}/subcategories/${id}/archive`,
    { spaceId: X, subcategoryId: id },
    d,
  );
const desarchivarSub = (s: Quien, X: string, id: string, d: unknown) =>
  llamar(
    s,
    R.subDesarchivar.POST,
    "POST",
    `${B(X)}/subcategories/${id}/unarchive`,
    { spaceId: X, subcategoryId: id },
    d,
  );

const centavos = (pesos: number) => BigInt(Math.round(pesos * 100));
const enJson = (v: unknown) =>
  JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x));

/** Todo lo que una escritura podría tocar en el espacio, para comprobar «no cambió nada». */
async function huella(spaceId: string): Promise<string> {
  const categorias = await p.category.findMany({ where: { spaceId }, orderBy: { id: "asc" } });
  const subs = await p.subcategory.findMany({ where: { spaceId }, orderBy: { id: "asc" } });
  const asignaciones = await p.allocation.findMany({ where: { spaceId }, orderBy: { id: "asc" } });
  const movimientos = await p.movement.findMany({ where: { spaceId }, orderBy: { id: "asc" } });
  const auditoria = await p.auditEvent.count({ where: { spaceId } });
  return enJson({ categorias, subs, asignaciones, movimientos, auditoria });
}

/**
 * Referencia del caso 12: PA y D calculados con SQL escrito AQUÍ (no con `disponibleCategoria`), para
 * que un error de la función no se valide a sí mismo. PA = E − Σ A(≤ p) de todo el espacio (RN-05.1:
 * PA + ΣD = E − ΣG); D = Σ A(c, ≤ p) − Σ(gastos − reembolsos) de c con fecha < primer día de p + 1,
 * sin anulados ni cuentas borradas.
 */
async function referencia(
  spaceId: string,
  categoryId: string,
  periodo: string,
  siguiente: string,
): Promise<{ PA: bigint; D: bigint }> {
  const [d] = await p.$queryRaw<{ asignado: bigint; gastado: bigint }[]>`
    SELECT
      (SELECT COALESCE(SUM(a.amount_cents), 0) FROM allocation a
        WHERE a.space_id = ${spaceId}::uuid AND a.category_id = ${categoryId}::uuid
          AND a.period <= ${periodo}::date)::bigint AS asignado,
      (SELECT COALESCE(SUM(CASE WHEN m.kind = 'expense' THEN m.amount_cents ELSE -m.amount_cents END), 0)
         FROM movement m
        WHERE m.space_id = ${spaceId}::uuid AND m.category_id = ${categoryId}::uuid
          AND m.kind IN ('expense', 'refund') AND m.voided_at IS NULL
          AND m.occurred_on < ${siguiente}::date
          AND m.account_id IN (SELECT id FROM account WHERE deleted_at IS NULL))::bigint AS gastado`;
  const [pa] = await p.$queryRaw<{ entrada: bigint; asignado: bigint }[]>`
    SELECT
      ((SELECT COALESCE(SUM(opening_balance_cents), 0) FROM account
         WHERE space_id = ${spaceId}::uuid AND deleted_at IS NULL)
       + (SELECT COALESCE(SUM(amount_cents), 0) FROM movement
           WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL AND kind = 'income'))::bigint AS entrada,
      (SELECT COALESCE(SUM(amount_cents), 0) FROM allocation
        WHERE space_id = ${spaceId}::uuid AND period <= ${periodo}::date)::bigint AS asignado`;
  return { PA: pa!.entrada - pa!.asignado, D: d!.asignado - d!.gastado };
}

let m: Mundo;

/** Historia del caso 12: Gatos con A(oct) 100, G(oct) 30 → D(nov) 70; la entrada de 100 deja PA en 0. */
async function historiaDel12(mundo: Mundo, gatos: string, entrada = 100, asignado = 100) {
  await fijarSaldo(p, mundo.X, mundo.ana, mundo.cuentas.nequiAna, centavos(entrada));
  await asignacion(p, mundo.X, mundo.ana, gatos, OCT, centavos(asignado));
  await movimiento(p, mundo.X, mundo.ana, {
    kind: "expense",
    cuenta: mundo.cuentas.nequiAna,
    monto: centavos(30),
    fecha: "2026-10-10",
    categoria: gatos,
  });
}

// ───────────────────────────── 1. nombre y validación (M-9, RN-22) ─────────────────────────────

describe("F5-03 nombre y validación · M-9, RN-22", () => {
  it("M-9 contra la base [c2]: «ÁRBOL Ñandú», «Éxito» y la subcategoría «Útiles» pasan el CHECK name_key_normalized (si JS y Postgres no coinciden, 500)", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    for (const [nombre, clave] of [
      ["ÁRBOL Ñandú", "árbol ñandú"],
      ["Éxito", "éxito"],
    ] as const) {
      const res = await crearCat(ana, m.X, { name: nombre, group: "wants" });
      expect(res.status, nombre).toBe(201);
      const fila = await p.category.findUniqueOrThrow({
        where: { id: (await cuerpo<CatJ>(res)).id },
      });
      expect(fila.nameKey).toBe(clave);
    }
    const sub = await crearSub(ana, m.X, m.categorias.mercado, { name: "Útiles" });
    expect(sub.status).toBe(201);
    const fila = await p.subcategory.findUniqueOrThrow({
      where: { id: (await cuerpo<SubJ>(sub)).id },
    });
    expect(fila.nameKey).toBe("útiles");
  });

  const NOMBRES_MALOS: [string, string][] = [
    ["vacío", ""],
    ["solo espacios", "   "],
    ["41 caracteres", "a".repeat(41)],
    ["con un carácter de control", "Sal\u0000ud"],
    ["con un salto de línea", "Sal\nud"],
    ["con un tabulador", "Sal\tud"],
  ];

  it.each(NOMBRES_MALOS)(
    "Validación [c3]: nombre %s → 400 invalid_request y no se crea ni se cambia nada (categoría y subcategoría)",
    async (_, nombre) => {
      m = await buildWorld(p);
      const ana = m.ana.sesion;
      const antes = await huella(m.X);
      const intentos = [
        await crearCat(ana, m.X, { name: nombre, group: "needs" }),
        await editarCat(ana, m.X, m.categorias.gatos, { name: nombre, version: 1 }),
        await crearSub(ana, m.X, m.categorias.mercado, { name: nombre }),
        await renombrarSub(ana, m.X, m.subcategorias.aseo, { name: nombre, version: 1 }),
      ];
      for (const res of intentos) {
        expect(res.status).toBe(400);
        expect((await cuerpo<ProblemaJ>(res)).code).toBe("invalid_request");
      }
      expect(await huella(m.X)).toBe(antes);
    },
  );

  it("Validación [c3]: el borde de 40 caracteres SÍ pasa (también con espacios a los lados, que se recortan antes de medir)", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const justo = "a".repeat(40);
    const cat = await crearCat(ana, m.X, { name: `  ${justo}  `, group: "needs" });
    expect(cat.status).toBe(201);
    expect((await cuerpo<CatJ>(cat)).name).toBe(justo);
    const sub = await crearSub(ana, m.X, m.categorias.mercado, { name: "b".repeat(40) });
    expect(sub.status).toBe(201);
    const ren = await editarCat(ana, m.X, m.categorias.gatos, { name: "c".repeat(40), version: 1 });
    expect(ren.status).toBe(200);
    const renSub = await renombrarSub(ana, m.X, m.subcategorias.aseo, {
      name: "d".repeat(40),
      version: 1,
    });
    expect(renSub.status).toBe(200);
  });

  it("Validación [c3]: grupo desconocido y campos extra (archived, spaceId, version en crear) → 400 y no crean nada", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const antes = await huella(m.X);
    const malos: unknown[] = [
      { name: "Salud", group: "groceries" },
      { name: "Salud" },
      { name: "Salud", group: "needs", archived: true },
      { name: "Salud", group: "needs", spaceId: m.Y },
      { name: "Salud", group: "needs", version: 1 },
    ];
    for (const d of malos) {
      const res = await crearCat(ana, m.X, d);
      expect(res.status, enJson(d)).toBe(400);
    }
    for (const d of [
      { name: "Frutas", archived: true },
      { name: "Frutas", version: 1 },
      { name: "Frutas", categoryId: m.categorias.gatos },
    ]) {
      expect((await crearSub(ana, m.X, m.categorias.mercado, d)).status, enJson(d)).toBe(400);
    }
    expect(
      (await editarCat(ana, m.X, m.categorias.gatos, { group: "groceries", version: 1 })).status,
    ).toBe(400);
    expect(
      (
        await renombrarSub(ana, m.X, m.subcategorias.aseo, {
          name: "x",
          version: 1,
          archived: true,
        })
      ).status,
    ).toBe(400);
    expect(await huella(m.X)).toBe(antes);
  });
});

// ───────────────────────────── 2. categorías (E-32, E-33, E-34) ─────────────────────────────

describe("F5-03 categorías · E-32, E-33, E-34", () => {
  it("UC-18 [c4]: Ana crea «Salud» en needs → 201 con { id, name, group, archived: false, version: 1, subcategories: [] }, created_by Ana y una fila de audit_event (category, create)", async () => {
    m = await buildWorld(p);
    const res = await crearCat(m.ana.sesion, m.X, { name: "  Salud ", group: "needs" });
    expect(res.status).toBe(201);
    const j = await cuerpo<CatJ>(res);
    expect(j).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      name: "Salud",
      group: "needs",
      archived: false,
      version: 1,
      subcategories: [],
    });
    const fila = await p.category.findUniqueOrThrow({ where: { id: j.id } });
    expect([fila.createdById, fila.updatedById, fila.spaceId]).toEqual([m.ana.id, m.ana.id, m.X]);
    const eventos = await p.auditEvent.findMany({ where: { spaceId: m.X, entityId: j.id } });
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({ entity: "category", action: "create", actorId: m.ana.id });
  });

  it("RN-22 [c5]: con «Mercado» activa, crear «mercado » → 409 name_taken SIN archivedId; con «Ropa» archivada, crear «ROPA» → 409 name_taken con archivedId = id de Ropa", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const activa = await crearCat(ana, m.X, { name: "mercado ", group: "needs" });
    expect(activa.status).toBe(409);
    const ja = await cuerpo<ProblemaJ>(activa);
    expect(ja.code).toBe("name_taken");
    expect("archivedId" in ja).toBe(false);

    expect((await archivarCat(ana, m.X, m.categorias.ropa, { version: 1 })).status).toBe(200);
    const antes = await huella(m.X);
    const archivada = await crearCat(ana, m.X, { name: "ROPA", group: "wants" });
    expect(archivada.status).toBe(409);
    const jb = await cuerpo<ProblemaJ>(archivada);
    expect(jb.code).toBe("name_taken");
    expect(jb.archivedId).toBe(m.categorias.ropa);
    expect(await huella(m.X)).toBe(antes);
  });

  it("RN-22 renombrar [c6]: Gatos a «MERCADO» → 409 name_taken; Mercado a «MERCADO» (misma clave, su propia fila) → 200, name «MERCADO» y version + 1", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const choque = await editarCat(ana, m.X, m.categorias.gatos, { name: "MERCADO", version: 1 });
    expect(choque.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(choque)).code).toBe("name_taken");
    expect(
      (await p.category.findUniqueOrThrow({ where: { id: m.categorias.gatos } })).version,
    ).toBe(1);

    const propia = await editarCat(ana, m.X, m.categorias.mercado, { name: "MERCADO", version: 1 });
    expect(propia.status).toBe(200);
    const j = await cuerpo<CatJ>(propia);
    expect([j.name, j.version, j.id]).toEqual(["MERCADO", 2, m.categorias.mercado]);
    expect(j.subcategories.map((s) => s.name).sort()).toEqual(["Aseo", "Proteína"]);
    const evento = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.X, entityId: m.categorias.mercado, action: "update" },
    });
    expect(evento.changes).toMatchObject({ name: ["Mercado", "MERCADO"] });
  });

  it("RN-22 mover de grupo [c7]: con gastos de Motos en octubre, moverla a needs → 200; el gasto por grupo de octubre (join a category.group) los muestra en needs y ninguna fila de movement cambia", async () => {
    m = await buildWorld(p);
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(500));
    await movimiento(p, m.X, m.ana, {
      kind: "expense",
      cuenta: m.cuentas.nequiAna,
      monto: centavos(40),
      fecha: "2026-10-12",
      categoria: m.categorias.motos,
    });
    const porGrupo = async () =>
      Object.fromEntries(
        (
          await p.$queryRaw<{ grupo: string; total: bigint }[]>`
            SELECT c."group"::text AS grupo, SUM(mv.amount_cents)::bigint AS total
              FROM movement mv JOIN category c ON c.id = mv.category_id
             WHERE mv.space_id = ${m.X}::uuid AND mv.kind = 'expense' AND mv.voided_at IS NULL
               AND mv.occurred_on >= '2026-10-01'::date AND mv.occurred_on < '2026-11-01'::date
             GROUP BY c."group"`
        ).map((f) => [f.grupo, f.total]),
      );
    expect(await porGrupo()).toEqual({ wants: centavos(40) });
    const movsAntes = enJson(
      await p.movement.findMany({ where: { spaceId: m.X }, orderBy: { id: "asc" } }),
    );

    const res = await editarCat(m.ana.sesion, m.X, m.categorias.motos, {
      group: "needs",
      version: 1,
    });
    expect(res.status).toBe(200);
    expect((await cuerpo<CatJ>(res)).group).toBe("needs");
    expect(await porGrupo()).toEqual({ needs: centavos(40) });
    expect(
      enJson(await p.movement.findMany({ where: { spaceId: m.X }, orderBy: { id: "asc" } })),
    ).toBe(movsAntes);
  });

  it("A-3 [c8]: E-34 con version vieja → 409 version_conflict y no cambia nada; PATCH sin name ni group → 400", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    expect(
      (await editarCat(ana, m.X, m.categorias.gatos, { name: "Felinos", version: 1 })).status,
    ).toBe(200);
    const antes = await huella(m.X);
    const vieja = await editarCat(ana, m.X, m.categorias.gatos, { name: "Otros", version: 1 });
    expect(vieja.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(vieja)).code).toBe("version_conflict");
    const vacio = await editarCat(ana, m.X, m.categorias.gatos, { version: 2 });
    expect(vacio.status).toBe(400);
    expect((await cuerpo<ProblemaJ>(vacio)).code).toBe("invalid_request");
    expect(await huella(m.X)).toBe(antes);
  });

  it("RN-21 [c9]: renombrar o mover de grupo una categoría archivada → 409 resource_archived", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    expect((await archivarCat(ana, m.X, m.categorias.ropa, { version: 1 })).status).toBe(200);
    const antes = await huella(m.X);
    for (const d of [
      { name: "Vestido", version: 2 },
      { group: "needs", version: 2 },
      { name: "Vestido", group: "needs", version: 2 },
    ]) {
      const res = await editarCat(ana, m.X, m.categorias.ropa, d);
      expect(res.status, enJson(d)).toBe(409);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("resource_archived");
    }
    expect(await huella(m.X)).toBe(antes);
  });

  it("E-32 [c10]: devuelve activas y archivadas (marcadas) con sus subcategorías activas y archivadas; orden: grupo fijo (needs, wants, savings, investment) y luego name_key; subcategorías por name_key", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    // Creadas en desorden a propósito: el orden del listado no puede ser el de inserción.
    for (const [name, group] of [
      ["Bolsa", "investment"],
      ["Meta", "savings"],
      ["Zeta", "needs"],
    ]) {
      expect((await crearCat(ana, m.X, { name, group })).status).toBe(201);
    }
    expect((await archivarCat(ana, m.X, m.categorias.ropa, { version: 1 })).status).toBe(200);
    expect((await archivarSub(ana, m.X, m.subcategorias.aseo, { version: 1 })).status).toBe(200);

    const res = await listar(ana, m.X);
    expect(res.status).toBe(200);
    const { categories } = await cuerpo<{ categories: CatJ[] }>(res);
    expect(categories.map((c) => [c.group, c.name, c.archived])).toEqual([
      ["needs", "Gatos", false],
      ["needs", "Mercado", false],
      ["needs", "Zeta", false],
      ["wants", "Motos", false],
      ["wants", "Ropa", true],
      ["savings", "Meta", false],
      ["investment", "Bolsa", false],
    ]);
    const mercado = categories.find((c) => c.name === "Mercado")!;
    expect(mercado.subcategories.map((s) => [s.name, s.archived])).toEqual([
      ["Aseo", true],
      ["Proteína", false],
    ]);
    expect(categories.find((c) => c.name === "Gatos")!.subcategories).toEqual([]);
    // Solo las del espacio de la ruta.
    expect(categories.some((c) => c.name === "Hogar")).toBe(false);
  });
});

// ───────────────────────────── 3. archivar y desarchivar (E-35, E-36) ─────────────────────────────

describe("F5-03 archivar y desarchivar categorías · E-35, E-36 · RN-21", () => {
  it("RN-21 D > 0 [c12]: Gatos con A(oct) 100 y G(oct) 30 → D(nov) 70 y PA 0; archivar → 200 archived true y returnedToUnassigned «70.00»; una asignación de noviembre con −70; PA = 70 y D = 0 por el SQL de referencia; auditoría category/archive y allocation/create [null, «-7000»]", async () => {
    m = await buildWorld(p);
    const gatos = m.categorias.gatos;
    await historiaDel12(m, gatos);
    expect(await referencia(m.X, gatos, NOV, DIC)).toEqual({ PA: 0n, D: centavos(70) });

    const res = await archivarCat(m.ana.sesion, m.X, gatos, { version: 1 });
    expect(res.status).toBe(200);
    const j = await cuerpo<CatJ>(res);
    expect([j.id, j.archived, j.version, j.returnedToUnassigned]).toEqual([
      gatos,
      true,
      2,
      "70.00",
    ]);

    const celdas = await p.allocation.findMany({
      where: { categoryId: gatos, period: new Date(`${NOV}T00:00:00.000Z`) },
    });
    expect(celdas).toHaveLength(1);
    expect(celdas[0]!.amountCents).toBe(-7000n);
    expect([celdas[0]!.createdById, celdas[0]!.spaceId]).toEqual([m.ana.id, m.X]);
    expect(await p.allocation.count({ where: { categoryId: gatos } })).toBe(2);
    expect(await referencia(m.X, gatos, NOV, DIC)).toEqual({ PA: centavos(70), D: 0n });

    const cat = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.X, entity: "category", entityId: gatos, action: "archive" },
    });
    expect(cat.actorId).toBe(m.ana.id);
    expect(cat.changes).toMatchObject({ archived: [false, true], version: [1, 2] });
    const asig = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.X, entity: "allocation", entityId: celdas[0]!.id },
    });
    expect(asig.action).toBe("create");
    expect(asig.changes).toMatchObject({ amount_cents: [null, "-7000"] });
  });

  it("EN-6 / RN-15 [c12]: el periodo actual es el de Bogotá, no el de UTC: con el reloj en 2026-12-01 03:00 UTC (30 de noviembre en Bogotá) la asignación de −70 queda en noviembre", async () => {
    m = await buildWorld(p);
    const gatos = m.categorias.gatos;
    await historiaDel12(m, gatos);
    fijarReloj(() => new Date("2026-12-01T03:00:00.000Z"));
    const res = await archivarCat(m.ana.sesion, m.X, gatos, { version: 1 });
    expect(res.status).toBe(200);
    expect((await cuerpo<CatJ>(res)).returnedToUnassigned).toBe("70.00");
    const celdas = await p.allocation.findMany({
      where: { categoryId: gatos },
      orderBy: { period: "asc" },
    });
    expect(celdas.map((c) => [c.period.toISOString().slice(0, 10), c.amountCents])).toEqual([
      [OCT, centavos(100)],
      [NOV, centavos(-70)],
    ]);
  });

  it("RN-21 celda existente [c13]: Gatos con A(nov) 50 ya escrita y D(nov) 70 → la celda de noviembre pasa a −20 con version + 1 (UPDATE … WHERE version, nunca upsert) y la auditoría allocation/update lleva [«5000», «-2000»]", async () => {
    m = await buildWorld(p);
    const gatos = m.categorias.gatos;
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(150));
    await asignacion(p, m.X, m.ana, gatos, OCT, centavos(100));
    const celda = await asignacion(p, m.X, m.ana, gatos, NOV, centavos(50));
    await movimiento(p, m.X, m.ana, {
      kind: "expense",
      cuenta: m.cuentas.nequiAna,
      monto: centavos(80),
      fecha: "2026-10-10",
      categoria: gatos,
    });
    expect(await referencia(m.X, gatos, NOV, DIC)).toEqual({ PA: 0n, D: centavos(70) });

    const res = await archivarCat(m.beto.sesion, m.X, gatos, { version: 1 });
    expect(res.status).toBe(200);
    expect((await cuerpo<CatJ>(res)).returnedToUnassigned).toBe("70.00");

    const fila = await p.allocation.findUniqueOrThrow({ where: { id: celda } });
    expect([fila.amountCents, fila.version, fila.updatedById]).toEqual([-2000n, 2, m.beto.id]);
    expect(await p.allocation.count({ where: { categoryId: gatos } })).toBe(2);
    const evento = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.X, entity: "allocation", entityId: celda },
    });
    expect(evento.action).toBe("update");
    expect(evento.changes).toMatchObject({ amount_cents: ["5000", "-2000"] });
    expect(await referencia(m.X, gatos, NOV, DIC)).toEqual({ PA: centavos(70), D: 0n });
  });

  it("RN-21 D = 0 [c14]: Gatos con A(oct) 100 y G(oct) 100 → archivar da 200 con returnedToUnassigned «0.00» y NINGUNA asignación nueva", async () => {
    m = await buildWorld(p);
    const gatos = m.categorias.gatos;
    await historiaDel12(m, gatos, 100, 100);
    await movimiento(p, m.X, m.ana, {
      kind: "expense",
      cuenta: m.cuentas.nequiAna,
      monto: centavos(70),
      fecha: "2026-10-11",
      categoria: gatos,
    });
    expect((await referencia(m.X, gatos, NOV, DIC)).D).toBe(0n);
    const asigAntes = await p.allocation.count({ where: { spaceId: m.X } });
    const eventosAntes = await p.auditEvent.count({
      where: { spaceId: m.X, entity: "allocation" },
    });

    const res = await archivarCat(m.ana.sesion, m.X, gatos, { version: 1 });
    expect(res.status).toBe(200);
    const j = await cuerpo<CatJ>(res);
    expect([j.archived, j.returnedToUnassigned]).toEqual([true, "0.00"]);
    expect(await p.allocation.count({ where: { spaceId: m.X } })).toBe(asigAntes);
    expect(await p.auditEvent.count({ where: { spaceId: m.X, entity: "allocation" } })).toBe(
      eventosAntes,
    );
  });

  it("RN-21 D < 0 [c15]: Ropa con G(oct) 120 y sin asignaciones → 409 negative_available; sigue activa y sin asignación nueva", async () => {
    m = await buildWorld(p);
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(500));
    await movimiento(p, m.X, m.ana, {
      kind: "expense",
      cuenta: m.cuentas.nequiAna,
      monto: centavos(120),
      fecha: "2026-10-09",
      categoria: m.categorias.ropa,
    });
    const antes = await huella(m.X);
    const res = await archivarCat(m.ana.sesion, m.X, m.categorias.ropa, { version: 1 });
    expect(res.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(res)).code).toBe("negative_available");
    const fila = await p.category.findUniqueOrThrow({ where: { id: m.categorias.ropa } });
    expect([fila.archivedAt, fila.version]).toEqual([null, 1]);
    expect(await p.allocation.count({ where: { categoryId: m.categorias.ropa } })).toBe(0);
    expect(await huella(m.X)).toBe(antes);
  });

  it("RN-21 desarchivar [c17]: tras el caso 12, desarchivar → 200 archived false, D(nov) = 0 y las asignaciones no se tocan", async () => {
    m = await buildWorld(p);
    const gatos = m.categorias.gatos;
    await historiaDel12(m, gatos);
    expect((await archivarCat(m.ana.sesion, m.X, gatos, { version: 1 })).status).toBe(200);
    const asigAntes = enJson(
      await p.allocation.findMany({ where: { spaceId: m.X }, orderBy: { id: "asc" } }),
    );
    const eventosAsig = await p.auditEvent.count({ where: { spaceId: m.X, entity: "allocation" } });

    const res = await desarchivarCat(m.beto.sesion, m.X, gatos, { version: 2 });
    expect(res.status).toBe(200);
    const j = await cuerpo<CatJ>(res);
    expect([j.archived, j.version, "returnedToUnassigned" in j]).toEqual([false, 3, false]);
    expect((await referencia(m.X, gatos, NOV, DIC)).D).toBe(0n);
    expect(
      enJson(await p.allocation.findMany({ where: { spaceId: m.X }, orderBy: { id: "asc" } })),
    ).toBe(asigAntes);
    expect(await p.auditEvent.count({ where: { spaceId: m.X, entity: "allocation" } })).toBe(
      eventosAsig,
    );
    const evento = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.X, entityId: gatos, action: "unarchive" },
    });
    expect(evento.entity).toBe("category");
  });

  it("Sin cambio [c18]: archivar una ya archivada (o desarchivar una activa) con la version vigente → 200 sin escribir nada (ni version, ni asignación, ni auditoría); con version vieja → 409 version_conflict", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const gatos = m.categorias.gatos;
    await historiaDel12(m, gatos);
    expect((await archivarCat(ana, m.X, gatos, { version: 1 })).status).toBe(200);

    const antes = await huella(m.X);
    const yaArchivada = await archivarCat(ana, m.X, gatos, { version: 2 });
    expect(yaArchivada.status).toBe(200);
    const ja = await cuerpo<CatJ>(yaArchivada);
    expect([ja.archived, ja.version, ja.returnedToUnassigned]).toEqual([true, 2, "0.00"]);
    const yaActiva = await desarchivarCat(ana, m.X, m.categorias.motos, { version: 1 });
    expect(yaActiva.status).toBe(200);
    const jb = await cuerpo<CatJ>(yaActiva);
    expect([jb.archived, jb.version]).toEqual([false, 1]);
    expect(await huella(m.X)).toBe(antes);

    for (const res of [
      await archivarCat(ana, m.X, gatos, { version: 1 }),
      await desarchivarCat(ana, m.X, m.categorias.motos, { version: 5 }),
    ]) {
      expect(res.status).toBe(409);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("version_conflict");
    }
    expect(await huella(m.X)).toBe(antes);
  });

  it("Diferencial pequeño de D [c19]: en tres historiales fijos (caso 12, caso 16 y reembolso mayor que los gastos con un gasto anulado y otro en una cuenta borrada) D sale idéntico por el SQL del repositorio y por la función del dominio, y es bigint", async () => {
    m = await buildWorld(p);
    const c = m.cuentas;
    await fijarSaldo(p, m.X, m.ana, c.nequiAna, centavos(1000));
    const gasto = (categoria: string, monto: number, fecha: string, o: object = {}) =>
      movimiento(p, m.X, m.ana, {
        kind: "expense",
        cuenta: c.nequiAna,
        monto: centavos(monto),
        fecha,
        categoria,
        ...o,
      });
    // 1) caso 12: A(oct) 100, G(oct) 30 → 70.
    await asignacion(p, m.X, m.ana, m.categorias.gatos, OCT, centavos(100));
    await gasto(m.categorias.gatos, 30, "2026-10-10");
    // …y lo POSTERIOR al periodo no cuenta: un gasto el primer día de diciembre y la asignación de diciembre
    // (el CHECK de la base deja insertarlos porque «hoy» real ya es diciembre de 2026 o después).
    await gasto(m.categorias.gatos, 999, "2026-12-01");
    await asignacion(p, m.X, m.ana, m.categorias.gatos, DIC, centavos(555));
    // 2) caso 16: A(oct) 100, G(oct) 150, A(nov) 80 → 30.
    await asignacion(p, m.X, m.ana, m.categorias.motos, OCT, centavos(100));
    await asignacion(p, m.X, m.ana, m.categorias.motos, NOV, centavos(80));
    await gasto(m.categorias.motos, 150, "2026-10-20");
    // 3) reembolso mayor que los gastos, un gasto anulado y un gasto en una cuenta borrada → 230.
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
          deletedAt: new Date(),
        },
        select: { id: true },
      })
    ).id;
    await asignacion(p, m.X, m.ana, m.categorias.ropa, OCT, centavos(200));
    await gasto(m.categorias.ropa, 50, "2026-10-05");
    await movimiento(p, m.X, m.ana, {
      kind: "refund",
      cuenta: c.nequiAna,
      monto: centavos(80),
      fecha: "2026-10-06",
      categoria: m.categorias.ropa,
    });
    await gasto(m.categorias.ropa, 40, "2026-10-07", { anulado: true });
    await movimiento(p, m.X, m.ana, {
      kind: "expense",
      cuenta: borrada,
      monto: centavos(60),
      fecha: "2026-10-08",
      categoria: m.categorias.ropa,
    });

    const esperados: [string, bigint][] = [
      [m.categorias.gatos, centavos(70)],
      [m.categorias.motos, centavos(30)],
      [m.categorias.ropa, centavos(230)],
    ];
    const cuentasBorradas = new Set(
      (await p.account.findMany({ where: { spaceId: m.X, deletedAt: { not: null } } })).map(
        (a) => a.id,
      ),
    );
    for (const [categoria, esperado] of esperados) {
      const sql = await withSpaceRead(
        m.X,
        async (tx) => {
          const valor: unknown = await disponibleCategoria(tx, m.X, categoria, NOV);
          return { valor, tipo: typeof valor };
        },
        p,
      );
      const asignaciones = (await p.allocation.findMany({ where: { categoryId: categoria } })).map(
        (a) => ({ periodo: a.period.toISOString().slice(0, 10), centavos: a.amountCents }),
      );
      const movimientos = (await p.movement.findMany({ where: { categoryId: categoria } })).map(
        (x) => ({
          kind: x.kind,
          amountCents: x.amountCents,
          occurredOn: x.occurredOn.toISOString().slice(0, 10),
          voided: x.voidedAt !== null,
          cuentaBorrada: cuentasBorradas.has(x.accountId),
          contraCuentaBorrada:
            x.counterAccountId !== null && cuentasBorradas.has(x.counterAccountId),
        }),
      );
      expect(sql.tipo).toBe("bigint");
      expect(sql.valor).toBe(esperado);
      expect(disponible(asignaciones, movimientos, NOV)).toBe(esperado);
      expect((await referencia(m.X, categoria, NOV, DIC)).D).toBe(esperado);
    }
  });
});

// ───────────────────────────── 4. subcategorías (E-37 a E-40) ─────────────────────────────

describe("F5-03 subcategorías · E-37 a E-40 · UC-18, RN-22", () => {
  it("UC-18 [c20]: Ana crea «Frutas» en Mercado → 201 con { id, name, archived: false, version: 1 } y su auditoría", async () => {
    m = await buildWorld(p);
    const res = await crearSub(m.ana.sesion, m.X, m.categorias.mercado, { name: " Frutas " });
    expect(res.status).toBe(201);
    const j = await cuerpo<SubJ>(res);
    expect(j).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      name: "Frutas",
      archived: false,
      version: 1,
    });
    const fila = await p.subcategory.findUniqueOrThrow({ where: { id: j.id } });
    expect([fila.categoryId, fila.spaceId, fila.createdById]).toEqual([
      m.categorias.mercado,
      m.X,
      m.ana.id,
    ]);
    const eventos = await p.auditEvent.findMany({ where: { spaceId: m.X, entityId: j.id } });
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      entity: "subcategory",
      action: "create",
      actorId: m.ana.id,
    });
  });

  it("RN-22 [c21]: «proteína» en Mercado → 409 name_taken; «Aseo» en Gatos → 201 (la unicidad es por categoría); con «Aseo» archivada en Mercado, crear «ASEO» → 409 con archivedId", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const repetida = await crearSub(ana, m.X, m.categorias.mercado, { name: "proteína" });
    expect(repetida.status).toBe(409);
    const j = await cuerpo<ProblemaJ>(repetida);
    expect(j.code).toBe("name_taken");
    expect("archivedId" in j).toBe(false);

    expect((await crearSub(ana, m.X, m.categorias.gatos, { name: "Aseo" })).status).toBe(201);

    expect((await archivarSub(ana, m.X, m.subcategorias.aseo, { version: 1 })).status).toBe(200);
    const archivada = await crearSub(ana, m.X, m.categorias.mercado, { name: "ASEO" });
    expect(archivada.status).toBe(409);
    const ja = await cuerpo<ProblemaJ>(archivada);
    expect([ja.code, ja.archivedId]).toEqual(["name_taken", m.subcategorias.aseo]);
  });

  it("E-38 [c22]: renombrar Proteína a «Carnes» → 200 con version + 1; a «aseo» → 409 name_taken; con version vieja → 409 version_conflict", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    // Renombrar a su propia clave (misma fila) no choca consigo misma.
    const propia = await renombrarSub(ana, m.X, m.subcategorias.aseo, { name: "ASEO", version: 1 });
    expect(propia.status).toBe(200);
    expect(await cuerpo<SubJ>(propia)).toMatchObject({ name: "ASEO", version: 2 });
    const ok = await renombrarSub(ana, m.X, m.subcategorias.proteina, {
      name: "Carnes",
      version: 1,
    });
    expect(ok.status).toBe(200);
    expect(await cuerpo<SubJ>(ok)).toEqual({
      id: m.subcategorias.proteina,
      name: "Carnes",
      archived: false,
      version: 2,
    });
    const evento = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.X, entityId: m.subcategorias.proteina, action: "update" },
    });
    expect(evento.changes).toMatchObject({ name: ["Proteína", "Carnes"] });

    const antes = await huella(m.X);
    const choque = await renombrarSub(ana, m.X, m.subcategorias.proteina, {
      name: "aseo",
      version: 2,
    });
    expect(choque.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(choque)).code).toBe("name_taken");
    const vieja = await renombrarSub(ana, m.X, m.subcategorias.proteina, {
      name: "Res",
      version: 1,
    });
    expect(vieja.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(vieja)).code).toBe("version_conflict");
    expect(await huella(m.X)).toBe(antes);
  });

  it("E-39 / E-40 [c23]: archivar Aseo → 200 archived true; desarchivar → 200; sin cambio con la version vigente → 200 sin escribir (como el caso 18)", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const aseo = m.subcategorias.aseo;
    const a = await archivarSub(ana, m.X, aseo, { version: 1 });
    expect(a.status).toBe(200);
    expect(await cuerpo<SubJ>(a)).toMatchObject({ id: aseo, archived: true, version: 2 });
    const antes = await huella(m.X);
    const otraVez = await archivarSub(ana, m.X, aseo, { version: 2 });
    expect(otraVez.status).toBe(200);
    expect(await cuerpo<SubJ>(otraVez)).toMatchObject({ archived: true, version: 2 });
    expect(await huella(m.X)).toBe(antes);

    const d = await desarchivarSub(ana, m.X, aseo, { version: 2 });
    expect(d.status).toBe(200);
    expect(await cuerpo<SubJ>(d)).toMatchObject({ archived: false, version: 3 });
    const antes2 = await huella(m.X);
    const activa = await desarchivarSub(ana, m.X, aseo, { version: 3 });
    expect(activa.status).toBe(200);
    expect(await cuerpo<SubJ>(activa)).toMatchObject({ archived: false, version: 3 });
    expect(await huella(m.X)).toBe(antes2);
    for (const res of [
      await archivarSub(ana, m.X, aseo, { version: 1 }),
      await desarchivarSub(ana, m.X, aseo, { version: 1 }),
    ]) {
      expect(res.status).toBe(409);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("version_conflict");
    }
  });

  it("E-40 [c24]: con Mercado archivada, desarchivar una subcategoría archivada (Aseo) → 409 resource_archived", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    // Aseo se archiva ANTES (con Mercado activa): desarchivar lo activo sería «sin cambio» (200), no el caso.
    expect((await archivarSub(ana, m.X, m.subcategorias.aseo, { version: 1 })).status).toBe(200);
    expect((await archivarCat(ana, m.X, m.categorias.mercado, { version: 1 })).status).toBe(200);
    const antes = await huella(m.X);
    const res = await desarchivarSub(ana, m.X, m.subcategorias.aseo, { version: 2 });
    expect(res.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(res)).code).toBe("resource_archived");
    expect(await huella(m.X)).toBe(antes);
  });

  it("RN-21 [c25]: con Mercado archivada, TODA escritura sobre sus subcategorías (crear, renombrar, archivar, desarchivar) → 409 resource_archived; renombrar una subcategoría archivada → 409 resource_archived", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    // Una subcategoría archivada y una activa antes de archivar la categoría.
    expect((await archivarSub(ana, m.X, m.subcategorias.aseo, { version: 1 })).status).toBe(200);
    expect((await archivarCat(ana, m.X, m.categorias.mercado, { version: 1 })).status).toBe(200);
    const antes = await huella(m.X);
    const proteina = m.subcategorias.proteina;
    const aseo = m.subcategorias.aseo;
    const intentos: [string, Response][] = [
      ["crear", await crearSub(ana, m.X, m.categorias.mercado, { name: "Frutas" })],
      ["renombrar activa", await renombrarSub(ana, m.X, proteina, { name: "Carnes", version: 1 })],
      ["renombrar archivada", await renombrarSub(ana, m.X, aseo, { name: "Limpieza", version: 2 })],
      ["archivar", await archivarSub(ana, m.X, proteina, { version: 1 })],
      ["desarchivar", await desarchivarSub(ana, m.X, aseo, { version: 2 })],
    ];
    for (const [nombre, res] of intentos) {
      expect(res.status, nombre).toBe(409);
      expect((await cuerpo<ProblemaJ>(res)).code, nombre).toBe("resource_archived");
    }
    expect(await huella(m.X)).toBe(antes);

    // Renombrar una subcategoría archivada con la categoría ACTIVA también es resource_archived.
    expect((await desarchivarCat(ana, m.X, m.categorias.mercado, { version: 2 })).status).toBe(200);
    const sola = await renombrarSub(ana, m.X, aseo, { name: "Limpieza", version: 2 });
    expect(sola.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(sola)).code).toBe("resource_archived");
  });
});

// ───────────────────────────── 5. semilla de E-11 (S8) ─────────────────────────────

const CLAVES = [
  "food",
  "housing",
  "transport",
  "health",
  "clothing",
  "education",
  "family_pets",
  "debts",
  "eating_out",
  "shopping",
  "subscriptions",
  "leisure",
  "giving",
  "emergency_fund",
  "short_term_goals",
  "long_term_goals",
  "fixed_income",
  "equities",
  "real_estate",
  "retirement_other",
];

async function crearEspacio(s: Quien, cuerpoE: unknown) {
  como(s);
  return E11(
    new Request(`${ORIGEN}/api/v1/spaces`, {
      method: "POST",
      headers: { origin: ORIGEN, "content-type": "application/json" },
      body: JSON.stringify(cuerpoE),
    }),
  );
}

describe("F5-03 semilla · E-11 (S8)", () => {
  it("S8 forma [c27]: con las 20 claves crea las 20 categorías y sus 73 subcategorías, cada una en su grupo, con created_by = actor y su auditoría", async () => {
    const persona = await nuevaPersona(p, "Sembradora");
    const res = await crearEspacio(persona.sesion, { name: "Casa", seedCategories: CLAVES });
    expect(res.status).toBe(201);
    const { spaceId } = await cuerpo<{ spaceId: string }>(res);

    const categorias = await p.category.findMany({
      where: { spaceId },
      include: { subcategories: true },
    });
    expect(categorias).toHaveLength(20);
    const porNombre = new Map(categorias.map((c) => [c.name, c]));
    for (const s of SEMILLA) {
      const c = porNombre.get(s.nombre);
      expect(c, s.nombre).toBeDefined();
      expect(c!.group).toBe(s.grupo);
      expect(c!.nameKey).toBe(s.nombre.toLowerCase());
      expect(c!.subcategories.map((x) => x.name).sort()).toEqual([...s.subcategorias].sort());
      expect([c!.createdById, c!.updatedById, c!.version, c!.archivedAt]).toEqual([
        persona.id,
        persona.id,
        1,
        null,
      ]);
    }
    expect(porNombre.get("Alimentación")!.group).toBe("needs");
    expect(porNombre.get("Alimentación")!.subcategories).toHaveLength(6);
    expect(porNombre.get("Renta fija")!.group).toBe("investment");
    expect(porNombre.get("Renta fija")!.subcategories).toHaveLength(0);
    const subs = categorias.flatMap((c) => c.subcategories);
    expect(subs).toHaveLength(73);
    for (const s of subs) expect([s.createdById, s.spaceId]).toEqual([persona.id, spaceId]);

    const eventos = await p.auditEvent.groupBy({
      by: ["entity", "action"],
      where: { spaceId },
      _count: true,
    });
    const cuenta = Object.fromEntries(eventos.map((e) => [`${e.entity}/${e.action}`, e._count]));
    expect(cuenta).toEqual({
      "space/create": 1,
      "membership/create": 1,
      "category/create": 20,
      "subcategory/create": 73,
    });
    const actores = await p.auditEvent.findMany({
      where: { spaceId, entity: { in: ["category", "subcategory"] } },
      select: { actorId: true },
    });
    expect(new Set(actores.map((a) => a.actorId))).toEqual(new Set([persona.id]));
  });

  it("S8 forma [c27]: con claves en desorden [«debts», «food»] crea solo esas dos; con [] no crea ninguna", async () => {
    const dos = await nuevaPersona(p, "Dos");
    const res = await crearEspacio(dos.sesion, { name: "Casa", seedCategories: ["debts", "food"] });
    expect(res.status).toBe(201);
    const { spaceId } = await cuerpo<{ spaceId: string }>(res);
    expect((await p.category.findMany({ where: { spaceId } })).map((c) => c.name).sort()).toEqual([
      "Alimentación",
      "Deudas y obligaciones",
    ]);
    expect(await p.subcategory.count({ where: { spaceId } })).toBe(12);

    const ninguna = await nuevaPersona(p, "Ninguna");
    const vacia = await crearEspacio(ninguna.sesion, { name: "Casa", seedCategories: [] });
    expect(vacia.status).toBe(201);
    const { spaceId: sinCategorias } = await cuerpo<{ spaceId: string }>(vacia);
    expect(await p.category.count({ where: { spaceId: sinCategorias } })).toBe(0);
    expect(await p.subcategory.count({ where: { spaceId: sinCategorias } })).toBe(0);
  });

  it.each([
    ["una clave desconocida", ["food", "casa"]],
    ["una clave repetida", ["food", "debts", "food"]],
    ["un nombre en vez de una clave", ["Alimentación"]],
  ])("S8 forma [c27]: %s → 400 y no se crea el espacio", async (_, claves) => {
    const persona = await nuevaPersona(p, "Rechazada");
    const res = await crearEspacio(persona.sesion, { name: "Casa", seedCategories: claves });
    expect(res.status).toBe(400);
    expect((await cuerpo<ProblemaJ>(res)).code).toBe("invalid_request");
    expect(await p.space.count({ where: { createdById: persona.id } })).toBe(0);
    expect(await p.membership.count({ where: { profileId: persona.id } })).toBe(0);
    expect(await p.category.count({ where: { createdById: persona.id } })).toBe(0);
  });
});

// ───────────────────────────── 6. concurrencia ─────────────────────────────

describe("F5-03 concurrencia real · dos peticiones esperando el mismo bloqueo", () => {
  it("RN-21 doble archivo [c29]: Ana y Beto archivan Gatos (D 70) a la vez con la misma version → uno 200 y el otro 409 version_conflict; UNA asignación de −70 y PA = 70 (no 140)", async () => {
    m = await buildWorld(p);
    const gatos = m.categorias.gatos;
    await historiaDel12(m, gatos);
    const pedir = () =>
      conQuien(
        R.archivar.POST,
        `${B(m.X)}/categories/${gatos}/archive`,
        { spaceId: m.X, categoryId: gatos },
        { version: 1 },
      );
    // El plazo de la espera (3 s, menor que el lock_timeout de 5 s) lo pone `carrera()`: aquí no se mide tiempo.
    const res = await carrera(p, m, [pedir(), pedir()], { p0: m.ana.sesion, p1: m.beto.sesion });
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    const perdedora = res.find((r) => r.status === 409)!;
    expect((await cuerpo<ProblemaJ>(perdedora)).code).toBe("version_conflict");
    const ganadora = await cuerpo<CatJ>(res.find((r) => r.status === 200)!);
    expect([ganadora.archived, ganadora.returnedToUnassigned]).toEqual([true, "70.00"]);

    const celdas = await p.allocation.findMany({
      where: { categoryId: gatos, period: new Date(`${NOV}T00:00:00.000Z`) },
    });
    expect(celdas.map((c) => c.amountCents)).toEqual([-7000n]);
    expect((await referencia(m.X, gatos, NOV, DIC)).PA).toBe(centavos(70));
    expect((await p.category.findUniqueOrThrow({ where: { id: gatos } })).version).toBe(2);
  });

  it("RN-22 carrera de nombre [c30]: Ana y Beto crean «Salud» a la vez → uno 201 y el otro 409 name_taken (lo decide el servicio bajo el bloqueo; si llegara al índice sería un 500)", async () => {
    m = await buildWorld(p);
    const pedir = () =>
      conQuien(
        R.lista.POST,
        `${B(m.X)}/categories`,
        { spaceId: m.X },
        { name: "Salud", group: "needs" },
      );
    const res = await carrera(p, m, [pedir(), pedir()], { p0: m.ana.sesion, p1: m.beto.sesion });
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await cuerpo<ProblemaJ>(res.find((r) => r.status === 409)!)).code).toBe("name_taken");
    expect(await p.category.count({ where: { spaceId: m.X, nameKey: "salud" } })).toBe(1);
  });
});

// ───────────────────────────── 7. autorización y espacios (Z) ─────────────────────────────

const IDS = ["E-32", "E-33", "E-34", "E-35", "E-36", "E-37", "E-38", "E-39", "E-40"] as const;

type Pedido = {
  handler: Ruta;
  metodo: "GET" | "POST" | "PATCH";
  ruta: string;
  params: Record<string, string>;
  datos?: unknown;
  exito: number;
};

/** Cómo se llama cada ruta con un recurso real del mundo (version 1). `etiqueta` evita nombres repetidos. */
function pedidoDe(
  id: (typeof IDS)[number],
  X: string,
  cat: string,
  sub: string,
  etiqueta: string,
): Pedido {
  const c = { spaceId: X, categoryId: cat };
  const s = { spaceId: X, subcategoryId: sub };
  const t: Record<string, Pedido> = {
    "E-32": {
      handler: R.lista.GET,
      metodo: "GET",
      ruta: `${B(X)}/categories`,
      params: { spaceId: X },
      exito: 200,
    },
    "E-33": {
      handler: R.lista.POST,
      metodo: "POST",
      ruta: `${B(X)}/categories`,
      params: { spaceId: X },
      datos: { name: `Nueva ${etiqueta}`, group: "needs" },
      exito: 201,
    },
    "E-34": {
      handler: R.una.PATCH,
      metodo: "PATCH",
      ruta: `${B(X)}/categories/${cat}`,
      params: c,
      datos: { name: `Renombrada ${etiqueta}`, version: 1 },
      exito: 200,
    },
    "E-35": {
      handler: R.archivar.POST,
      metodo: "POST",
      ruta: `${B(X)}/categories/${cat}/archive`,
      params: c,
      datos: { version: 1 },
      exito: 200,
    },
    "E-36": {
      handler: R.desarchivar.POST,
      metodo: "POST",
      ruta: `${B(X)}/categories/${cat}/unarchive`,
      params: c,
      datos: { version: 1 },
      exito: 200,
    },
    "E-37": {
      handler: R.subs.POST,
      metodo: "POST",
      ruta: `${B(X)}/categories/${cat}/subcategories`,
      params: c,
      datos: { name: `Sub ${etiqueta}` },
      exito: 201,
    },
    "E-38": {
      handler: R.sub.PATCH,
      metodo: "PATCH",
      ruta: `${B(X)}/subcategories/${sub}`,
      params: s,
      datos: { name: `Sub renombrada ${etiqueta}`, version: 1 },
      exito: 200,
    },
    "E-39": {
      handler: R.subArchivar.POST,
      metodo: "POST",
      ruta: `${B(X)}/subcategories/${sub}/archive`,
      params: s,
      datos: { version: 1 },
      exito: 200,
    },
    "E-40": {
      handler: R.subDesarchivar.POST,
      metodo: "POST",
      ruta: `${B(X)}/subcategories/${sub}/unarchive`,
      params: s,
      datos: { version: 1 },
      exito: 200,
    },
  };
  return t[id]!;
}

describe("F5-03 autorización · T-3, filas de E-32 a E-40", () => {
  it("T-3 [c31]: el registro tiene E-32 a E-40 con perfil member y cada route.ts declara maxDuration = 25", () => {
    const registro = RUTAS as unknown as Record<string, DefinicionRuta | undefined>;
    for (const id of IDS) {
      expect(registro[id]?.access, id).toBe("member");
      expect(registro[id]?.id, id).toBe(id);
    }
    for (const r of Object.values(R)) expect(r.maxDuration).toBe(25);
  });

  it.each(IDS)(
    "T-3 [c31]: %s → An 401, SE 404, Ot 404 (cuerpo exacto y sin escribir nada), Pr ✓ y Co ✓",
    async (id) => {
      m = await buildWorld(p);
      const sujetos: Record<Sujeto, Persona | null> = {
        An: null,
        SE: m.dani,
        Pr: m.ana,
        Co: m.beto,
        Ot: m.carla,
      };
      expect(Object.keys(sujetos).sort()).toEqual([...SUJETOS].sort());
      const cat = m.categorias;
      const sub = m.subcategorias;
      const llamarComo = (sujeto: Sujeto, c: string, s: string) => {
        const pe = pedidoDe(id, m.X, c, s, sujeto);
        return llamar(
          sujetos[sujeto]?.sesion ?? null,
          pe.handler,
          pe.metodo,
          pe.ruta,
          pe.params,
          pe.datos,
        );
      };
      const antes = await huella(m.X);
      const sinSesion = await llamarComo("An", cat.gatos, sub.aseo);
      expect(sinSesion.status).toBe(401);
      expect((await cuerpo<ProblemaJ>(sinSesion)).code).toBe("unauthenticated");
      for (const s of ["SE", "Ot"] as const) {
        const res = await llamarComo(s, cat.gatos, sub.aseo);
        expect(res.status, `${id} ${s}`).toBe(404);
        expect(await res.text(), `${id} ${s}`).toBe(CUERPO_404);
      }
      expect(await huella(m.X)).toBe(antes);
      // Pr y Co pasan la autorización: cada uno con SU recurso, para que ninguna petición dependa de la otra.
      const exito = pedidoDe(id, m.X, "x", "x", "Pr").exito;
      expect((await llamarComo("Pr", cat.gatos, sub.proteina)).status, `${id} Pr`).toBe(exito);
      expect((await llamarComo("Co", cat.motos, sub.aseo)).status, `${id} Co`).toBe(exito);
    },
  );
});

describe("F5-03 espacios · CT-01 capa 2 y colaborador", () => {
  it("CT-01 capa 2 [c32]: Carla pide E-34, E-35 y E-37 sobre una categoría de X, y E-38 y E-39 sobre una subcategoría de X, desde Y → el 404 canónico, byte a byte igual al de un UUID inventado y al de uno mal formado; nada de X cambia", async () => {
    m = await buildWorld(p);
    const carla = m.carla.sesion;
    const antes = await huella(m.X);
    const conCategoria: [string, (id: string) => Promise<Response>][] = [
      ["E-34", (id) => editarCat(carla, m.Y, id, { name: "Robada", version: 1 })],
      ["E-35", (id) => archivarCat(carla, m.Y, id, { version: 1 })],
      ["E-36", (id) => desarchivarCat(carla, m.Y, id, { version: 1 })],
      ["E-37", (id) => crearSub(carla, m.Y, id, { name: "Robada" })],
    ];
    for (const [nombre, pedir] of conCategoria) {
      for (const id of [m.categorias.gatos, randomUUID(), "no-es-uuid"]) {
        const res = await pedir(id);
        expect(res.status, `${nombre} ${id}`).toBe(404);
        expect(await res.text(), `${nombre} ${id}`).toBe(CUERPO_404);
      }
    }
    const conSub: [string, (id: string) => Promise<Response>][] = [
      ["E-38", (id) => renombrarSub(carla, m.Y, id, { name: "Robada", version: 1 })],
      ["E-39", (id) => archivarSub(carla, m.Y, id, { version: 1 })],
      ["E-40", (id) => desarchivarSub(carla, m.Y, id, { version: 1 })],
    ];
    for (const [nombre, pedir] of conSub) {
      for (const id of [m.subcategorias.proteina, randomUUID(), "no-es-uuid"]) {
        const res = await pedir(id);
        expect(res.status, `${nombre} ${id}`).toBe(404);
        expect(await res.text(), `${nombre} ${id}`).toBe(CUERPO_404);
      }
    }
    expect(await huella(m.X)).toBe(antes);
    // Control: lo suyo sí lo ve y lo escribe (el 404 es por el espacio, no por la ruta).
    const lista = await cuerpo<{ categories: CatJ[] }>(await listar(carla, m.Y));
    expect(lista.categories.map((c) => c.name)).toEqual(["Hogar"]);
    expect((await crearSub(carla, m.Y, m.categorias.hogar, { name: "Agua" })).status).toBe(201);
    // Una subcategoría de X pedida con la categoría de Y como padre tampoco existe.
    const cruzada = await crearSub(carla, m.Y, m.categorias.mercado, { name: "Robada" });
    expect(await cruzada.text()).toBe(CUERPO_404);
  });

  it("RN-26 / Colaborador [c33]: Beto crea, renombra, mueve y archiva categorías y subcategorías", async () => {
    m = await buildWorld(p);
    const beto = m.beto.sesion;
    const nueva = await crearCat(beto, m.X, { name: "De Beto", group: "wants" });
    expect(nueva.status).toBe(201);
    const jn = await cuerpo<CatJ>(nueva);
    expect((await editarCat(beto, m.X, jn.id, { name: "De Beto 2", version: 1 })).status).toBe(200);
    expect((await editarCat(beto, m.X, jn.id, { group: "savings", version: 2 })).status).toBe(200);
    const sub = await crearSub(beto, m.X, jn.id, { name: "Una" });
    expect(sub.status).toBe(201);
    const js = await cuerpo<SubJ>(sub);
    expect((await renombrarSub(beto, m.X, js.id, { name: "Una más", version: 1 })).status).toBe(
      200,
    );
    expect((await archivarSub(beto, m.X, js.id, { version: 2 })).status).toBe(200);
    expect((await archivarCat(beto, m.X, jn.id, { version: 3 })).status).toBe(200);
    const fila = await p.category.findUniqueOrThrow({ where: { id: jn.id } });
    expect([fila.updatedById, fila.createdById, fila.group, fila.archivedAt === null]).toEqual([
      m.beto.id,
      m.beto.id,
      "savings",
      false,
    ]);
    // …y una de Ana también la mueve.
    expect(
      (await editarCat(beto, m.X, m.categorias.gatos, { group: "wants", version: 1 })).status,
    ).toBe(200);
  });
});
