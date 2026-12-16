/**
 * F5-07d1 · MANUAL contra staging real (`node scripts-local/staging.mjs tests/staging/ataques.staging.ts`). Casos 2 a 7, 9 y
 * las marcas del 11. Un resultado distinto del esperado es un HALLAZGO, no algo que ajustar. Aquí un 503 también lo es.
 *
 * Nada de lo que se manda es una escritura válida: los cuerpos nunca traen los campos obligatorios, así que lo esperado es
 * 400 y no se escribe nada. No usa E-11 (SE nunca debe tener un espacio) ni correos de la lista (solo `@example.com`).
 * Nunca imprime cookies, tokens, contraseñas, correos ni cuerpos; la única excepción son las marcas inventadas del caso 11.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RUTAS, type DefinicionRuta } from "../../src/contracts/shared/routes";
import { CABECERA_IDEMPOTENCIA } from "../../src/contracts/movements";
import { CUERPO_404 } from "../../src/server/shared/http/problem";
import { cuerpoDeTamano, hostiles, nuevasMarcas, TOPE_CUERPO, valoresHostiles } from "./_ataques";
import {
  crearCliente,
  credenciales,
  describir,
  esDenegadoExacto,
  expandir,
  mismaRespuesta,
  Recolector,
  type Respuesta,
  type SesionStaging,
} from "./_cliente";
import { exigirStaging } from "./_guardia";
import { cookieFalsaVencida } from "./_jwt";
import { abrirMundo, type Mundo } from "./_mundo";
import { MARCA, paramsDe, peticionDe, SIN_CUERPO } from "./_rutas";

// La guardia va primero: si el origen no es el de staging, no se crea el cliente ni se hace ninguna petición.
const ORIGEN = exigirStaging();
const cliente = crearCliente();

let mundo: Mundo;
let pr: SesionStaging;
let params: Record<string, string>;
const inicio = new Date();
const conteo: Record<string, number> = {};
const marcas = nuevasMarcas();

beforeAll(async () => {
  mundo = await abrirMundo(cliente, { sujetos: ["Pr", "Ot"], renovacionesY: 0 });
  const sesion = mundo.sesiones.Pr;
  if (!sesion) throw new Error("Falta la sesión de Pr.");
  pr = sesion;
  params = paramsDe(mundo.X, mundo.periodo);
});

/** Una petición cruda contada por caso. */
async function atacar(caso: string, ruta: string, op: Parameters<typeof cliente.crudo>[1]) {
  conteo[caso] = (conteo[caso] ?? 0) + 1;
  return cliente.crudo(ruta, op);
}

const FRASE_NUL = "a\u0000b-frase-larga-1234";
const FRASE_MARCA = "Frase-de-marca-inexistente-1";
const idempotencia = () => ({ [CABECERA_IDEMPOTENCIA]: crypto.randomUUID() });
const rutaDe = (id: keyof typeof RUTAS) => expandir(RUTAS[id].path, params);
const cuerpoEjemplo = (id: keyof typeof RUTAS): Record<string, unknown> => ({
  ...((RUTAS[id].example as { body?: Record<string, unknown> }).body ?? {}),
});

/** Lo que una lectura de X devuelve, sin `requestId`: la instantánea del caso 2 (E-18, E-26 y E-32). */
async function instantaneaX(): Promise<string[]> {
  const salida: string[] = [];
  for (const id of ["E-18", "E-26", "E-32"] as const) {
    const res = await cliente.llamar(rutaDe(id), { sesion: pr, etiqueta: `${id} (instantánea)` });
    if (res.status !== 200) throw new Error(`Instantánea de X: ${id} dio ${describir(res)}.`);
    salida.push(res.texto.replace(/"requestId":"[^"]*"/g, ""));
  }
  return salida;
}

const NO_GET = Object.values(RUTAS).filter((r) => r.method !== "GET") as DefinicionRuta[];

describe("c2 [origen ajeno] toda ruta que no es GET, con la sesión de Pr", () => {
  it("sin `Origin`, con `null`, ajeno y con el origen de staging + `.evil.example` → 403 origin_mismatch y nada se escribe", async () => {
    const antes = await instantaneaX();
    const origenes: { nombre: string; origin: string | null }[] = [
      { nombre: "sin Origin", origin: null },
      { nombre: "null", origin: "null" },
      { nombre: "evil.example", origin: "https://evil.example" },
      { nombre: "staging + .evil.example", origin: `${ORIGEN}.evil.example` },
    ];
    // E-06 y E-07 al final y con una copia de las cookies: si alguna dejara pasar, no se pierde la sesión de Pr.
    const orden = [
      ...NO_GET.filter((r) => !SIN_CUERPO.has(r.id)),
      ...NO_GET.filter((r) => SIN_CUERPO.has(r.id)),
    ];
    const copia = pr.copia();
    const fallos = new Recolector();
    for (const def of orden) {
      const p = peticionDe(def, params);
      for (const o of origenes) {
        const res = await atacar("c2", p.ruta, {
          metodo: def.method,
          origin: o.origin,
          cuerpo: JSON.stringify(MARCA),
          cabeceras: p.cabeceras,
          ...(SIN_CUERPO.has(def.id) ? { cookies: copia } : { sesion: pr }),
          etiqueta: `${def.id} [${o.nombre}]`,
        });
        fallos.comprobar(
          res.status === 403 && res.code === "origin_mismatch",
          `${def.id} con «${o.nombre}»: esperado 403 origin_mismatch, obtenido ${describir(res)}`,
        );
      }
    }
    const despues = await instantaneaX();
    fallos.comprobar(
      JSON.stringify(antes) === JSON.stringify(despues),
      "La instantánea de X (E-18, E-26, E-32) cambió",
    );
    fallos.lanzar("c2");
    expect(conteo.c2).toBe(NO_GET.length * 4);
  });
});

describe("c3 [cuerpo grande] el tope de 16 KB", () => {
  const destinos = [
    { nombre: "E-20 con sesión de Pr", ruta: () => rutaDe("E-20"), sesion: true },
    { nombre: "E-05 sin sesión", ruta: () => RUTAS["E-05"].path, sesion: false },
  ];
  it("16.385 bytes, con y sin Content-Length → 413", async () => {
    const fallos = new Recolector();
    for (const d of destinos) {
      for (const porTrozos of [false, true]) {
        const res = await atacar("c3", d.ruta(), {
          metodo: "POST",
          cuerpo: cuerpoDeTamano(TOPE_CUERPO + 1),
          porTrozos,
          sesion: d.sesion ? pr : null,
          etiqueta: `${d.nombre} ${porTrozos ? "por trozos" : "con Content-Length"}`,
        });
        fallos.comprobar(
          res.status === 413,
          `${d.nombre} ${porTrozos ? "por trozos" : "con CL"}: esperado 413, obtenido ${describir(res)}`,
        );
      }
    }
    fallos.lanzar("c3");
  });
  it("16.384 bytes de JSON válido con un campo de más → 400, no 413", async () => {
    const fallos = new Recolector();
    for (const d of destinos) {
      for (const porTrozos of [false, true]) {
        const res = await atacar("c3", d.ruta(), {
          metodo: "POST",
          cuerpo: cuerpoDeTamano(TOPE_CUERPO),
          porTrozos,
          sesion: d.sesion ? pr : null,
          etiqueta: `${d.nombre} 16384 ${porTrozos ? "por trozos" : "con CL"}`,
        });
        fallos.comprobar(
          res.status === 400,
          `${d.nombre} (16.384 bytes, ${porTrozos ? "por trozos" : "con CL"}): esperado 400, obtenido ${describir(res)}`,
        );
      }
    }
    fallos.lanzar("c3");
  });
});

describe("c4 [entradas hostiles] una ruta de cada módulo", () => {
  // E-05 auth · E-16 invitaciones · E-20 cuentas · E-29 movimientos · E-33 categorías · E-42 plan.
  const RUTAS_C4 = ["E-05", "E-16", "E-20", "E-29", "E-33", "E-42"] as const;

  it("JSON roto, UTF-8 inválido, text/plain, __proto__, constructor y 5.000 niveles → 400", async () => {
    const fallos = new Recolector();
    for (const id of RUTAS_C4) {
      const def = RUTAS[id] as DefinicionRuta;
      const p = peticionDe(def, params);
      for (const h of hostiles()) {
        const res = await atacar("c4", p.ruta, {
          metodo: def.method,
          cuerpo: h.cuerpo,
          contentType: h.contentType,
          cabeceras: p.cabeceras,
          sesion: id === "E-05" ? null : pr,
          etiqueta: `${id} «${h.nombre}»`,
        });
        fallos.comprobar(
          res.status === 400,
          `${id} con «${h.nombre}»: esperado 400, obtenido ${describir(res)}`,
        );
      }
    }
    fallos.lanzar("c4");
  });

  it("`\\u0000` en un texto libre (nombre en E-20 y E-33, nota en E-29) → 400", async () => {
    const fallos = new Recolector();
    const casos: { id: "E-20" | "E-33" | "E-29"; cuerpo: Record<string, unknown> }[] = [
      { id: "E-20", cuerpo: { ...cuerpoEjemplo("E-20"), name: "a\u0000b" } },
      { id: "E-33", cuerpo: { ...cuerpoEjemplo("E-33"), name: "a\u0000b" } },
      {
        id: "E-29",
        cuerpo: {
          ...cuerpoEjemplo("E-29"),
          accountId: mundo.X.accountId,
          categoryId: mundo.X.categoryId,
          note: "a\u0000b",
        },
      },
    ];
    for (const c of casos) {
      const res = await atacar("c4", rutaDe(c.id), {
        metodo: "POST",
        cuerpo: JSON.stringify(c.cuerpo),
        cabeceras: c.id === "E-29" ? idempotencia() : undefined,
        sesion: pr,
        etiqueta: `${c.id} «\\u0000»`,
      });
      fallos.comprobar(
        res.status === 400,
        `${c.id} con \\u0000: esperado 400, obtenido ${describir(res)}`,
      );
    }
    fallos.lanzar("c4");
  });

  it("E-02 solo recibe el correo: con una contraseña o un nombre en el cuerpo → 400", async () => {
    const fallos = new Recolector();
    const correo = `f507d-solo-correo-${crypto.randomUUID()}@example.com`;
    const casos: [string, Record<string, unknown>][] = [
      ["contraseña", { email: correo, password: FRASE_MARCA }],
      ["nombre", { email: correo, displayName: "Ana" }],
    ];
    for (const [que, cuerpo] of casos) {
      const res = await atacar("c4", RUTAS["E-02"].path, {
        metodo: "POST",
        cuerpo: JSON.stringify(cuerpo),
        etiqueta: `E-02 con ${que}`,
      });
      fallos.comprobar(
        res.status === 400,
        `E-02 con ${que}: esperado 400, obtenido ${describir(res)}`,
      );
    }
    fallos.lanzar("c4");
  });

  it("`\\u0000` en el nombre de E-04 (con un enlace inventado) → 400, y en la contraseña de E-05 → menos de 500", async () => {
    const fallos = new Recolector();
    const enlaceInventado = `enlace-inventado-${crypto.randomUUID()}`;
    const nombre = await atacar("c4", RUTAS["E-04"].path, {
      metodo: "POST",
      cuerpo: JSON.stringify({
        tokenHash: enlaceInventado,
        type: "email",
        displayName: "a\u0000b",
        password: FRASE_MARCA,
      }),
      etiqueta: "E-04 «\\u0000» en nombre",
    });
    fallos.comprobar(
      nombre.status === 400,
      `E-04 con \\u0000 en el nombre: esperado 400, obtenido ${describir(nombre)}`,
    );
    const correo = `f507d-nul-${crypto.randomUUID()}@example.com`;
    const clave = await atacar("c4", RUTAS["E-05"].path, {
      metodo: "POST",
      cuerpo: JSON.stringify({ email: correo, password: FRASE_NUL }),
      etiqueta: "E-05 «\\u0000» en contraseña",
    });
    fallos.comprobar(
      clave.status < 500,
      `E-05 con \\u0000 en la contraseña: esperado < 500, obtenido ${describir(clave)}`,
    );
    fallos.lanzar("c4");
  });
});

/** ¿Es el 404 canónico? Si la respuesta no trae `X-Request-Id` (la cortó la plataforma), vale cualquier 4xx. */
const es404Canonico = (res: Respuesta) =>
  res.requestId === null
    ? res.status >= 400 && res.status < 500
    : res.status === 404 && res.texto === CUERPO_404;

describe("c5 [parámetros hostiles] ruta → 404 canónico, consulta → 400", () => {
  it("`spaceId` y `accountId` de la ruta", async () => {
    const fallos = new Recolector();
    for (const v of valoresHostiles()) {
      const rutas = [
        { nombre: "spaceId", ruta: `/api/v1/spaces/${v.valor}/accounts` },
        { nombre: "accountId", ruta: `/api/v1/spaces/${mundo.X.spaceId}/accounts/${v.valor}` },
      ];
      for (const r of rutas) {
        const res = await atacar("c5", r.ruta, {
          metodo: "GET",
          sesion: pr,
          etiqueta: `ruta ${r.nombre} «${v.nombre}»`,
        });
        fallos.comprobar(
          es404Canonico(res),
          `${r.nombre} «${v.nombre}» en la ruta: esperado 404 canónico, obtenido ${describir(res)}`,
        );
      }
    }
    fallos.lanzar("c5");
  });
  it("`from` y `accountId` de la consulta de E-26 y E-46", async () => {
    const fallos = new Recolector();
    for (const id of ["E-26", "E-46"] as const) {
      for (const campo of ["from", "accountId"]) {
        for (const v of valoresHostiles()) {
          const res = await atacar("c5", `${rutaDe(id)}?${campo}=${v.valor}`, {
            metodo: "GET",
            sesion: pr,
            etiqueta: `${id} consulta ${campo} «${v.nombre}»`,
          });
          const ok =
            res.requestId === null ? res.status >= 400 && res.status < 500 : res.status === 400;
          fallos.comprobar(
            ok,
            `${id} con ${campo}=«${v.nombre}»: esperado 400, obtenido ${describir(res)}`,
          );
        }
      }
    }
    fallos.lanzar("c5");
  });
});

describe("c6 [métodos y CORS]", () => {
  it("`DELETE` sobre toda ruta que no lo declara → 405", async () => {
    // Ninguna ruta de `RUTAS` declara DELETE (lo comprueba la línea siguiente): se prueba en todas.
    expect(Object.values(RUTAS).some((r) => (r.method as string) === "DELETE")).toBe(false);
    const rutas = [...new Set(Object.values(RUTAS).map((r) => r.path))].sort();
    expect(rutas.length).toBeGreaterThan(30);
    const fallos = new Recolector();
    for (const patron of rutas) {
      const res = await atacar("c6", expandir(patron, params), {
        metodo: "DELETE",
        etiqueta: `DELETE ${patron}`,
      });
      fallos.comprobar(
        res.status === 405,
        `DELETE ${patron}: esperado 405, obtenido ${describir(res)}`,
      );
    }
    fallos.lanzar("c6");
  });
  it("`OPTIONS` con `Origin: https://evil.example` → sin Access-Control-Allow-Origin", async () => {
    const fallos = new Recolector();
    for (const id of ["E-10", "E-20", "E-05"] as const) {
      const res = await atacar("c6", rutaDe(id), {
        metodo: "OPTIONS",
        origin: "https://evil.example",
        etiqueta: `OPTIONS ${id}`,
      });
      fallos.comprobar(
        !res.headers.has("access-control-allow-origin"),
        `OPTIONS ${id}: trae Access-Control-Allow-Origin (${describir(res)})`,
      );
    }
    fallos.lanzar("c6");
  });
});

describe("c7 [saltarse el proxy] E-10 sin sesión → 401 siempre", () => {
  it("con `x-middleware-subrequest`, `x-middleware-next`, `RSC: 1` y `?_rsc=x`", async () => {
    const fallos = new Recolector();
    const variantes: { nombre: string; ruta: string; cabeceras?: Record<string, string> }[] = [
      {
        nombre: "x-middleware-subrequest",
        ruta: "/api/v1/me",
        cabeceras: {
          "x-middleware-subrequest": "src/proxy:src/proxy:src/proxy:src/proxy:src/proxy",
        },
      },
      { nombre: "x-middleware-next", ruta: "/api/v1/me", cabeceras: { "x-middleware-next": "1" } },
      { nombre: "RSC: 1", ruta: "/api/v1/me", cabeceras: { RSC: "1" } },
      { nombre: "?_rsc=x", ruta: "/api/v1/me?_rsc=x" },
    ];
    for (const v of variantes) {
      const res = await atacar("c7", v.ruta, {
        metodo: "GET",
        cabeceras: v.cabeceras,
        etiqueta: `E-10 ${v.nombre}`,
      });
      fallos.comprobar(
        esDenegadoExacto(res, 401),
        `E-10 con ${v.nombre}: esperado 401 exacto, obtenido ${describir(res)}`,
      );
    }
    fallos.lanzar("c7");
  });
});

describe("c9 [enumeración] el correo de SE y uno inventado dan la misma respuesta", () => {
  it.each([["E-08"], ["E-03"]] as const)(
    "%s: mismo estado y mismo cuerpo (sin `requestId`)",
    async (id) => {
      const existente = credenciales("SE").correo;
      const inventado = `f507d-enum-${crypto.randomUUID()}@example.com`;
      const a = await cliente.llamar(RUTAS[id].path, {
        metodo: "POST",
        cuerpo: { email: existente },
        etiqueta: `${id} (SE)`,
      });
      conteo.c9 = (conteo.c9 ?? 0) + 1;
      const b = await cliente.llamar(RUTAS[id].path, {
        metodo: "POST",
        cuerpo: { email: inventado },
        etiqueta: `${id} (inventado)`,
      });
      conteo.c9 = (conteo.c9 ?? 0) + 1;
      expect(a.status, `${id} con el correo de SE: ${describir(a)}`).toBe(202);
      expect(mismaRespuesta(a, b), `${id}: SE → ${describir(a)}; inventado → ${describir(b)}`).toBe(
        true,
      );
    },
  );
});

describe("c11 [marcas] las peticiones que el autor busca en los logs", () => {
  it('E-29 con `{"__matriz":1}` + nota y monto únicos → 400, y E-05 con un correo único → 4xx', async () => {
    const e29 = await atacar("c11", rutaDe("E-29"), {
      metodo: "POST",
      cuerpo: JSON.stringify({ ...MARCA, note: marcas.nota, amount: marcas.monto }),
      cabeceras: idempotencia(),
      sesion: pr,
      etiqueta: "E-29 (marca)",
    });
    expect(e29.status, `E-29 con marca: ${describir(e29)}`).toBe(400);
    const e05 = await atacar("c11", RUTAS["E-05"].path, {
      metodo: "POST",
      cuerpo: JSON.stringify({ email: marcas.correo, password: FRASE_MARCA }),
      etiqueta: "E-05 (marca)",
    });
    expect(e05.status, `E-05 con marca: ${describir(e05)}`).toBe(401);
  });
});

describe("c28 [refresco] una cookie falsa vencida no gasta el refresco de nadie", () => {
  it("100 peticiones a E-10 en tandas de 10 con una cookie falsa vencida → 401 todas y ninguna con Set-Cookie; enseguida Pr entra → 204", async () => {
    const fallos = new Recolector();
    let n = 0;
    for (let tanda = 0; tanda < 10; tanda++) {
      const respuestas = await Promise.all(
        Array.from({ length: 10 }, () =>
          atacar("c28", RUTAS["E-10"].path, {
            metodo: "GET",
            cookies: cookieFalsaVencida(),
            etiqueta: "E-10 (cookie falsa)",
          }),
        ),
      );
      for (const res of respuestas) {
        n++;
        fallos.comprobar(
          esDenegadoExacto(res, 401),
          `petición ${n}: esperado 401 exacto, obtenido ${describir(res)}`,
        );
        // Señal que no depende de ningún cupo: si el proxy llamara a Supabase con el refresh inventado, Supabase lo rechazaría
        // y la respuesta traería un Set-Cookie que borra la sesión. Si no llama, no trae ninguno.
        fallos.comprobar(
          res.headers.getSetCookie().length === 0,
          `petición ${n}: la respuesta trae Set-Cookie (el proxy llamó a Supabase)`,
        );
      }
    }
    // OJO: el login de Pr NO es una señal de cupo (100 peticiones quedan por debajo de lo que lo agotaría); la señal que no
    // depende de ningún cupo es la ausencia de Set-Cookie de arriba. El login solo comprueba que nadie quedó sin entrar.
    const { correo, clave } = credenciales("Pr");
    const login = await atacar("c28", RUTAS["E-05"].path, {
      metodo: "POST",
      cuerpo: JSON.stringify({ email: correo, password: clave }),
      etiqueta: "E-05 (login de Pr tras las 100)",
    });
    fallos.comprobar(
      login.status === 204,
      `login de Pr tras las 100: esperado 204, obtenido ${describir(login)}`,
    );
    fallos.lanzar("c28");
  });
});

afterAll(() => {
  const fin = new Date();
  console.log(`Peticiones por caso (crudas y contadas): ${JSON.stringify(conteo)}`);
  console.log(`Total de peticiones del cliente: ${cliente.estado.peticiones}`);
  console.log(`MARCA nota: ${marcas.nota}`);
  console.log(`MARCA monto: ${marcas.monto}`);
  console.log(`MARCA correo: ${marcas.correo}`);
  console.log(`Inicio: ${inicio.toISOString()} · Fin: ${fin.toISOString()}`);
  const faltan = cliente.estado.cabecerasFaltantes;
  if (faltan.length > 0) {
    console.error(
      `HALLAZGO cabeceras (${faltan.length}): ${faltan
        .slice(0, 20)
        .map((f) => `${f.ruta} sin ${f.cabecera}`)
        .join(" | ")}`,
    );
  }
});

describe("no vacuidad y 5xx", () => {
  it("cada caso hizo las peticiones que debía y no hubo un solo 5xx ni cabecera ausente", () => {
    const hechas = (c: string) => conteo[c] ?? 0;
    expect(hechas("c2"), "c2 = rutas que no son GET × 4").toBe(NO_GET.length * 4);
    expect(hechas("c3")).toBe(8);
    expect(hechas("c4")).toBe(6 * 6 + 3 + 2 + 2);
    expect(hechas("c5")).toBe(4 * 2 + 2 * 2 * 4);
    expect(hechas("c6"), "c6 = rutas distintas + 3 OPTIONS").toBe(
      new Set(Object.values(RUTAS).map((r) => r.path)).size + 3,
    );
    expect(hechas("c7")).toBe(4);
    expect(hechas("c9")).toBe(4);
    expect(hechas("c11")).toBe(2);
    expect(hechas("c28"), "c28 = 100 peticiones con la cookie falsa + el login de Pr").toBe(101);
    expect(cliente.estado.hallazgos500, cliente.estado.hallazgos500.join("\n")).toEqual([]);
    expect(cliente.estado.cabecerasFaltantes).toEqual([]);
  });
});
