/**
 * F5-03 · caso 28 (atomicidad de la semilla de E-11). Va en su propio archivo porque sustituye el
 * módulo `categories.repo` por uno que, con la bandera encendida, hace fallar la creación de la semilla
 * DESPUÉS de haber escrito sus filas: así se comprueba que la transacción de `withNewSpace` deshace el
 * espacio, la membresía y todas las categorías, y no solo la última.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador } from "@/server/shared/auth/sesion";
import { clientePrueba, nuevaPersona, URL_APP } from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");

const forzar = vi.hoisted(() => ({ fallar: false }));

vi.mock("@/server/categories/categories.repo", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, (...a: unknown[]) => Promise<unknown>>;
  return {
    ...real,
    insertarSemilla: async (...args: unknown[]) => {
      const r = await real.insertarSemilla!(...args);
      if (forzar.fallar) throw new Error("falla forzada de la semilla");
      return r;
    },
  };
});

let E11: (peticion: Request) => Promise<Response>;
let p: PrismaClient;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", URL_APP);
  vi.stubEnv("APP_ORIGIN", ORIGEN);
  vi.stubEnv("RATE_LIMIT_HASH_KEY", LLAVE);
  vi.stubEnv("SUPABASE_URL", "http://supa.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", CLAVE_PUBLICA);
  E11 = (await import("@/app/api/v1/spaces/route")).POST;
  p = clientePrueba();
}, 60_000);
afterEach(() => {
  forzar.fallar = false;
});
afterAll(async () => {
  fijarVerificador(undefined);
  vi.unstubAllEnvs();
  await p.$disconnect();
});

async function crear(profileId: string, claves: string[]) {
  fijarVerificador(() =>
    Promise.resolve({ profileId, amr: [], correo: `${profileId}@moneo.test` }),
  );
  return E11(
    new Request(`${ORIGEN}/api/v1/spaces`, {
      method: "POST",
      headers: { origin: ORIGEN, "content-type": "application/json" },
      body: JSON.stringify({ name: "Casa", seedCategories: claves }),
    }),
  );
}

describe("F5-03 semilla · atomicidad de E-11", () => {
  it("S8 atomicidad [c28]: si falla la creación de la semilla, no queda ni el espacio, ni la membresía, ni ninguna categoría, subcategoría o auditoría", async () => {
    const persona = await nuevaPersona(p, "Fallida");
    forzar.fallar = true;
    const res = await crear(persona.id, ["food", "debts", "fixed_income"]);
    expect(res.status).toBe(500);
    expect(await p.space.count({ where: { createdById: persona.id } })).toBe(0);
    expect(await p.membership.count({ where: { profileId: persona.id } })).toBe(0);
    expect(await p.category.count({ where: { createdById: persona.id } })).toBe(0);
    expect(await p.subcategory.count({ where: { createdById: persona.id } })).toBe(0);
    expect(await p.auditEvent.count({ where: { actorId: persona.id } })).toBe(0);
  });

  it("S8 atomicidad [c28] (control): sin la falla forzada, la misma persona sí crea su espacio con la semilla", async () => {
    const persona = await nuevaPersona(p, "Reintento");
    const res = await crear(persona.id, ["food", "debts", "fixed_income"]);
    expect(res.status).toBe(201);
    expect(await p.category.count({ where: { createdById: persona.id } })).toBe(3);
    expect(await p.subcategory.count({ where: { createdById: persona.id } })).toBe(12);
  });
});
