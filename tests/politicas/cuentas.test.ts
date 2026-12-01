// F5-02 · M-20 y M-5: las reglas de cuentas que un revisor no debería tener que recordar.
//   1. «Los movimientos que tocan una cuenta» tienen UNA sola definición (`movimientosQueTocan`):
//      `account_id = X OR counter_account_id = X`, sin filtrar anulados.
//   2. El saldo suma las dos patas con `UNION ALL`, en `bigint`; nunca un JOIN con `IN (account_id, counter_account_id)`.
//   3. Los servicios no vuelven a escribir esa pregunta por su cuenta.
import { describe, expect, it } from "vitest";
import { archivos, leer, sinComentarios } from "./_analisis";

const repo = sinComentarios(leer("src/server/accounts/accounts.repo.ts"));
const servicio = sinComentarios(leer("src/server/accounts/accounts.service.ts"));
const todo = archivos("src/server", /\.ts$/)
  .filter((a) => !a.replaceAll("\\", "/").includes("/generated/"))
  .map((a) => [a, sinComentarios(leer(a))] as const);

const PREGUNTA =
  /OR:\s*\[\s*\{\s*accountId\s*\}\s*,\s*\{\s*counterAccountId:\s*accountId\s*\}\s*\]/g;

describe("M-20 · una sola función para «los movimientos que tocan la cuenta»", () => {
  it("el repositorio la define una vez, mira las dos columnas y no filtra anulados", () => {
    expect([...repo.matchAll(PREGUNTA)]).toHaveLength(1);
    const f = /export async function movimientosQueTocan[\s\S]*?\n\}/.exec(repo)?.[0] ?? "";
    expect(f).toMatch(/counterAccountId/);
    expect(f).not.toMatch(/voidedAt|voided_at/);
  });

  it("ningún otro archivo de src/server repite la pregunta por counter_account_id de una cuenta", () => {
    const otros = todo
      .filter(([a]) => !a.replaceAll("\\", "/").endsWith("accounts/accounts.repo.ts"))
      .filter(([, c]) =>
        /counterAccountId:\s*accountId|counter_account_id\s*=\s*\$\{?account/i.test(c),
      )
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
  it("una segunda definición de la pregunta se cuenta", () => {
    const dos = `OR: [{ accountId }, { counterAccountId: accountId }] ... OR: [{ accountId }, { counterAccountId: accountId }]`;
    expect([...dos.matchAll(PREGUNTA)]).toHaveLength(2);
  });
});
