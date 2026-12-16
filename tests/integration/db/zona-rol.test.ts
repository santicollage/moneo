/**
 * F5-07d3 [c17] · La zona horaria de `moneo_app` no depende del servidor ni de la base: el rol la fija en UTC
 * (migración `20261216000000_role_timezone`). Un `ALTER DATABASE … SET timezone` de otra zona no la mueve.
 *
 * Se crea una base temporal con nombre propio en `America/Bogota` y se borra en `finally`. No se toca la zona
 * de la base de pruebas ni la del servidor. Un `timestamptz` literal SIN desplazamiento se interpreta en la zona de
 * la sesión: en UTC es las 12:00Z; en Bogotá, las 17:00Z.
 */
import pg from "pg";
import { describe, expect, it } from "vitest";
import { crearPrisma } from "@/server/shared/db/client";

const URL_DUENO = process.env.TEST_OWNER_DATABASE_URL;
const URL_APP = process.env.TEST_APP_DATABASE_URL;
if (!URL_DUENO || !URL_APP) {
  throw new Error("TEST_OWNER_DATABASE_URL y TEST_APP_DATABASE_URL deben estar definidas.");
}
for (const u of [URL_DUENO, URL_APP]) {
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(u).hostname)) {
    throw new Error("Estas pruebas solo corren contra un Postgres local.");
  }
}

const conBase = (url: string, base: string) => {
  const u = new URL(url);
  u.pathname = `/${base}`;
  return u.toString();
};

describe("F5-07d3 [c17] moneo_app queda en UTC aunque la base esté en otra zona", () => {
  it("base en America/Bogota: Prisma lee un timestamptz literal sin correrlo; el dueño ve Bogotá", async () => {
    const nombre = `moneo_zona_${process.pid}`;
    const admin = new pg.Client({ connectionString: URL_DUENO });
    await admin.connect();
    let prisma: ReturnType<typeof crearPrisma> | undefined;
    let dueno: pg.Client | undefined;
    try {
      await admin.query(`CREATE DATABASE ${nombre}`);
      await admin.query(`ALTER DATABASE ${nombre} SET timezone = 'America/Bogota'`);

      // Control: el dueño, en la misma base, sí ve Bogotá (si no, la prueba no probaría nada).
      dueno = new pg.Client({ connectionString: conBase(URL_DUENO, nombre) });
      await dueno.connect();
      const zonaDueno = await dueno.query<{ timezone: string }>(
        "SELECT current_setting('TimeZone') AS timezone",
      );
      expect(zonaDueno.rows[0]?.timezone).toBe("America/Bogota");
      const comoDueno = await dueno.query<{ t: Date }>(
        "SELECT '2026-03-01 12:00:00'::timestamptz AS t",
      );
      expect(comoDueno.rows[0]!.t.toISOString()).toBe("2026-03-01T17:00:00.000Z");

      // moneo_app, por el cliente real de la app.
      prisma = crearPrisma({ url: conBase(URL_APP, nombre), local: true, ca: undefined });
      const filas = await prisma.$queryRaw<{ t: Date; zona: string }[]>`
        SELECT '2026-03-01 12:00:00'::timestamptz AS t, current_setting('TimeZone') AS zona`;
      expect(filas[0]!.zona).toBe("UTC");
      expect(filas[0]!.t.toISOString()).toBe("2026-03-01T12:00:00.000Z");
    } finally {
      await prisma?.$disconnect().catch(() => undefined);
      await dueno?.end().catch(() => undefined);
      // Solo la base temporal de esta prueba, por su nombre propio.
      await admin.query(`DROP DATABASE IF EXISTS ${nombre} WITH (FORCE)`).catch(() => undefined);
      await admin.end();
    }
  });
});
