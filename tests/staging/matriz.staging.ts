/**
 * F5-07a · MANUAL contra staging real (`node scripts-local/staging.mjs tests/staging/matriz.staging.ts`).
 * Casos 1–5 (matriz T-3/T-4 con sesiones reales), 14 (cabeceras) y 16 (no vacuidad).
 *
 * Las esperas salen de `MATRIZ` y `RUTAS` (`src/contracts/shared/routes.ts`); aquí no hay otra tabla. Nunca imprime cookies,
 * tokens, correos, contraseñas ni cuerpos: un fallo dice ruta, sujeto, esperado, obtenido, `code` y `requestId`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MATRIZ, RUTAS, SUJETOS, type DefinicionRuta } from "../../src/contracts/shared/routes";
import { CUERPO_404 } from "../../src/server/shared/http/problem";
import {
  crearCliente,
  describir,
  esDenegadoExacto,
  Recolector,
  type Respuesta,
  type SesionStaging,
} from "./_cliente";
import { exigirStaging } from "./_guardia";
import { abrirMundo, NOMBRE_Y, type Mundo } from "./_mundo";
import { MARCA, paramsDe, peticionDe, SIN_CUERPO } from "./_rutas";

// La guardia va primero: si el origen no es el de staging, no se crea el cliente ni se hace ninguna petición.
exigirStaging();
const cliente = crearCliente();

let mundo: Mundo;
beforeAll(async () => {
  // Dos renovaciones de la invitación de Y: la primera queda revocada (c5) y la segunda es la abierta (c4).
  mundo = await abrirMundo(cliente, { sujetos: ["SE", "Pr", "Co", "Ot"], renovacionesY: 2 });
});

const sesionDe = (s: (typeof SUJETOS)[number]): SesionStaging | null =>
  s === "An" ? null : (mundo.sesiones[s] ?? null);

/**
 * c16: 46 rutas × 5 sujetos, menos las 8 celdas de E-06 y E-07 con sesión. E-06 y E-07 con sesión (SE, Pr, Co, Ot) quedan fuera de c1.
 * El perfil `session` lo prueban Pr en c12 y Ot en c13 contra staging, y T-3 en cada PR (enmienda de c16, autor, 2026-12-12).
 */
const CELDAS_ESPERADAS = 46 * 5 - 8;

const TODAS: readonly DefinicionRuta[] = Object.values(RUTAS);

describe("c1 [matriz] las 46 rutas × 5 sujetos contra staging", () => {
  it.each(TODAS.map((d) => [d.id, d.method, d.path, d] as const))(
    "%s %s %s",
    async (_id, _metodo, _path, def) => {
      const fallos = new Recolector();
      const params = paramsDe(mundo.X, mundo.periodo);
      for (const sujeto of SUJETOS) {
        // E-06 y E-07 cierran la sesión de quien los llama: con sesión los cubren c12 y c13. Sin sesión (An) sí se prueban.
        if (SIN_CUERPO.has(def.id) && sujeto !== "An") continue;
        const esp = MATRIZ[def.access][sujeto];
        const p = peticionDe(def, params);
        const res = await cliente.llamar(p.ruta, {
          metodo: p.metodo,
          sesion: sesionDe(sujeto),
          cuerpo: p.cuerpo,
          cabeceras: p.cabeceras,
          etiqueta: def.id,
        });
        cliente.contadores.celdas++;
        const donde = `${def.id} ${sujeto}`;
        if (esp === "ok") {
          // D3: una escritura permitida da 400 (cuerpo inválido, no escribe) y una lectura da 200.
          if (def.method === "GET") {
            fallos.comprobar(
              res.status === 200,
              `${donde}: esperado 200, obtenido ${describir(res)}`,
            );
          } else {
            fallos.comprobar(
              res.status === 400 && res.code === "invalid_request",
              `${donde}: esperado 400 invalid_request, obtenido ${describir(res)}`,
            );
          }
        } else {
          fallos.comprobar(
            esDenegadoExacto(res, esp),
            `${donde}: esperado ${esp} exacto (estado y cuerpo), obtenido ${describir(res)}`,
          );
        }
      }
      fallos.lanzar(`${def.id} (${def.access})`);
    },
  );
});

describe("c2 [owner] el colaborador no administra invitaciones (§5.4 punto 4)", () => {
  it("Co llama a E-13, E-14 y E-15 sobre X → 403, y la invitación de X sigue igual", async () => {
    const pr = mundo.sesiones.Pr!;
    const co = mundo.sesiones.Co!;
    const base = `/api/v1/spaces/${mundo.X.spaceId}`;
    const leerX = () => cliente.llamar(`${base}/invitation`, { sesion: pr, etiqueta: "E-13" });
    const antes = await leerX();
    expect(antes.status).toBe(200);

    const fallos = new Recolector();
    const llamadas: ReadonlyArray<readonly [string, "GET" | "POST", string, unknown]> = [
      ["E-13", "GET", `${base}/invitation`, undefined],
      ["E-14", "POST", `${base}/invitations`, MARCA],
      ["E-15", "POST", `${base}/invitations/${mundo.X.invitationId}/revoke`, MARCA],
    ];
    for (const [id, metodo, ruta, cuerpo] of llamadas) {
      const res = await cliente.llamar(ruta, { metodo, sesion: co, cuerpo, etiqueta: id });
      fallos.comprobar(
        esDenegadoExacto(res, 403),
        `${id} Co: esperado 403 exacto, obtenido ${describir(res)}`,
      );
    }
    fallos.lanzar("c2");

    const despues = await leerX();
    expect(despues.status).toBe(200);
    expect(despues.texto === antes.texto, "E-13 de X cambió después de las llamadas de Co").toBe(
      true,
    );
  });
});

describe("c3 [no_space] crear espacio", () => {
  it("SE con cuerpo inválido → 400 y no crea nada; Pr, Co y Ot → 409 already_in_space", async () => {
    const fallos = new Recolector();
    const se = mundo.sesiones.SE!;
    const res = await cliente.llamar("/api/v1/spaces", {
      metodo: "POST",
      sesion: se,
      cuerpo: MARCA,
      etiqueta: "E-11",
    });
    fallos.comprobar(
      res.status === 400 && res.code === "invalid_request",
      `E-11 SE: esperado 400 invalid_request, obtenido ${describir(res)}`,
    );
    for (const s of ["Pr", "Co", "Ot"] as const) {
      const r = await cliente.llamar("/api/v1/spaces", {
        metodo: "POST",
        sesion: mundo.sesiones[s]!,
        cuerpo: MARCA,
        etiqueta: "E-11",
      });
      fallos.comprobar(
        esDenegadoExacto(r, 409),
        `E-11 ${s}: esperado 409 already_in_space exacto, obtenido ${describir(r)}`,
      );
    }
    fallos.lanzar("c3");

    // SE sigue sin espacio: E-10 no lista ninguna membresía.
    const me = await cliente.llamar("/api/v1/me", { sesion: se, etiqueta: "E-10" });
    const cuerpo = me.json() as { memberships?: unknown[] } | undefined;
    expect(me.status).toBe(200);
    expect(Array.isArray(cuerpo?.memberships) && cuerpo.memberships.length === 0).toBe(true);
  });
});

const tokenInventado = () =>
  `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "").slice(0, 43);

function cuerpoToken(token: string) {
  return { token };
}

describe("c4 [invitation_token] con el token abierto de Y", () => {
  it("An → 401; SE ve la vista previa y no acepta uno real; Pr (de X) → 409 y el token sigue vigente; Ot → 409 already_member", async () => {
    const tokenY = mundo.tokenY;
    expect(tokenY, "el mundo no trae el token abierto de Y").not.toBeNull();
    const fallos = new Recolector();
    const llamar = (
      etiqueta: "E-16" | "E-17",
      sesion: SesionStaging | null,
      token: string,
    ): Promise<Respuesta> =>
      cliente.llamar(`/api/v1/invitations/${etiqueta === "E-16" ? "preview" : "accept"}`, {
        metodo: "POST",
        sesion,
        cuerpo: cuerpoToken(token),
        etiqueta,
      });

    // An → 401 (sin límite: no hay persona).
    const an = await llamar("E-16", null, tokenY!);
    fallos.comprobar(
      esDenegadoExacto(an, 401),
      `E-16 An: esperado 401 exacto, obtenido ${describir(an)}`,
    );

    // SE: vista previa → 200; aceptar con un token INVENTADO → 404 genérico (SE nunca acepta uno real).
    const seVista = await llamar("E-16", mundo.sesiones.SE!, tokenY!);
    const vista = seVista.json() as { spaceName?: unknown } | undefined;
    fallos.comprobar(
      seVista.status === 200 && vista?.spaceName === NOMBRE_Y,
      `E-16 SE: esperado 200 con la vista previa de Y, obtenido ${describir(seVista)}`,
    );
    const seAcepta = await llamar("E-17", mundo.sesiones.SE!, tokenInventado());
    fallos.comprobar(
      esDenegadoExacto(seAcepta, 404),
      `E-17 SE (token inventado): esperado 404 exacto, obtenido ${describir(seAcepta)}`,
    );

    // Pr (de X) con el token de Y: vista previa 200; aceptar → 409 already_in_space.
    const prVista = await llamar("E-16", mundo.sesiones.Pr!, tokenY!);
    fallos.comprobar(
      prVista.status === 200,
      `E-16 Pr: esperado 200, obtenido ${describir(prVista)}`,
    );
    const prAcepta = await llamar("E-17", mundo.sesiones.Pr!, tokenY!);
    fallos.comprobar(
      esDenegadoExacto(prAcepta, 409),
      `E-17 Pr: esperado 409 already_in_space exacto, obtenido ${describir(prAcepta)}`,
    );
    // El token SIGUE vigente: una segunda vista previa de SE responde 200.
    const seOtra = await llamar("E-16", mundo.sesiones.SE!, tokenY!);
    fallos.comprobar(
      seOtra.status === 200,
      `E-16 SE (segunda): esperado 200, obtenido ${describir(seOtra)}`,
    );

    // Ot, dueño de Y, con su propio token → 409 already_member.
    const ot = await llamar("E-16", mundo.sesiones.Ot!, tokenY!);
    fallos.comprobar(
      ot.status === 409 && ot.code === "already_member",
      `E-16 Ot: esperado 409 already_member, obtenido ${describir(ot)}`,
    );
    fallos.lanzar("c4");
  });
});

describe("c5 [§5.4 punto 5] E-16 no distingue un token inventado, revocado o alterado", () => {
  it("los tres dan lo mismo: 404 con el cuerpo canónico", async () => {
    const { tokenY, tokenYAnterior } = mundo;
    expect(tokenY).not.toBeNull();
    expect(tokenYAnterior, "el mundo no trae el token revocado de Y").not.toBeNull();
    const alterado = `${tokenY![0] === "A" ? "B" : "A"}${tokenY!.slice(1)}`;
    expect(alterado === tokenY, "el token alterado es igual al original").toBe(false);
    const pr = mundo.sesiones.Pr!;
    const pedir = (token: string) =>
      cliente.llamar("/api/v1/invitations/preview", {
        metodo: "POST",
        sesion: pr,
        cuerpo: cuerpoToken(token),
        etiqueta: "E-16",
      });
    const respuestas = {
      inventado: await pedir(tokenInventado()),
      revocado: await pedir(tokenYAnterior!),
      alterado: await pedir(alterado),
    };
    const fallos = new Recolector();
    for (const [que, res] of Object.entries(respuestas)) {
      fallos.comprobar(
        esDenegadoExacto(res, 404),
        `E-16 (token ${que}): esperado 404 exacto, obtenido ${describir(res)}`,
      );
    }
    fallos.comprobar(
      respuestas.inventado.texto === respuestas.revocado.texto &&
        respuestas.revocado.texto === respuestas.alterado.texto &&
        respuestas.inventado.texto === CUERPO_404,
      "E-16: los tres cuerpos no son idénticos byte a byte",
    );
    fallos.lanzar("c5");
  });
});

describe("c14 [cabeceras] cada respuesta de /api/v1", () => {
  it("trae Cache-Control: no-store, X-Content-Type-Options: nosniff y X-Request-Id; un error, application/problem+json", () => {
    const { cabecerasFaltantes, respuestasRevisadas } = cliente.estado;
    expect(respuestasRevisadas, "no se revisó ninguna respuesta").toBeGreaterThanOrEqual(
      cliente.contadores.celdas,
    );
    const lista = cabecerasFaltantes.map((f) => `${f.ruta}: falta ${f.cabecera}`);
    expect(lista, `Respuestas sin su cabecera (bajo):\n  - ${lista.join("\n  - ")}`).toEqual([]);
  });
});

describe("c16 [no vacuidad] lo probado cuenta exacto", () => {
  it("46 × 5 celdas (menos las 8 de E-06 y E-07 con sesión) y ningún 5xx", () => {
    expect(cliente.contadores.celdas).toBe(CELDAS_ESPERADAS);
    expect(cliente.estado.hallazgos500, cliente.estado.hallazgos500.join("\n")).toEqual([]);
  });
});

afterAll(() => {
  const e = cliente.estado;
  console.log(
    `c16 · matriz: celdas probadas=${cliente.contadores.celdas}; peticiones=${e.peticiones}; ` +
      `logins=${[...e.logins].map(([s, n]) => `${s}:${n}`).join(",")}; ` +
      `E-16/E-17=${[...e.invitaciones].map(([s, n]) => `${s}:${n}`).join(",")}`,
  );
});
