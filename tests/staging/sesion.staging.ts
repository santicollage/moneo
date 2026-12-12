/**
 * F5-07a · MANUAL contra staging real (`node scripts-local/staging.mjs tests/staging/sesion.staging.ts`). CORRE EL ÚLTIMO.
 * Casos 11–13: cookie manipulada, cierre de sesión real (D5) y cierre de todas las sesiones (E-07, R57).
 *
 * Logins: Pr dos (P1 para c11 y c12, P2 solo de control del canje de refresh) y Ot dos (A y B). E-07 cierra TODAS las sesiones
 * de Ot, por eso este archivo va al final. Nunca imprime cookies, tokens ni correos.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { crearCliente, describir, esDenegadoExacto, type SesionStaging } from "./_cliente";
import { exigirStaging } from "./_guardia";
import { conFirmaAlterada, cookieSoloConAcceso, sinAlgoritmo } from "./_jwt";

exigirStaging();
const cliente = crearCliente();

let p1: SesionStaging;
let p2: SesionStaging;
let otA: SesionStaging;
let otB: SesionStaging;

beforeAll(async () => {
  p1 = await cliente.iniciarSesion("Pr");
  p2 = await cliente.iniciarSesion("Pr");
  otA = await cliente.iniciarSesion("Ot");
  otB = await cliente.iniciarSesion("Ot");
});

/** Lo que Supabase contesta a un refresh token de una sesión cerrada (EN-31): 400 con uno de estos códigos. */
const CODIGOS_DE_RECHAZO = [
  "refresh_token_not_found",
  "refresh_token_already_used",
  "session_not_found",
];

async function tokenDeAcceso(s: SesionStaging): Promise<string> {
  const t = await s.tokens();
  if (!t) throw new Error(`La cookie de ${s.sujeto} no se pudo leer.`);
  return t.tokenAcceso;
}
async function tokenDeRefresco(s: SesionStaging): Promise<string> {
  const t = await s.tokens();
  if (!t?.tokenRefresco) throw new Error(`La cookie de ${s.sujeto} no trae refresh token.`);
  return t.tokenRefresco;
}

describe("c11 [cookie manipulada] E-10 con una cookie que no es la firmada", () => {
  it("control: la cookie reconstruida con el mismo token de acceso, sin tocarlo, sí entra (200)", async () => {
    const res = await cliente.llamar("/api/v1/me", {
      cookies: cookieSoloConAcceso(await tokenDeAcceso(p1)),
      etiqueta: "E-10 (control)",
    });
    expect(res.status, `E-10 con la cookie reconstruida: ${describir(res)}`).toBe(200);
  });

  it("con el último carácter de la firma cambiado → 401 exacto", async () => {
    const res = await cliente.llamar("/api/v1/me", {
      cookies: cookieSoloConAcceso(conFirmaAlterada(await tokenDeAcceso(p1))),
      etiqueta: "E-10 (firma alterada)",
    });
    expect(esDenegadoExacto(res, 401), `esperado 401 exacto, obtenido ${describir(res)}`).toBe(
      true,
    );
  });

  it("con un JWT alg:none con los claims de Pr y la firma vacía → 401 exacto", async () => {
    const res = await cliente.llamar("/api/v1/me", {
      cookies: cookieSoloConAcceso(sinAlgoritmo(await tokenDeAcceso(p1))),
      etiqueta: "E-10 (alg none)",
    });
    expect(esDenegadoExacto(res, 401), `esperado 401 exacto, obtenido ${describir(res)}`).toBe(
      true,
    );
  });
});

describe("c12 [D5] cerrar sesión (E-06) y reutilizar la cookie", () => {
  it("E-06 responde 204 y borra la cookie; la cookie guardada sigue dando 200 (aceptado); su refresh token queda rechazado", async () => {
    const guardada = p1.copia();
    expect(guardada.size).toBeGreaterThan(0);
    const refrescoDeP1 = await tokenDeRefresco(p1);

    // Control: el canje de refresh funciona con una sesión viva (P2). Si no, el rechazo de abajo no probaría nada.
    const control = await cliente.refrescarEnSupabase(await tokenDeRefresco(p2));
    expect(control.status, "el canje de refresh de una sesión viva no dio 200").toBe(200);

    const cierre = await cliente.llamar("/api/v1/auth/logout", {
      metodo: "POST",
      sesion: p1,
      etiqueta: "E-06",
    });
    expect(cierre.status, `E-06: ${describir(cierre)}`).toBe(204);
    const borradas = cierre.headers.getSetCookie().filter((c) => /^moneo-sesion/.test(c));
    expect(borradas.length, "E-06 no mandó a borrar la cookie").toBeGreaterThan(0);
    expect(
      borradas.every((c) => /max-age=0/i.test(c)),
      "E-06 mandó una cookie de sesión sin borrarla",
    ).toBe(true);
    expect(p1.cookies.size, "quedaron trozos de la cookie en la jarra").toBe(0);

    // D5 (a): la cookie copiada sigue valiendo dentro de su `exp` (el verificador es local; R57).
    const reutilizada = await cliente.llamar("/api/v1/me", {
      cookies: guardada,
      etiqueta: "E-10 (cookie reutilizada)",
    });
    expect(reutilizada.status, `E-10 con la cookie reutilizada: ${describir(reutilizada)}`).toBe(
      200,
    );

    // El refresh token de esa sesión ya no sirve en Supabase.
    const rechazo = await cliente.refrescarEnSupabase(refrescoDeP1);
    expect(
      rechazo.status,
      `refresh de la sesión cerrada: ${rechazo.status} ${rechazo.code ?? ""}`,
    ).toBe(400);
    expect(CODIGOS_DE_RECHAZO, `código del rechazo: ${rechazo.code ?? "ninguno"}`).toContain(
      rechazo.code,
    );
  });
});

describe("c13 [E-07] cerrar todas las sesiones", () => {
  it("Ot abre A y B y cierra todas desde A: el refresh de B queda rechazado y su acceso sigue vivo hasta su exp (R57)", async () => {
    const copiaB = otB.copia();
    const refrescoA = await tokenDeRefresco(otA);
    const refrescoB = await tokenDeRefresco(otB);

    // Antes, B está viva.
    const antes = await cliente.llamar("/api/v1/me", { sesion: otB, etiqueta: "E-10 (B antes)" });
    expect(antes.status, `E-10 de B antes: ${describir(antes)}`).toBe(200);

    const cierre = await cliente.llamar("/api/v1/auth/logout-all", {
      metodo: "POST",
      sesion: otA,
      etiqueta: "E-07",
    });
    expect(cierre.status, `E-07: ${describir(cierre)}`).toBe(204);

    // El acceso de B sigue vivo hasta su exp (riesgo aceptado R57).
    const despues = await cliente.llamar("/api/v1/me", {
      cookies: copiaB,
      etiqueta: "E-10 (B después)",
    });
    expect(despues.status, `E-10 de B después de E-07: ${describir(despues)}`).toBe(200);

    // Los refresh tokens de B y de A quedan rechazados en Supabase.
    for (const [quien, token] of [
      ["B", refrescoB],
      ["A", refrescoA],
    ] as const) {
      const r = await cliente.refrescarEnSupabase(token);
      expect(r.status, `refresh de ${quien} tras E-07: ${r.status} ${r.code ?? ""}`).toBe(400);
      expect(
        CODIGOS_DE_RECHAZO,
        `código del rechazo de ${quien}: ${r.code ?? "ninguno"}`,
      ).toContain(r.code);
    }
  });
});
