// F5-03 · reglas de categorías y de D que un revisor no debería tener que recordar:
//   1. UC-18 sin grupos [c11]: ninguna ruta del registro menciona grupos; E-32 a E-40 son las del contrato.
//   2. D1: D(c, p) tiene UNA sola definición (`disponibleCategoria` en `plan.repo.ts`), sin JOIN + SUM,
//      con EXISTS, en `bigint`; nadie más suma asignaciones.
//   3. EN-8: la celda de asignación nunca se escribe con `upsert`.
//   4. S8 [c26/c27]: las claves de `SeedKey` y las de la semilla son las mismas, y las repetidas se rechazan.
import { describe, expect, it } from "vitest";
import { RUTAS, type DefinicionRuta } from "../../src/contracts/shared/routes";
import { CrearEspacio, SeedKey } from "../../src/contracts/spaces";
import { SEMILLA } from "../../src/domain/categorias";
import { archivos, leer, sinComentarios } from "./_analisis";

const registro = RUTAS as unknown as Record<string, DefinicionRuta | undefined>;

describe("UC-18 [c11] sin grupos y rutas del contrato", () => {
  it("ninguna entrada de RUTAS tiene group/groups en la ruta", () => {
    const conGrupos = (Object.values(RUTAS) as DefinicionRuta[])
      .filter((d) => /group/i.test(d.path))
      .map((d) => d.id);
    expect(conGrupos).toEqual([]);
  });

  it("E-32 a E-40 existen con el método, la ruta y el perfil del contrato", () => {
    const S = "/api/v1/spaces/:spaceId";
    const esperadas: [string, string, string][] = [
      ["E-32", "GET", `${S}/categories`],
      ["E-33", "POST", `${S}/categories`],
      ["E-34", "PATCH", `${S}/categories/:categoryId`],
      ["E-35", "POST", `${S}/categories/:categoryId/archive`],
      ["E-36", "POST", `${S}/categories/:categoryId/unarchive`],
      ["E-37", "POST", `${S}/categories/:categoryId/subcategories`],
      ["E-38", "PATCH", `${S}/subcategories/:subcategoryId`],
      ["E-39", "POST", `${S}/subcategories/:subcategoryId/archive`],
      ["E-40", "POST", `${S}/subcategories/:subcategoryId/unarchive`],
    ];
    for (const [id, metodo, ruta] of esperadas) {
      expect([registro[id]?.method, registro[id]?.path, registro[id]?.access], id).toEqual([
        metodo,
        ruta,
        "member",
      ]);
    }
  });

  it("los errores propios de cada ruta son los del contrato", () => {
    const errores = (id: string) => [...(registro[id]?.errors ?? [])].sort();
    expect(errores("E-32")).toEqual([]);
    expect(errores("E-33")).toEqual(["name_taken"]);
    expect(errores("E-34")).toEqual(["name_taken", "resource_archived", "version_conflict"]);
    expect(errores("E-35")).toEqual(["negative_available", "version_conflict"]);
    expect(errores("E-36")).toEqual(["version_conflict"]);
    expect(errores("E-37")).toEqual(["name_taken", "resource_archived"]);
    expect(errores("E-38")).toEqual(["name_taken", "resource_archived", "version_conflict"]);
    expect(errores("E-39")).toEqual(["resource_archived", "version_conflict"]);
    expect(errores("E-40")).toEqual(["resource_archived", "version_conflict"]);
  });
});

const PLAN_REPO = "src/server/plan/plan.repo.ts";
const servidor = archivos("src/server", /\.ts$/)
  .map((a) => a.replaceAll("\\", "/"))
  .filter((a) => !a.includes("/generated/") && !a.endsWith(".test.ts"))
  .map((a) => [a, sinComentarios(leer(a))] as const);

describe("D1 · una sola definición de D(c, p)", () => {
  const repo = sinComentarios(leer(PLAN_REPO));
  const funcion = /export async function disponibleCategoria[\s\S]*?\n\}/.exec(repo)?.[0] ?? "";

  it("disponibleCategoria vive en plan.repo.ts, en bigint, con EXISTS y subconsultas separadas (nunca JOIN + SUM)", () => {
    expect(funcion).not.toBe("");
    expect(funcion).toMatch(/\)::bigint/);
    expect(funcion).toMatch(/EXISTS/);
    expect(funcion).toMatch(/voided_at IS NULL/);
    expect(funcion).toMatch(/period\s*<=/);
    expect(funcion).not.toMatch(/\bJOIN\b/i);
    expect(funcion).not.toMatch(/\bIN\s*\(\s*(m\.)?(account_id|counter_account_id)/i);
    expect([...funcion.matchAll(/SUM\(/g)].length).toBeGreaterThanOrEqual(2);
  });

  it("ningún otro archivo de src/server suma asignaciones ni lee la tabla allocation para calcular D", () => {
    const otros = servidor
      .filter(([a]) => a !== PLAN_REPO)
      .filter(([, c]) =>
        /FROM\s+allocation|allocation\.(aggregate|groupBy)|JOIN\s+allocation/i.test(c),
      )
      .map(([a]) => a);
    expect(otros).toEqual([]);
  });
});

describe("EN-8 · la celda de asignación nunca con upsert", () => {
  // `intentos.ts` y `perfil.ts` sí usan upsert, pero no de asignaciones: la regla es de la celda (EN-8).
  const UPSERT_DE_ASIGNACION =
    /allocation\s*\.\s*upsert\(|INSERT\s+INTO\s+"?allocation"?[^;]*ON\s+CONFLICT/i;

  it("ningún archivo de src/server escribe allocation con upsert ni con INSERT … ON CONFLICT", () => {
    const con = servidor.filter(([, c]) => UPSERT_DE_ASIGNACION.test(c)).map(([a]) => a);
    expect(con).toEqual([]);
  });

  it("el detector sí atrapa un upsert de allocation (prueba del propio control)", () => {
    expect(UPSERT_DE_ASIGNACION.test("await tx.allocation.upsert({})")).toBe(true);
    expect(
      UPSERT_DE_ASIGNACION.test("INSERT INTO allocation (a) VALUES (1) ON CONFLICT DO NOTHING"),
    ).toBe(true);
    expect(UPSERT_DE_ASIGNACION.test("await tx.profile.upsert({})")).toBe(false);
  });
});

describe("S8 [c26, c27] SeedKey y la semilla son lo mismo", () => {
  it("las claves de SeedKey y las de la semilla son las mismas, 20 y sin repetidas", () => {
    const claves = (SeedKey as unknown as { options: string[] }).options;
    expect([...claves].sort()).toEqual(SEMILLA.map((c) => c.clave).sort());
    expect(claves).toHaveLength(20);
  });

  it("CrearEspacio acepta claves en desorden y rechaza repetidas y desconocidas", () => {
    expect(
      CrearEspacio.safeParse({ name: "Casa", seedCategories: ["debts", "food"] }).success,
    ).toBe(true);
    expect(CrearEspacio.safeParse({ name: "Casa", seedCategories: [] }).success).toBe(true);
    expect(CrearEspacio.safeParse({ name: "Casa", seedCategories: ["food", "food"] }).success).toBe(
      false,
    );
    expect(CrearEspacio.safeParse({ name: "Casa", seedCategories: ["casa"] }).success).toBe(false);
  });
});
