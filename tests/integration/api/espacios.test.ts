/**
 * F5-01a · E-11 y E-12 por su route.ts de verdad (manejar + withPolicy + servicio + repositorio)
 * contra Postgres real como `moneo_app`. Casos aprobados por el autor el 2026-11-28 (F5-01-D1);
 * viven en el documento `claude/f5-01-casos.md` del Proyecto (`docs/` no va al repo, F4-02). El
 * número de cada caso y su origen (UC, RN, M) van en el título.
 * La sesión es un doble (`fijarVerificador`); la membresía, el bloqueo y los índices son reales.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { withSpaceRead } from "@/server/shared/db/locks";
import { CUERPO_404 } from "@/server/shared/http/problem";
import { leerEspacio as leerEspacioRepo } from "@/server/spaces/spaces.repo";
import { buildWorld, clientePrueba, URL_APP, type Mundo } from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");

type Ruta = (
  peticion: Request,
  args?: { params?: Promise<Record<string, string>> },
) => Promise<Response>;
let E11: Ruta;
let E12: Ruta;
let crearEspacio: (typeof import("@/server/spaces/spaces.service"))["crearEspacio"];
let p: PrismaClient;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", URL_APP);
  vi.stubEnv("APP_ORIGIN", ORIGEN);
  vi.stubEnv("RATE_LIMIT_HASH_KEY", LLAVE);
  vi.stubEnv("SUPABASE_URL", "http://supa.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", CLAVE_PUBLICA);
  E11 = (await import("@/app/api/v1/spaces/route")).POST;
  E12 = (await import("@/app/api/v1/spaces/[spaceId]/route")).GET;
  ({ crearEspacio } = await import("@/server/spaces/spaces.service"));
  p = clientePrueba();
}, 60_000);
afterAll(async () => {
  fijarVerificador(undefined);
  vi.unstubAllEnvs();
  await p.$disconnect();
});

function como(sesion: Sesion | null) {
  fijarVerificador(() => Promise.resolve(sesion));
}

async function crear(sesion: Sesion | null, cuerpo: unknown) {
  como(sesion);
  return E11(
    new Request(`${ORIGEN}/api/v1/spaces`, {
      method: "POST",
      headers: { origin: ORIGEN, "content-type": "application/json" },
      body: JSON.stringify(cuerpo),
    }),
  );
}

async function leer(sesion: Sesion | null, spaceId: string) {
  como(sesion);
  return E12(new Request(`${ORIGEN}/api/v1/spaces/${spaceId}`), {
    params: Promise.resolve({ spaceId }),
  });
}

const membresiasActivas = (profileId: string) =>
  p.membership.count({ where: { profileId, endedAt: null } });

let m: Mundo;

/** Membresía que empezó hace un día y terminó hace una hora (CHECK membership_end_after_start). */
const terminada = () => ({
  createdAt: new Date(Date.now() - 86_400_000),
  endedAt: new Date(Date.now() - 3_600_000),
});

describe("F5-01a E-11 crear espacio", () => {
  it("UC-03 (caso 1): Dani sin espacio crea «Casa» → 201; 1 miembro (Dani, owner), 0 cuentas, por asignar 0, kind shared", async () => {
    m = await buildWorld(p);
    const res = await crear(m.dani.sesion, { name: "Casa", seedCategories: [] });
    expect(res.status).toBe(201);
    const { spaceId } = (await res.json()) as { spaceId: string };

    const espacio = await p.space.findUniqueOrThrow({ where: { id: spaceId } });
    expect(espacio).toMatchObject({ name: "Casa", kind: "shared", createdById: m.dani.id });
    const miembros = await p.membership.findMany({ where: { spaceId } });
    expect(miembros.map((x) => [x.profileId, x.role, x.endedAt])).toEqual([
      [m.dani.id, "owner", null],
    ]);
    expect(await p.account.count({ where: { spaceId } })).toBe(0);
    // Por asignar = Σ saldos − Σ disponibles (RN-05): sin cuentas ni asignaciones es 0.
    expect(await p.allocation.count({ where: { spaceId } })).toBe(0);
    const auditoria = await p.auditEvent.findMany({
      where: { spaceId },
      orderBy: { entity: "asc" },
    });
    // `entity` es un enum: Postgres ordena por el orden de declaración (space antes que membership).
    expect(auditoria.map((a) => [a.entity, a.action, a.actorId])).toEqual([
      ["space", "create", m.dani.id],
      ["membership", "create", m.dani.id],
    ]);
  });

  it.each([
    ["vacío", ""],
    ["solo espacios", "   "],
    ["61 caracteres", "a".repeat(61)],
    ["con un carácter de control (H6)", "Casa\u0000"],
  ])("UC-03 A1 (caso 2): nombre %s → 400 invalid_request y no se crea nada", async (_, nombre) => {
    m = await buildWorld(p);
    const res = await crear(m.dani.sesion, { name: nombre, seedCategories: [] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe("invalid_request");
    expect(await membresiasActivas(m.dani.id)).toBe(0);
    expect(await p.space.count({ where: { createdById: m.dani.id } })).toBe(0);
  });

  it("UC-03 A1 (caso 2): 60 caracteres → 201; el nombre se guarda sin espacios a los lados", async () => {
    m = await buildWorld(p);
    const sesenta = "b".repeat(60);
    const res = await crear(m.dani.sesion, { name: `  ${sesenta}  `, seedCategories: [] });
    expect(res.status).toBe(201);
    const { spaceId } = (await res.json()) as { spaceId: string };
    expect((await p.space.findUniqueOrThrow({ where: { id: spaceId } })).name).toBe(sesenta);
  });

  it("UC-03 A2 / S6 (caso 3): Ana, miembro de X, pide otro → 409 already_in_space y sigue con 1 espacio", async () => {
    m = await buildWorld(p);
    const res = await crear(m.ana.sesion, { name: "Otra", seedCategories: [] });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("already_in_space");
    expect(await membresiasActivas(m.ana.id)).toBe(1);
    expect(await p.space.count({ where: { createdById: m.ana.id } })).toBe(1);
  });

  // Por la API, el 409 del segundo toque puede venir de `withPolicy` (si el primero ya terminó) o
  // del índice (si los dos pasaron la política): esta prueba mira solo el resultado observable.
  // El camino «índice → 409» se fuerza en las dos pruebas siguientes, sin política de por medio.
  it("M-18 (caso 4), por la API: doble toque de Dani → un 201 y un 409 already_in_space; 1 espacio y 1 membresía", async () => {
    m = await buildWorld(p);
    const cuerpo = { name: "Casa", seedCategories: [] };
    const [a, b] = await Promise.all([crear(m.dani.sesion, cuerpo), crear(m.dani.sesion, cuerpo)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const perdedora = a.status === 409 ? a : b;
    expect(((await perdedora.json()) as { code: string }).code).toBe("already_in_space");
    expect(await membresiasActivas(m.dani.id)).toBe(1);
    expect(await p.space.count({ where: { createdById: m.dani.id } })).toBe(1);
  });

  it("M-18 (caso 4), índice: el servicio no mira la política; el segundo crear de la misma persona choca con el índice → 409", async () => {
    m = await buildWorld(p);
    const actor = { profileId: m.dani.id, spaceId: null, rol: null };
    await crearEspacio(actor, { name: "Primera", seedCategories: [] });
    const err = await crearEspacio(actor, { name: "Segunda", seedCategories: [] }).catch(
      (e: unknown) => e,
    );
    expect((err as { codigo?: string }).codigo).toBe("already_in_space");
    expect(await membresiasActivas(m.dani.id)).toBe(1);
    // La transacción se deshizo entera: el espacio de la segunda no quedó huérfano.
    expect(await p.space.count({ where: { createdById: m.dani.id } })).toBe(1);
  });

  it("M-18 (caso 4), carrera real: dos crear simultáneos de la misma persona sin política → uno pasa y el otro es 409 por el índice", async () => {
    m = await buildWorld(p);
    const actor = { profileId: m.dani.id, spaceId: null, rol: null };
    const resultados = await Promise.allSettled([
      crearEspacio(actor, { name: "A", seedCategories: [] }),
      crearEspacio(actor, { name: "B", seedCategories: [] }),
    ]);
    const ok = resultados.filter((r) => r.status === "fulfilled");
    const fallos = resultados.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(fallos).toHaveLength(1);
    expect((fallos[0] as PromiseRejectedResult).reason).toMatchObject({
      codigo: "already_in_space",
    });
    expect(await membresiasActivas(m.dani.id)).toBe(1);
    expect(await p.space.count({ where: { createdById: m.dani.id } })).toBe(1);
  });

  it("UC-03 (caso 5): `kind` en el cuerpo → 400 y no se crea nada; no hay forma de elegir la clase", async () => {
    m = await buildWorld(p);
    const res = await crear(m.dani.sesion, { name: "Casa", seedCategories: [], kind: "personal" });
    expect(res.status).toBe(400);
    expect(await membresiasActivas(m.dani.id)).toBe(0);
  });

  it("F5-01-D4: `seedCategories` con algo dentro → 400 hasta F5-03", async () => {
    m = await buildWorld(p);
    const res = await crear(m.dani.sesion, { name: "Casa", seedCategories: ["mercado"] });
    expect(res.status).toBe(400);
  });
});

describe("F5-01a E-12 leer espacio", () => {
  it("E-12: Ana lee X → kind shared y los 2 miembros activos, del más antiguo al más nuevo", async () => {
    m = await buildWorld(p);
    const res = await leer(m.ana.sesion, m.X);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: m.X,
      name: "Casa X",
      kind: "shared",
      members: [
        { profileId: m.ana.id, displayName: "Ana", role: "owner" },
        { profileId: m.beto.id, displayName: "Beto", role: "collaborator" },
      ],
    });
  });

  it("E-12: el orden sale de la consulta, no del orden en que se insertaron las filas (H2)", async () => {
    const nueva = await clientePersona("Fer");
    const antigua = await clientePersona("Gabi");
    const { id: W } = await p.space.create({
      data: { kind: "shared", name: "Casa W", createdById: antigua },
      select: { id: true },
    });
    // Primero se inserta la membresía MÁS NUEVA: sin `orderBy`, el orden físico la pondría primero.
    await p.membership.create({
      data: { spaceId: W, profileId: nueva, role: "collaborator", createdAt: new Date() },
    });
    await p.membership.create({
      data: {
        spaceId: W,
        profileId: antigua,
        role: "owner",
        createdAt: new Date(Date.now() - 86_400_000),
      },
    });
    const res = await leer(sesionDe(antigua), W);
    expect(res.status).toBe(200);
    const cuerpo = (await res.json()) as { members: { profileId: string }[] };
    expect(cuerpo.members.map((x) => x.profileId)).toEqual([antigua, nueva]);
  });

  it("E-12: un exmiembro (membresía terminada) recibe el 404 canónico", async () => {
    m = await buildWorld(p);
    const ex = await clientePersona("Exmiembro");
    // Estado que v1 no produce (salir es v1.1): insertado a mano.
    await p.membership.create({
      data: { spaceId: m.Z, profileId: ex, role: "collaborator", ...terminada() },
    });
    const res = await leer(sesionDe(ex), m.Z);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(CUERPO_404);
  });

  it("E-12 capa 2: el repositorio no devuelve un espacio borrado aunque se le pida por su id (H4)", async () => {
    const duena = await clientePersona("Dueña");
    // Estado que v1 no produce (borrar espacio es v1.1): insertado a mano.
    const { id: borrado } = await p.space.create({
      data: { kind: "shared", name: "Borrado", createdById: duena, deletedAt: new Date() },
      select: { id: true },
    });
    const visto = await withSpaceRead(borrado, (tx, spaceId) => leerEspacioRepo(tx, spaceId), p);
    expect(visto).toBeNull();
  });

  it("E-12: una membresía terminada no aparece (estado que v1 no produce: insertado a mano)", async () => {
    m = await buildWorld(p);
    const ex = await clientePersona("Exmiembro");
    await p.membership.create({
      data: { spaceId: m.Z, profileId: ex, role: "collaborator", ...terminada() },
    });
    const res = await leer(m.eva.sesion, m.Z);
    expect(res.status).toBe(200);
    const cuerpo = (await res.json()) as { members: { profileId: string }[] };
    expect(cuerpo.members.map((x) => x.profileId)).toEqual([m.eva.id]);
  });

  it("CT-01 capa 1 (caso 24): Carla pide X, un UUID inexistente y uno mal formado → el mismo 404 byte a byte", async () => {
    m = await buildWorld(p);
    const respuestas = [
      await leer(m.carla.sesion, m.X),
      await leer(m.carla.sesion, randomUUID()),
      await leer(m.carla.sesion, "no-es-uuid"),
    ];
    for (const r of respuestas) {
      expect(r.status).toBe(404);
      expect(await r.text()).toBe(CUERPO_404);
    }
  });
});

/** T-3 generada para las rutas de esta rebanada: cada sujeto contra la base real. */
describe("F5-01a matriz T-3 de E-11 y E-12 (5 sujetos)", () => {
  const sujetos = (w: Mundo) => ({
    An: null,
    SE: w.dani.sesion,
    Pr: w.ana.sesion,
    Co: w.beto.sesion,
    Ot: w.carla.sesion,
  });

  it.each([
    ["An", 401],
    ["SE", 201],
    ["Pr", 409],
    ["Co", 409],
    ["Ot", 409],
  ] as const)("E-11 %s → %i", async (sujeto, estado) => {
    m = await buildWorld(p);
    const res = await crear(sujetos(m)[sujeto], { name: "Casa", seedCategories: [] });
    expect(res.status).toBe(estado);
  });

  it.each([
    ["An", 401],
    ["SE", 404],
    ["Pr", 200],
    ["Co", 200],
    ["Ot", 404],
  ] as const)("E-12 sobre X: %s → %i", async (sujeto, estado) => {
    m = await buildWorld(p);
    const res = await leer(sujetos(m)[sujeto], m.X);
    expect(res.status).toBe(estado);
  });
});

const sesionDe = (profileId: string): Sesion => ({
  profileId,
  amr: [],
  correo: `${profileId}@moneo.test`,
});

async function clientePersona(nombre: string): Promise<string> {
  const id = randomUUID();
  await p.profile.create({ data: { id, displayName: nombre } });
  return id;
}
