/**
 * F5-05d [c61] · La guardia: la medición corre SOLO contra la base local (D10: staging y prod nunca). Cada prueba falla si se
 * afloja lo que protege (mutantes M1 y M2).
 */
import { describe, expect, it, vi } from "vitest";
import { exigirBaseLocal, exigirEntornoLocal, exigirInvarianteApagado } from "./guardia";

const con = (host: string, puerto = "54322") =>
  `postgresql://moneo_app:clave@${host}:${puerto}/postgres`;

describe("F5-05d [c61] exigirBaseLocal", () => {
  it.each([
    ["127.0.0.1", con("127.0.0.1")],
    ["localhost", con("localhost")],
    ["[::1]", con("[::1]")],
  ])("D10 [c61] acepta %s:54322", (_n, url) => {
    expect(() => exigirBaseLocal(url)).not.toThrow();
  });

  it.each([
    ["un host de Supabase", con("db.abcdefghij.supabase.co", "5432")],
    ["un host de Supabase en el puerto local", con("db.abcdefghij.supabase.co")],
    ["el pooler de Supabase", con("aws-0-us-east-1.pooler.supabase.com", "6543")],
    ["el pooler de Supabase en el puerto local", con("aws-0-us-east-1.pooler.supabase.com")],
    ["otro host cualquiera", con("10.0.0.5")],
    ["0.0.0.0", con("0.0.0.0")],
    ["un host que solo empieza como local", con("127.0.0.1.evil.example")],
    ["localhost como subdominio", con("localhost.evil.example")],
  ])("D10 [c61] rechaza %s", (_n, url) => {
    expect(() => exigirBaseLocal(url)).toThrow();
  });

  it.each([
    ["5432", con("127.0.0.1", "5432")],
    ["6543", con("127.0.0.1", "6543")],
    ["54321", con("127.0.0.1", "54321")],
    ["543220", con("127.0.0.1", "543220")],
  ])("D10 [c61] rechaza el puerto %s aunque el host sea local", (_n, url) => {
    expect(() => exigirBaseLocal(url)).toThrow();
  });

  it("D10 [c61] rechaza una URL sin puerto (el de Postgres por omisión es 5432) y lo que no es una URL", () => {
    expect(() => exigirBaseLocal("postgresql://moneo_app:clave@127.0.0.1/postgres")).toThrow();
    expect(() => exigirBaseLocal("no es una url")).toThrow();
    expect(() => exigirBaseLocal("")).toThrow();
  });

  it("D10 [c61] rechaza una URL local con parámetros (?host=… o ?port=… cambian el destino en `pg`)", () => {
    expect(() => exigirBaseLocal(`${con("127.0.0.1")}?host=db.abc.supabase.co`)).toThrow();
    expect(() => exigirBaseLocal(`${con("127.0.0.1")}?port=5432`)).toThrow();
  });

  it("D10 [c61] el error no repite la contraseña de la URL", () => {
    let mensaje = "";
    try {
      exigirBaseLocal(con("db.abcdefghij.supabase.co", "5432").replace("clave", "SECRETO-123"));
    } catch (e) {
      mensaje = String(e);
    }
    expect(mensaje).not.toBe("");
    expect(mensaje).not.toContain("SECRETO-123");
  });
});

describe("F5-05d [c61] exigirInvarianteApagado", () => {
  it("R68 [c61] lanza si MONEO_INVARIANTE_TX está encendida (solo R68 la enciende, y por su cuenta)", () => {
    expect(() => exigirInvarianteApagado({ MONEO_INVARIANTE_TX: "1" })).toThrow();
    expect(() => exigirInvarianteApagado({ MONEO_INVARIANTE_TX: " 1 " })).toThrow();
  });
  it("R68 [c61] no lanza si está apagada o ausente", () => {
    expect(() => exigirInvarianteApagado({})).not.toThrow();
    expect(() => exigirInvarianteApagado({ MONEO_INVARIANTE_TX: "0" })).not.toThrow();
    expect(() => exigirInvarianteApagado({ MONEO_INVARIANTE_TX: "" })).not.toThrow();
  });
});

describe("F5-05d [C1] exigirEntornoLocal: toda URL de base del entorno", () => {
  const local = con("127.0.0.1");
  const locales = {
    TEST_APP_DATABASE_URL: local,
    TEST_OWNER_DATABASE_URL: local,
    DATABASE_URL: local,
    DB_OWNER_URL: local,
  };

  it("C1 [M8] DATABASE_URL apuntando a *.pooler.supabase.com y las demás locales → lanza", () => {
    const pooler = con("aws-0-us-east-1.pooler.supabase.com", "6543");
    expect(() => exigirEntornoLocal({ ...locales, DATABASE_URL: pooler })).toThrow(/DATABASE_URL/);
  });

  it.each([
    "DB_OWNER_URL",
    "TEST_APP_DATABASE_URL",
    "TEST_OWNER_DATABASE_URL",
    "SHADOW_DATABASE_URL",
    "DIRECT_URL",
  ])("C1 %s no local → lanza", (nombre) => {
    expect(() =>
      exigirEntornoLocal({ ...locales, [nombre]: con("db.abc.supabase.co", "5432") }),
    ).toThrow(new RegExp(nombre));
  });

  it("C1 todas locales, o variables ausentes o vacías → no lanza", () => {
    expect(() => exigirEntornoLocal(locales)).not.toThrow();
    expect(() => exigirEntornoLocal({})).not.toThrow();
    expect(() => exigirEntornoLocal({ DATABASE_URL: "" })).not.toThrow();
    expect(() => exigirEntornoLocal({ OTRA_COSA: "https://x.supabase.co" })).not.toThrow();
  });

  it("C1 el error nombra la variable y no repite la contraseña", () => {
    let mensaje = "";
    try {
      exigirEntornoLocal({
        DATABASE_URL: con("db.abc.supabase.co", "5432").replace("clave", "SECRETO-9"),
      });
    } catch (e) {
      mensaje = String(e);
    }
    expect(mensaje).toContain("DATABASE_URL");
    expect(mensaje).not.toContain("SECRETO-9");
  });
});

describe("F5-05d [C1] prepararEntorno aplica la guardia a todo el entorno", () => {
  it("C1 con DATABASE_URL en el pooler y las TEST_* locales, prepararEntorno lanza antes de devolver nada", async () => {
    const { prepararEntorno } = await import("./_entorno");
    const local = con("127.0.0.1");
    vi.stubEnv("TEST_APP_DATABASE_URL", local);
    vi.stubEnv("TEST_OWNER_DATABASE_URL", local);
    vi.stubEnv("MONEO_INVARIANTE_TX", "");
    vi.stubEnv("DATABASE_URL", con("aws-0-us-east-1.pooler.supabase.com", "6543"));
    try {
      expect(() => prepararEntorno({ dueno: true })).toThrow(/DATABASE_URL/);
      vi.stubEnv("DATABASE_URL", local);
      expect(prepararEntorno({ dueno: true })).toEqual({ app: local, dueno: local });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
