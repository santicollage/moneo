// F4-05a · EN-11, R54: el proxy refresca solo con ≤ 60 s, una vez, y deja cookies HttpOnly con solo tokens.
import { decodeJwt, errors, type JWTPayload } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claims,
  cookiesDeSesion,
  EMISOR,
  firmar,
  llaves,
} from "../../../../tests/autorizacion/jwt";
import {
  CONFIG_AUTH,
  errorGotrue,
  gotrueFalso,
  sesionNueva,
  type Llamada,
} from "../../../../tests/autorizacion/gotrue";
import { clienteConCookies, conSenal } from "./cliente-auth";
import { leerTokens } from "./cookie-sesion";
import { debeRefrescar, MARGEN_REFRESCO_S, refrescarSiHaceFalta } from "./refresco";

const ahoraS = () => Math.floor(Date.now() / 1000);

// T-11 [c35]: el borde de ±60 s se mide contra el reloj; si el segundo cambiaba entre armar el token y
// refrescar, «61 s» pasaba a «60 s» y la prueba fallaba al azar. Solo se congela `Date` (los plazos
// reales de las pruebas de tiempo límite siguen con los temporizadores de verdad), a mitad de un segundo.
const INSTANTE = new Date("2027-03-04T05:06:07.500Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(INSTANTE);
});
afterEach(() => {
  vi.useRealTimers();
});

async function escenario(
  quedanS: number,
  responder?: (l: Llamada) => Response | Promise<Response>,
) {
  const ll = await llaves();
  const t = ahoraS();
  const viejo = await firmar(ll.privada, claims(t, { exp: t + quedanS }));
  const nuevo = await firmar(ll.privada, claims(t, { exp: t + 3600 }));
  const g = gotrueFalso(responder ?? (() => sesionNueva(nuevo, "refresco-2", t)));
  const cookies = cookiesDeSesion({
    access_token: viejo,
    refresh_token: "refresco-1",
    expires_at: t + quedanS,
    expires_in: quedanS,
    token_type: "bearer",
  });
  const r = await refrescarSiHaceFalta(cookies, {
    crearCliente: (f, senal) => clienteConCookies(f, CONFIG_AUTH, conSenal(g.fetch, senal)),
    opciones: () => ({ emisor: EMISOR, claves: ll.jwks }),
    plazoMs: 300,
  });
  return { r, g, nuevo };
}

describe("F4-05a debeRefrescar", () => {
  it.each([
    [61, false],
    [60, true],
    [1, true],
    [0, true],
    [-86_400, true],
  ])("quedan %i s → %s", async (quedan, esperado) => {
    const ll = await llaves();
    const t = 1_800_000_000;
    expect(debeRefrescar(await firmar(ll.privada, claims(t, { exp: t + quedan })), t)).toBe(
      esperado,
    );
    expect(MARGEN_REFRESCO_S).toBe(60);
  });

  it("token ilegible o sin exp → no refresca (el verificador decidirá)", async () => {
    expect(debeRefrescar("a.b.c", 0)).toBe(false);
    const ll = await llaves();
    expect(debeRefrescar(await firmar(ll.privada, { sub: "x" }), 0)).toBe(false);
  });
});

describe("F4-05a refrescarSiHaceFalta", () => {
  it("con más de 60 s: no llama a Supabase", async () => {
    const { r, g } = await escenario(61);
    expect(r).toEqual({ estado: "no_aplica" });
    expect(g.llamadas).toHaveLength(0);
  });

  it("sin cookie o sin token de refresco: no llama a Supabase", async () => {
    const g = gotrueFalso(() => new Response(null, { status: 500 }));
    const crearCliente = (f: Parameters<typeof clienteConCookies>[0]) =>
      clienteConCookies(f, CONFIG_AUTH, g.fetch);
    expect(await refrescarSiHaceFalta([], { crearCliente })).toEqual({ estado: "no_aplica" });
    const ll = await llaves();
    const sinRefresco = cookiesDeSesion({
      access_token: await firmar(ll.privada, claims(ahoraS(), { exp: 0 })),
    });
    expect(await refrescarSiHaceFalta(sinRefresco, { crearCliente })).toEqual({
      estado: "no_aplica",
    });
    expect(g.llamadas).toHaveLength(0);
  });

  it.each([60, 1, -86_400])(
    "con %i s: refresca UNA vez con el token de refresco y deja cookies HttpOnly solo con tokens",
    async (quedan) => {
      const { r, g, nuevo } = await escenario(quedan);
      expect(r.estado).toBe("refrescada");
      expect(g.llamadas).toHaveLength(1);
      const [l] = g.llamadas;
      expect(l!.metodo).toBe("POST");
      expect(l!.url.pathname).toBe("/auth/v1/token");
      expect(l!.url.searchParams.get("grant_type")).toBe("refresh_token");
      expect(l!.cuerpo).toEqual({ refresh_token: "refresco-1" });

      if (r.estado !== "refrescada") return;
      const vivas = r.cookies.filter((c) => c.value !== "");
      expect(vivas.length).toBeGreaterThan(0);
      for (const c of vivas) {
        expect(c.name).toMatch(/^moneo-sesion(\.\d+)?$/);
        expect(c.options).toMatchObject({
          httpOnly: true,
          secure: true,
          sameSite: "lax",
          path: "/",
        });
      }
      const tokens = await leerTokens(vivas);
      expect(tokens).toEqual({ tokenAcceso: nuevo, tokenRefresco: "refresco-2" });
      // tokens-only: ni el correo ni el usuario viajan en la cookie (RNF-PRI-03).
      const texto = vivas
        .map((c) => Buffer.from(c.value.replace(/^base64-/, ""), "base64url").toString())
        .join("");
      expect(texto).not.toContain("ana@moneo.test");
      expect(r.cabeceras["Cache-Control"] ?? r.cabeceras["cache-control"] ?? "").toMatch(
        /no-store|private/,
      );
    },
  );

  it("token de refresco rechazado y acceso YA vencido → sesión cerrada (cookies borradas)", async () => {
    const { r } = await escenario(-10, () => errorGotrue(400, "refresh_token_not_found"));
    expect(r.estado).toBe("cerrada");
    if (r.estado !== "cerrada") return;
    expect(r.cookies.length).toBeGreaterThan(0);
    expect(r.cookies.every((c) => c.value === "" && c.options.maxAge === 0)).toBe(true);
  });

  it("token de refresco rechazado y acceso aún vigente → la cookie se conserva (sirve hasta su exp)", async () => {
    const { r } = await escenario(30, () => errorGotrue(400, "refresh_token_not_found"));
    expect(r.estado).toBe("fallo");
  });

  it("Supabase no responde → fallo en ≤ el plazo, sin cookies y sin seguir reintentando", async () => {
    vi.useRealTimers(); // mide un plazo real: con `Date` congelado la resta daría siempre 0
    const inicio = Date.now();
    const { r, g } = await escenario(30, () => Promise.reject(new TypeError("fetch failed")));
    expect(r).toEqual({ estado: "fallo", errorCode: "refresh_timeout" });
    expect(Date.now() - inicio).toBeLessThan(2_000);
    const hechas = g.llamadas.length;
    await new Promise((ok) => setTimeout(ok, 1_000));
    // Tras el corte, los reintentos de auth-js fallan sin llegar a la red.
    expect(g.llamadas.length).toBe(hechas);
  });
});

// ───────────────────────── F5-07d2 · caso 27: la firma se comprueba ANTES de llamar a Supabase ─────────────────────────
describe("F5-07d2 [27] el refresco comprueba la firma antes de llamar a Supabase", () => {
  type Claves = Parameters<typeof refrescarSiHaceFalta>[1] extends infer D
    ? D extends { opciones?: () => { claves: infer C } }
      ? C
      : never
    : never;

  async function conToken(
    fabricar: (ll: Awaited<ReturnType<typeof llaves>>, t: number) => Promise<string>,
    opciones: { claves?: Claves } = {},
  ) {
    const ll = await llaves();
    const t = ahoraS();
    const nuevo = await firmar(ll.privada, claims(t, { exp: t + 3600 }));
    const g = gotrueFalso(() => sesionNueva(nuevo, "refresco-2", t));
    const acceso = await fabricar(ll, t);
    const cookies = cookiesDeSesion({
      access_token: acceso,
      refresh_token: "refresco-1",
      token_type: "bearer",
      expires_at: decodeJwt(acceso).exp,
      expires_in: (decodeJwt(acceso).exp ?? t) - t,
    });
    const r = await refrescarSiHaceFalta(cookies, {
      crearCliente: (f, senal) => clienteConCookies(f, CONFIG_AUTH, conSenal(g.fetch, senal)),
      opciones: () => ({ emisor: EMISOR, claves: opciones.claves ?? ll.jwks }),
      plazoMs: 300,
    });
    return { r, g };
  }
  const vencido =
    (extra: JWTPayload = {}) =>
    (ll: Awaited<ReturnType<typeof llaves>>, t: number) =>
      firmar(ll.privada, claims(t, { exp: t - 120, ...extra }));

  const FALSOS: [string, (ll: Awaited<ReturnType<typeof llaves>>, t: number) => Promise<string>][] =
    [
      [
        "vencido y con la firma de otra clave (mismo kid)",
        async (_ll, t) => firmar((await llaves()).privada, claims(t, { exp: t - 120 })),
      ],
      [
        "vencido con alg none",
        (_ll, t) => {
          const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
          return Promise.resolve(
            `${b({ alg: "none", typ: "JWT" })}.${b(claims(t, { exp: t - 120 }))}.`,
          );
        },
      ],
      [
        "vencido firmado con HS256",
        (_ll, t) =>
          firmar(
            new TextEncoder().encode("secreto-de-prueba-de-32-bytes-o-mas!"),
            claims(t, { exp: t - 120 }),
            {
              alg: "HS256",
              kid: "k1",
            },
          ),
      ],
      [
        "vencido con un kid desconocido",
        (ll, t) =>
          firmar(ll.privada, claims(t, { exp: t - 120 }), { alg: "ES256", kid: "no-existe" }),
      ],
      ["vencido con otro emisor", vencido({ iss: "https://otro.example/auth/v1" })],
      ["vencido con otra audiencia", vencido({ aud: "otra" })],
      [
        "por vencer (30 s) pero con la firma de otra clave",
        async (_ll, t) => firmar((await llaves()).privada, claims(t, { exp: t + 30 })),
      ],
    ];

  it.each(FALSOS)("%s → 0 llamadas a Supabase y la petición sigue", async (_n, fabricar) => {
    const { r, g } = await conToken(fabricar);
    expect(r).toEqual({ estado: "no_aplica" });
    expect(g.llamadas).toHaveLength(0);
  });

  it("vencido con firma, emisor y audiencia válidos → 1 llamada y sesión refrescada", async () => {
    const { r, g } = await conToken(vencido());
    expect(r.estado).toBe("refrescada");
    expect(g.llamadas).toHaveLength(1);
  });

  it("vigente con 30 s y firma válida → 1 llamada", async () => {
    const { r, g } = await conToken((ll, t) => firmar(ll.privada, claims(t, { exp: t + 30 })));
    expect(r.estado).toBe("refrescada");
    expect(g.llamadas).toHaveLength(1);
  });

  it("con más de 60 s no se comprueba nada: ni claves ni Supabase", async () => {
    const claves = vi.fn(() => Promise.reject(new Error("no debía pedir claves")));
    const { r, g } = await conToken((ll, t) => firmar(ll.privada, claims(t, { exp: t + 3000 })), {
      claves: claves as unknown as Claves,
    });
    expect(r).toEqual({ estado: "no_aplica" });
    expect(claves).not.toHaveBeenCalled();
    expect(g.llamadas).toHaveLength(0);
  });

  it("JWKS caído (error de red o de formato) → fallo, 0 llamadas y sin cookies", async () => {
    for (const falla of [
      new errors.JWKSTimeout(),
      new errors.JWKSInvalid("x"),
      new TypeError("red"),
    ]) {
      const { r, g } = await conToken(vencido(), {
        claves: (() => Promise.reject(falla)) as unknown as Claves,
      });
      expect(r.estado).toBe("fallo");
      expect(g.llamadas).toHaveLength(0);
    }
  });

  it("JWKS que no responde → fallo dentro del plazo de refresco y 0 llamadas", async () => {
    vi.useRealTimers();
    const inicio = Date.now();
    const { r, g } = await conToken(vencido(), {
      claves: (() => new Promise(() => {})) as unknown as Claves,
    });
    expect(r).toEqual({ estado: "fallo", errorCode: "refresh_timeout" });
    expect(Date.now() - inicio).toBeLessThan(1_500);
    expect(g.llamadas).toHaveLength(0);
  });
});
