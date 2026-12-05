// F5-02 · M-20 y M-5: las reglas de cuentas que un revisor no debería tener que recordar.
//   1. «Los movimientos que tocan una cuenta» tienen UNA sola definición (F5-04c, D-a): el fragmento `tocaCuentas`
//      (`account_id = ANY(…) OR counter_account_id = ANY(…)`, sin filtrar anulados). Lo usan `movimientosQueTocan`
//      y los filtros `accountId` y `holder` de la lista de movimientos (E-26).
//   2. El saldo suma las dos patas con `UNION ALL`, en `bigint`; nunca un JOIN con `IN (account_id, counter_account_id)`.
//   3. Los servicios no vuelven a escribir esa pregunta por su cuenta.
import { describe, expect, it } from "vitest";
import { archivos, leer, sinComentarios } from "./_analisis";

const repo = sinComentarios(leer("src/server/accounts/accounts.repo.ts"));
const servicio = sinComentarios(leer("src/server/accounts/accounts.service.ts"));
const movimientos = sinComentarios(leer("src/server/movements/movements.repo.ts"));
const todo = archivos("src/server", /\.ts$/)
  .filter((a) => !a.replaceAll("\\", "/").includes("/generated/"))
  .map((a) => [a, sinComentarios(leer(a))] as const);

/** La definición del fragmento: la función `tocaCuentas`, hasta su llave de cierre. */
const DEFINICION = /export function tocaCuentas\b[\s\S]*?\n\}/;
/** Cualquier forma de preguntar «toca esta cuenta» por la contracuenta, escrita aparte del fragmento. */
const PREGUNTA_APARTE =
  /counterAccountId:\s*accountId|counter_account_id\s*=|counter_account_id\s+IN\b|counter_account_id\s*<>/i;

describe("M-20 · una sola definición de «los movimientos que tocan una cuenta» (F5-04c, D-a)", () => {
  it("el repositorio define UN fragmento `tocaCuentas`: las dos columnas con = ANY(…) y sin filtrar anulados", () => {
    expect([...repo.matchAll(/export function tocaCuentas\b/g)]).toHaveLength(1);
    const f = DEFINICION.exec(repo)?.[0] ?? "";
    expect(f).toMatch(/account_id\s*=\s*ANY\(/);
    expect(f).toMatch(/counter_account_id\s*=\s*ANY\(/);
    expect(f).not.toMatch(/voidedAt|voided_at/);
    // Fuera de ese fragmento, el repositorio de cuentas no vuelve a escribir counter_account_id = …
    expect(repo.replace(DEFINICION, "")).not.toMatch(PREGUNTA_APARTE);
  });

  it("`movimientosQueTocan` cuenta con ese fragmento (anulados incluidos) y la lista de movimientos lo usa para accountId y holder", () => {
    const f = /export async function movimientosQueTocan[\s\S]*?\n\}/.exec(repo)?.[0] ?? "";
    expect(f).toMatch(/tocaCuentas\(/);
    expect(f).not.toMatch(/voidedAt|voided_at/);
    expect([...movimientos.matchAll(/tocaCuentas\(/g)].length).toBeGreaterThanOrEqual(2);
    expect(movimientos).toMatch(/import[^;]*tocaCuentas[^;]*accounts\.repo/);
  });

  it("ningún otro archivo de src/server repite la pregunta por counter_account_id de una cuenta", () => {
    const otros = todo
      .filter(([a]) => !a.replaceAll("\\", "/").endsWith("accounts/accounts.repo.ts"))
      .filter(([, c]) => PREGUNTA_APARTE.test(c))
      .map(([a]) => a);
    expect(otros).toEqual([]);
  });

  it("el servicio borra con movimientosQueTocan y con nada más", () => {
    expect(servicio).toMatch(/puedeBorrar\(\s*await repo\.movimientosQueTocan\(/);
    expect(servicio).not.toMatch(/tx\.movement/);
  });
});

describe("M-5 · el saldo suma las dos patas", () => {
  it("la consulta del repositorio usa UNION ALL, SUM(...)::bigint y ningún JOIN con IN (account_id, counter_account_id)", () => {
    expect(repo).toMatch(/UNION ALL/);
    expect(repo).toMatch(/\)::bigint/);
    for (const [archivo, c] of todo) {
      expect(c, archivo).not.toMatch(/IN\s*\(\s*account_id\s*,\s*counter_account_id\s*\)/i);
      expect(c, archivo).not.toMatch(/IN\s*\(\s*m\.account_id\s*,\s*m\.counter_account_id\s*\)/i);
    }
  });

  it("el invariante de la transacción también usa UNION ALL y filtra los movimientos anulados", () => {
    const c = sinComentarios(leer("src/server/shared/db/invariante.ts"));
    expect(c).toMatch(/UNION ALL/);
    expect(c).toMatch(/voided_at IS NULL/);
  });
});

describe("el detector sí atrapa lo que debe (prueba del propio control)", () => {
  it("una segunda definición del fragmento se cuenta", () => {
    const dos = "export function tocaCuentas(a) {}\nexport function tocaCuentas(b) {}";
    expect([...dos.matchAll(/export function tocaCuentas\b/g)]).toHaveLength(2);
  });

  it("escribir counter_account_id = … o counterAccountId: accountId fuera del fragmento se detecta; los JOIN y los IS NULL no", () => {
    expect(PREGUNTA_APARTE.test("WHERE m.counter_account_id = ANY(x)")).toBe(true);
    expect(PREGUNTA_APARTE.test("OR: [{ accountId }, { counterAccountId: accountId }]")).toBe(true);
    expect(PREGUNTA_APARTE.test("ca.id = m.counter_account_id AND ca.space_id = m.space_id")).toBe(
      false,
    );
    expect(PREGUNTA_APARTE.test("m.counter_account_id IS NULL")).toBe(false);
  });
});
