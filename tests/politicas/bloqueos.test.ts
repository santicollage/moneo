// F5-01b · EN-5 (con EN-27): la app tiene DOS sentencias de bloqueo y ninguna más, las dos en
// `locks.ts`: la de M-4 (`withSpaceLock`) y la de la invitación (`withInvitationLock`). Un
// `FOR UPDATE` o `FOR SHARE` en otro archivo es un bloqueo que nadie revisó.
import { describe, expect, it } from "vitest";
import { archivos, leer, sinComentarios } from "./_analisis";

const BLOQUEO = /\bFOR\s+(?:NO\s+KEY\s+)?(?:UPDATE|SHARE|KEY\s+SHARE)\b/gi;
const contar = (codigo: string) => [...sinComentarios(codigo).matchAll(BLOQUEO)].length;

describe("sentencias de bloqueo (EN-5)", () => {
  it("solo locks.ts bloquea filas, y con exactamente dos sentencias", () => {
    const conBloqueo = archivos("src", /\.tsx?$/)
      .filter((a) => !a.replaceAll("\\", "/").includes("/generated/"))
      .map((a) => [a.replaceAll("\\", "/"), contar(leer(a))] as const)
      .filter(([, n]) => n > 0);
    expect(conBloqueo).toEqual([["src/server/shared/db/locks.ts", 2]]);
  });

  it("la de la invitación usa el reloj de la app, no now() (EN-27)", () => {
    const c = sinComentarios(leer("src/server/shared/db/locks.ts"));
    expect(c).toMatch(/expires_at > \$\{ahora\}/);
    expect(c).not.toMatch(/now\(\)/i);
  });

  it("el detector cuenta FOR UPDATE, FOR SHARE y FOR NO KEY UPDATE (prueba del propio control)", () => {
    expect(contar("SELECT 1 FOR UPDATE; SELECT 2 for share; SELECT 3 FOR NO KEY UPDATE")).toBe(3);
    expect(contar("// SELECT 1 FOR UPDATE")).toBe(0);
  });
});
