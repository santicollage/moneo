// F5-03 · reglas de categorías y de D que un revisor no debería tener que recordar:
//   1. UC-18 sin grupos [c11]: ninguna ruta del registro menciona grupos; E-32 a E-40 son las del contrato.
//   2. D-a (F5-05a): D(c, p) tiene UNA sola definición (el fragmento `sqlDisponible` de `plan.repo.ts`, que usan
//      `disponibleCategoria` y la lectura del plan), sin JOIN + SUM, con EXISTS, en `bigint`; nadie más lee `allocation`.
//      D-b: E tiene UNA sola definición (`sqlEntrada`, la usan el invariante y el plan).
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
    expect(errores("E-35")).toEqual([
      "amount_out_of_range",
      "negative_available",
      "version_conflict",
    ]);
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

/** El cuerpo de `function nombre(…) { … }` (exportada o no, asíncrona o no) hasta su llave de cierre en columna 0. */
function cuerpoDe(fuente: string, nombre: string): string {
  return (
    new RegExp(String.raw`(?:export )?(?:async )?function ${nombre}\b[\s\S]*?\n\}`).exec(
      fuente,
    )?.[0] ?? ""
  );
}
/** Lo que D(c, p) no puede tener (D1 de F5-03, ampliado en F5-05a): sin JOIN ni `IN (account_id…)`, con EXISTS, en bigint. */
function esUnaBuenaDefinicionDeD(texto: string): string[] {
  const fallas: string[] = [];
  if (!/\)::bigint/.test(texto)) fallas.push("sin ::bigint");
  if (!/EXISTS/.test(texto)) fallas.push("sin EXISTS");
  if (!/voided_at IS NULL/.test(texto)) fallas.push("sin voided_at IS NULL");
  if (!/period\s*<=/.test(texto)) fallas.push("sin period <=");
  if (/\bJOIN\b/i.test(texto)) fallas.push("con JOIN");
  if (/\bIN\s*\(\s*(m\.)?(account_id|counter_account_id)/i.test(texto))
    fallas.push("con IN (account_id…)");
  if ([...texto.matchAll(/SUM\(/g)].length < 2) fallas.push("menos de dos SUM");
  return fallas;
}

describe("D-a [c18] · una sola definición de D(c, p), ampliada a todas las categorías", () => {
  const repo = sinComentarios(leer(PLAN_REPO));
  // El fragmento vive solo aquí: lo usan `disponibleCategoria` (una categoría) y la lectura del plan (todas).
  const fragmento = [
    cuerpoDe(repo, "sqlDisponible"),
    cuerpoDe(repo, "sqlAsignado"),
    cuerpoDe(repo, "sqlGastoNeto"),
    // R40 (F5-06a): el tipo, el signo, los anulados y las cuentas no borradas viven en UN fragmento compartido con las estadísticas.
    sinComentarios(leer("src/server/shared/db/gasto.ts")),
  ].join(" ");

  it("el fragmento sqlDisponible (con sus dos sumas) vive en plan.repo.ts, con ::bigint, EXISTS, voided_at IS NULL, period <= y sin JOIN", () => {
    expect(cuerpoDe(repo, "sqlDisponible")).not.toBe("");
    expect(cuerpoDe(repo, "sqlAsignado")).not.toBe("");
    expect(cuerpoDe(repo, "sqlGastoNeto")).not.toBe("");
    expect(esUnaBuenaDefinicionDeD(fragmento)).toEqual([]);
  });

  it("hay UNA sola definición: solo plan.repo.ts declara sqlDisponible, y disponibleCategoria y la lectura del plan la reutilizan sin sumar por su cuenta", () => {
    const declaran = servidor
      .filter(([, c]) => /function\s+sqlDisponible\b/.test(c))
      .map(([a]) => a);
    expect(declaran).toEqual([PLAN_REPO]);
    for (const nombre of ["disponibleCategoria", "leerCifrasDelPlan"]) {
      const f = cuerpoDe(repo, nombre);
      expect(f, nombre).not.toBe("");
      expect(f, nombre).toMatch(/sqlDisponible\(/);
      expect(f, nombre).not.toMatch(/SUM\(/);
    }
  });

  it("ningún otro archivo de src/server suma asignaciones ni lee la tabla allocation (ni por SQL ni por el cliente)", () => {
    const LEE_ALLOCATION =
      /FROM\s+allocation|JOIN\s+allocation|allocation\.(aggregate|groupBy|findMany|findFirst|findUnique|findFirstOrThrow|findUniqueOrThrow|count)\b/i;
    const otros = servidor
      .filter(([a]) => a !== PLAN_REPO)
      .filter(([, c]) => LEE_ALLOCATION.test(c))
      .map(([a]) => a);
    expect(otros).toEqual([]);
    // Control: el detector sí atrapa cada forma de leer la tabla.
    expect(LEE_ALLOCATION.test("SELECT SUM(amount_cents) FROM allocation a")).toBe(true);
    expect(LEE_ALLOCATION.test("await tx.allocation.aggregate({})")).toBe(true);
    expect(LEE_ALLOCATION.test("await tx.allocation.findMany({})")).toBe(true);
    expect(LEE_ALLOCATION.test("await tx.category.findMany({})")).toBe(false);
  });

  it("el detector de la definición atrapa un D con JOIN, sin EXISTS, sin bigint o con la fecha equivocada (prueba del propio control)", () => {
    const buena =
      "SELECT (SELECT SUM(a.amount_cents) FROM allocation a WHERE a.period <= x) - (SELECT SUM(m.amount_cents) FROM movement m WHERE m.voided_at IS NULL AND EXISTS (SELECT 1)) )::bigint";
    expect(esUnaBuenaDefinicionDeD(buena)).toEqual([]);
    expect(esUnaBuenaDefinicionDeD(buena.replace("EXISTS", "NOPE"))).toContain("sin EXISTS");
    expect(esUnaBuenaDefinicionDeD(buena + " JOIN account")).toContain("con JOIN");
    expect(esUnaBuenaDefinicionDeD(buena.replace("::bigint", ""))).toContain("sin ::bigint");
    expect(esUnaBuenaDefinicionDeD(buena.replace("period <=", "period <"))).toContain(
      "sin period <=",
    );
    expect(esUnaBuenaDefinicionDeD(buena.replace("m.voided_at IS NULL", "true"))).toContain(
      "sin voided_at IS NULL",
    );
  });
});

describe("D-b [c18] · una sola definición de E", () => {
  it("E vive en un solo archivo (shared/db/entrada.ts) y el invariante y el plan la usan sin sumar aperturas por su cuenta", () => {
    const declaran = servidor.filter(([, c]) => /function\s+sqlEntrada\b/.test(c)).map(([a]) => a);
    expect(declaran).toEqual(["src/server/shared/db/entrada.ts"]);
    const quienSuma = servidor
      .filter(([, c]) => /SUM\(\s*opening_balance_cents\s*\)\s+FROM\s+account\b/i.test(c))
      .map(([a]) => a);
    expect(quienSuma).toEqual(["src/server/shared/db/entrada.ts"]);
    for (const a of ["src/server/shared/db/invariante.ts", PLAN_REPO]) {
      expect(sinComentarios(leer(a)), a).toMatch(/sqlEntrada\(/);
    }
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

describe("F5-05b · toda escritura de la celda de asignación vive en plan.repo.ts", () => {
  const ESCRIBE_ALLOCATION =
    /allocation\s*\.\s*(create|createMany|update|updateMany|delete|deleteMany)\b|INSERT\s+INTO\s+"?allocation"?|UPDATE\s+"?allocation"?\s+SET|DELETE\s+FROM\s+"?allocation"?/i;

  it("ningún archivo de src/server fuera de plan.repo.ts escribe allocation (E-42, E-43 y el archivo de una categoría pasan por el repositorio)", () => {
    const otros = servidor
      .filter(([a]) => a !== PLAN_REPO)
      .filter(([, c]) => ESCRIBE_ALLOCATION.test(c))
      .map(([a]) => a);
    expect(otros).toEqual([]);
  });

  it("el detector sí atrapa cada forma de escribir la tabla (prueba del propio control)", () => {
    expect(ESCRIBE_ALLOCATION.test("await tx.allocation.create({})")).toBe(true);
    expect(ESCRIBE_ALLOCATION.test("await tx.allocation.updateMany({})")).toBe(true);
    expect(ESCRIBE_ALLOCATION.test("INSERT INTO allocation (a) VALUES (1)")).toBe(true);
    expect(ESCRIBE_ALLOCATION.test("UPDATE allocation SET amount_cents = 1")).toBe(true);
    expect(ESCRIBE_ALLOCATION.test("await tx.category.create({})")).toBe(false);
    expect(ESCRIBE_ALLOCATION.test("await tx.allocation.findFirst({})")).toBe(false);
  });

  it("plan.repo.ts escribe la celda con INSERT (create) o UPDATE … WHERE version (updateMany con version), nunca con update a secas", () => {
    const repo = sinComentarios(leer(PLAN_REPO));
    expect(repo).toMatch(/allocation\.create\(/);
    expect(repo).toMatch(/allocation\.updateMany\(/);
    expect(repo).not.toMatch(/allocation\.update\(/);
  });
});

// ───────────────────────────── F5-06a · R40: una sola definición de «gasto que cuenta» ─────────────────────────────

describe("R40 [F5-06a] · una sola definición de «gasto que cuenta» (tipos, signo, anulados y cuentas no borradas)", () => {
  const GASTO = "src/server/shared/db/gasto.ts";
  const STATS_REPO = "src/server/stats/stats.repo.ts";
  /**
   * Un archivo que SUMA gastos o reembolsos por su cuenta: tiene un `SUM(` y nombra el tipo `'expense'` o `'refund'`.
   * `invariante.ts` queda fuera A PROPÓSITO: es el control CT-08 (E − ΣG) y debe seguir siendo una definición independiente,
   * sin el `EXISTS` de las cuentas, porque verifica justamente lo que el fragmento deja fuera.
   */
  const SUMA_GASTOS = /SUM\(/;
  const NOMBRA_EL_TIPO = /'(expense|refund)'/;
  const sumaGastos = (c: string) => SUMA_GASTOS.test(c) && NOMBRA_EL_TIPO.test(c);
  const FUERA = new Set([GASTO, "src/server/shared/db/invariante.ts"]);

  it("el fragmento vive en shared/db/gasto.ts con el tipo, el signo, voided_at IS NULL y el EXISTS de las dos cuentas, sin JOIN", () => {
    const f = sinComentarios(leer(GASTO));
    expect(f).toMatch(/'expense'/);
    expect(f).toMatch(/'refund'/);
    expect(f).toMatch(/voided_at IS NULL/);
    expect(f.match(/EXISTS/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(f).toMatch(/deleted_at IS NULL/);
    expect(f).not.toMatch(/\bJOIN\b/i);
    expect(f).not.toMatch(/\bIN\s*\(\s*(m\.)?(account_id|counter_account_id)/i);
  });

  it("ningún otro archivo de src/server suma gastos o reembolsos (salvo el invariante CT-08, independiente a propósito)", () => {
    const otros = servidor
      .filter(([a]) => !FUERA.has(a))
      .filter(([, c]) => sumaGastos(c))
      .map(([a]) => a);
    expect(otros).toEqual([]);
  });

  it("el plan y las estadísticas usan el fragmento y no escriben el tipo ni el signo por su cuenta", () => {
    for (const a of [PLAN_REPO, STATS_REPO]) {
      const c = sinComentarios(leer(a));
      expect(c, a).toMatch(/sqlGastoQueCuenta\(/);
      expect(c, a).not.toMatch(NOMBRA_EL_TIPO);
    }
  });

  it("el detector atrapa una suma de gastos escrita aparte, y no confunde sumas de otros tipos (prueba del propio control)", () => {
    expect(
      sumaGastos(
        "SELECT SUM(CASE WHEN m.kind = 'expense' THEN m.amount_cents END) FROM movement m",
      ),
    ).toBe(true);
    expect(sumaGastos("SELECT SUM(a.amount_cents) FROM movement a WHERE a.kind = 'refund'")).toBe(
      true,
    );
    expect(sumaGastos("SELECT SUM(amount_cents) FROM movement WHERE kind = 'income'")).toBe(false);
    expect(sumaGastos("WHERE m.kind IN ('expense', 'refund') GROUP BY m.category_id")).toBe(false);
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
