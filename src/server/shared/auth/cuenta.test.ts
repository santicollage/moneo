// F4-05b · E-02, E-03, E-04, E-05, E-08 y E-09 contra un Supabase Auth falso (HTTP real de supabase-js).
import { describe, expect, it, vi } from "vitest";
import {
  claims,
  cookiesDeSesion,
  firmar,
  llaves,
  PERFIL,
} from "../../../../tests/autorizacion/jwt";
import {
  CONFIG_AUTH,
  errorGotrue,
  gotrueFalso,
  type Llamada,
} from "../../../../tests/autorizacion/gotrue";
import { ErrorApi } from "../http/errores";
import { exigirIntento, LIMITES, registrarIntento } from "../limite";
import type { Logger } from "../log";
import {
  confirmar,
  entrar,
  NOMBRE_POR_DEFECTO,
  recuperar,
  reenviarConfirmacion,
  registrar,
  restablecer,
  type DependenciasCuenta,
} from "./cuenta";

const ORIGEN = "http://localhost:3000";
// Valores en constantes con nombre neutro (gitleaks, regla 2 de F4-04c).
const FRASE = ["una", "frase", "de", "prueba", "larga"].join("-");
const OTRA_FRASE = ["otra", "frase", "de", "prueba", "larga"].join("-");
const CORREO = "ana@moneo.test";
const INVITACION = ["invitacion", "de", "prueba"].join("-");

function logFalso() {
  const avisos: { evento: string; campos: unknown }[] = [];
  /** TODO lo que se registra, de cualquier nivel (para comprobar que algo no aparece en ningún log). */
  const todos: { nivel: string; evento: string; campos: unknown }[] = [];
  const log: Logger = {
    info: (evento, campos) => todos.push({ nivel: "info", evento, campos }),
    error: (evento, campos) => todos.push({ nivel: "error", evento, campos }),
    warn: (evento, campos) => {
      avisos.push({ evento, campos });
      todos.push({ nivel: "warn", evento, campos });
    },
  };
  return { log, avisos, todos };
}

type Arreglo = {
  responder: (l: Llamada) => Response | Promise<Response>;
  permitido?: boolean;
  exigir?: (ambito: string, clave: string) => Promise<void>;
  reiniciar?: (ambito: string, clave: string) => Promise<void>;
  perfil?: (id: string, nombre: string) => Promise<void>;
  cerrarOtras?: DependenciasCuenta["cerrarOtras"];
  permitirPorInvitacion?: DependenciasCuenta["permitirPorInvitacion"];
};

function arreglo(a: Arreglo) {
  const g = gotrueFalso(a.responder);
  const { log, avisos, todos } = logFalso();
  const intentos: string[] = [];
  const reinicios: string[] = [];
  const perfiles: [string, string][] = [];
  const invitaciones: [string, string][] = [];
  const deps: Partial<DependenciasCuenta> = {
    cfg: () => CONFIG_AUTH,
    fetch: g.fetch,
    plazoMs: 2_000,
    log,
    ip: () => "203.0.113.7",
    registrarIntento: (ambito) => {
      intentos.push(ambito);
      return Promise.resolve({ permitido: a.permitido ?? true, intento: 1, reintentoSegundos: 60 });
    },
    exigirIntento: async (ambito, clave) => {
      intentos.push(`${ambito}=${clave}`);
      await a.exigir?.(ambito, clave);
    },
    reiniciarIntentos: async (ambito, clave) => {
      reinicios.push(`${ambito}=${clave}`);
      await a.reiniciar?.(ambito, clave);
    },
    asegurarPerfil: async (id, nombre) => {
      perfiles.push([id, nombre]);
      await a.perfil?.(id, nombre);
    },
    cerrarOtras: a.cerrarOtras ?? (() => Promise.resolve()),
    permitirPorInvitacion: async (token, correo) => {
      invitaciones.push([token, correo]);
      return a.permitirPorInvitacion ? a.permitirPorInvitacion(token, correo) : true;
    },
  };
  return { deps, g, avisos, logs: todos, intentos, reinicios, perfiles, invitaciones };
}

function peticion(cuerpo: unknown, cookie?: string) {
  const peticion = new Request(`${ORIGEN}/api/v1/auth/x`, {
    method: "POST",
    headers: { origin: ORIGEN, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(cuerpo),
  });
  return {
    peticion,
    requestId: "4f1c2a9e-8b7d-4c3a-9e2f-1a2b3c4d5e6f",
    leerJson: () => peticion.json(),
  };
}

async function sesion(nombre?: unknown) {
  const ll = await llaves();
  const ahora = Math.floor(Date.now() / 1000);
  return Response.json({
    access_token: await firmar(ll.privada, claims(ahora)),
    token_type: "bearer",
    expires_in: 3600,
    expires_at: ahora + 3600,
    refresh_token: "refresco-nuevo",
    user: {
      id: PERFIL,
      aud: "authenticated",
      role: "authenticated",
      email: CORREO,
      app_metadata: { provider: "email" },
      user_metadata: nombre === undefined ? {} : { display_name: nombre },
      created_at: "2026-01-01T00:00:00Z",
    },
  });
}

const usuarioSinSesion = () =>
  Response.json({ id: PERFIL, aud: "authenticated", role: "", email: CORREO, user_metadata: {} });

async function errorDe(p: Promise<unknown>): Promise<ErrorApi> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErrorApi) return e;
    throw e;
  }
  throw new Error("no lanzó");
}

const setCookies = (r: Response) => r.headers.getSetCookie();

describe("E-02 registro (S-7, UC-01 A1/A2): solo correo, contraseña aleatoria", () => {
  it("202; signUp lleva el correo normalizado, una contraseña aleatoria y ningún nombre; NO crea perfil", async () => {
    const a = arreglo({ responder: usuarioSinSesion });
    const r = await registrar(peticion({ email: " Ana@Moneo.test " }), a.deps);
    expect(r.status).toBe(202);
    expect(await r.json()).toEqual({ status: "check_email" });
    expect(a.g.llamadas).toHaveLength(1);
    expect(a.g.llamadas[0]!.url.pathname).toBe("/auth/v1/signup");
    const cuerpo = a.g.llamadas[0]!.cuerpo as Record<string, unknown>;
    expect(cuerpo.email).toBe(CORREO);
    expect(cuerpo.data ?? {}).toEqual({}); // sin `display_name`: el nombre lo define quien abre el enlace
    expect(a.perfiles).toEqual([]);
  });

  it("25 · la contraseña es aleatoria, distinta en cada llamada, de 43 caracteres y no aparece en ningún log", async () => {
    const claves: string[] = [];
    for (let i = 0; i < 3; i++) {
      const a = arreglo({ responder: () => errorGotrue(403, "signup_not_allowed") });
      await registrar(peticion({ email: CORREO }), a.deps);
      const clave = (a.g.llamadas[0]!.cuerpo as { password: string }).password;
      expect(clave).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(JSON.stringify(a.logs)).not.toContain(clave);
      claves.push(clave);
    }
    expect(new Set(claves).size).toBe(3);
  });

  it.each([
    ["password", { password: FRASE }],
    ["displayName", { displayName: "Ana" }],
  ])(
    "25 · con `%s` en el cuerpo → 400 sin contar el límite ni llamar a Supabase",
    async (_c, extra) => {
      const a = arreglo({ responder: usuarioSinSesion });
      const e = await errorDe(registrar(peticion({ email: CORREO, ...extra }), a.deps));
      expect(e.codigo).toBe("invalid_request");
      expect(a.g.llamadas).toEqual([]);
      expect(a.intentos).toEqual([]);
    },
  );

  it("correo no permitido (el hook responde 403): 202 igual, y se anota solo el código", async () => {
    const a = arreglo({ responder: () => errorGotrue(403, "signup_not_allowed") });
    const r = await registrar(peticion({ email: CORREO }), a.deps);
    expect(r.status).toBe(202);
    expect(a.avisos).toHaveLength(1);
    expect(a.avisos[0]!.evento).toBe("auth_rejected");
    expect(JSON.stringify(a.avisos)).not.toContain("MARCADOR"); // el mensaje de Supabase no sale
    expect(JSON.stringify(a.avisos)).not.toContain(CORREO);
  });

  it("Supabase caído (5xx): no se finge éxito", async () => {
    const a = arreglo({ responder: () => errorGotrue(500, "unexpected_failure") });
    await expect(registrar(peticion({ email: CORREO }), a.deps)).rejects.not.toBeInstanceOf(
      ErrorApi,
    );
  });

  it("sin invitationToken no se toca la lista permitida", async () => {
    const a = arreglo({ responder: usuarioSinSesion });
    await registrar(peticion({ email: CORREO }), a.deps);
    expect(a.invitaciones).toEqual([]);
  });

  it("29 · el orden es: validar → límite por IP → lista permitida → signUp", async () => {
    const orden: string[] = [];
    const a = arreglo({
      responder: () => {
        orden.push("signup");
        return usuarioSinSesion();
      },
      exigir: (ambito) => {
        orden.push(ambito);
        return Promise.resolve();
      },
      permitirPorInvitacion: () => {
        orden.push("lista");
        return Promise.resolve(true);
      },
    });
    await registrar(peticion({ email: CORREO, invitationToken: INVITACION }), a.deps);
    expect(orden).toEqual(["auth_mail:ip", "lista", "signup"]);
    expect(a.intentos).toEqual(["auth_mail:ip=203.0.113.7"]);
  });

  it("26/27 · con invitationToken: la lista se consulta ANTES de signUp con el token y el correo normalizado", async () => {
    const orden: string[] = [];
    const a = arreglo({
      responder: () => {
        orden.push("signup");
        return usuarioSinSesion();
      },
      permitirPorInvitacion: () => {
        orden.push("lista");
        return Promise.resolve(true);
      },
    });
    const r = await registrar(
      peticion({ email: " Ana@Moneo.test ", invitationToken: INVITACION }),
      a.deps,
    );
    expect(r.status).toBe(202);
    expect(a.invitaciones).toEqual([[INVITACION, CORREO]]);
    expect(orden).toEqual(["lista", "signup"]);
  });

  it("27 · token válido o no: misma respuesta (estado, cabeceras y cuerpo) y signUp se llama igual", async () => {
    const respuesta = async (ok: boolean) => {
      const a = arreglo({
        responder: () => (ok ? usuarioSinSesion() : errorGotrue(403, "signup_not_allowed")),
        permitirPorInvitacion: () => Promise.resolve(ok),
      });
      const r = await registrar(peticion({ email: CORREO, invitationToken: INVITACION }), a.deps);
      expect(a.g.llamadas).toHaveLength(1);
      return { status: r.status, headers: [...r.headers.entries()], cuerpo: await r.text() };
    };
    const valido = await respuesta(true);
    expect(valido.status).toBe(202);
    expect(await respuesta(false)).toEqual(valido);
  });

  it("la base falla al consultar la lista: 500 (no se finge éxito) y no se llama a signUp", async () => {
    const a = arreglo({
      responder: usuarioSinSesion,
      permitirPorInvitacion: () => Promise.reject(new Error("base caída")),
    });
    await expect(
      registrar(peticion({ email: CORREO, invitationToken: INVITACION }), a.deps),
    ).rejects.not.toBeInstanceOf(ErrorApi);
    expect(a.g.llamadas).toEqual([]);
  });

  it("invitationToken vacío o de más de 200 caracteres: 400 sin tocar la lista ni Supabase", async () => {
    for (const invitationToken of ["", "t".repeat(201)]) {
      const a = arreglo({ responder: usuarioSinSesion });
      const e = await errorDe(registrar(peticion({ email: CORREO, invitationToken }), a.deps));
      expect(e.codigo).toBe("invalid_request");
      expect(a.invitaciones).toEqual([]);
      expect(a.g.llamadas).toEqual([]);
    }
  });
});

describe("E-03 y E-08: 202 siempre, con límite por IP y por correo (RNF-SEG-03)", () => {
  it.each([
    ["E-03", reenviarConfirmacion, "resend:email", "/auth/v1/resend"],
    ["E-08", recuperar, "recovery:email", "/auth/v1/recover"],
  ] as const)(
    "%s cuenta la IP, luego el correo, y llama a Supabase",
    async (_id, fn, ambito, ruta) => {
      const a = arreglo({ responder: () => Response.json({}) });
      const r = await fn(peticion({ email: CORREO }), a.deps);
      expect(r.status).toBe(202);
      expect(a.intentos).toEqual(["auth_mail:ip=203.0.113.7", ambito]);
      expect(a.g.llamadas.map((l) => l.url.pathname)).toEqual([ruta]);
    },
  );

  it.each([
    ["E-03", reenviarConfirmacion],
    ["E-08", recuperar],
  ] as const)("%s pasado el límite por correo: 202 y NO envía correo", async (_id, fn) => {
    const a = arreglo({ responder: () => Response.json({}), permitido: false });
    const r = await fn(peticion({ email: CORREO }), a.deps);
    expect(r.status).toBe(202);
    expect(a.g.llamadas).toEqual([]);
  });

  it.each([
    ["E-03", reenviarConfirmacion],
    ["E-08", recuperar],
  ] as const)(
    "29 · %s pasado el límite por IP: 429 sin contar el correo ni llamar a Supabase",
    async (_id, fn) => {
      const a = arreglo({
        responder: () => Response.json({}),
        exigir: () => Promise.reject(new ErrorApi("too_many_attempts", undefined, 300)),
      });
      const e = await errorDe(fn(peticion({ email: CORREO }), a.deps));
      expect(e.codigo).toBe("too_many_attempts");
      expect(e.reintentoSegundos).toBe(300);
      expect(a.g.llamadas).toEqual([]);
      expect(a.intentos).toEqual(["auth_mail:ip=203.0.113.7"]);
    },
  );

  it.each([
    ["E-03", reenviarConfirmacion],
    ["E-08", recuperar],
  ] as const)("%s con un cuerpo inválido: 400 y no cuenta nada", async (_id, fn) => {
    const a = arreglo({ responder: () => Response.json({}) });
    const e = await errorDe(fn(peticion({ email: CORREO, extra: 1 }), a.deps));
    expect(e.codigo).toBe("invalid_request");
    expect(a.intentos).toEqual([]);
  });

  it.each([
    ["E-03", reenviarConfirmacion],
    ["E-08", recuperar],
  ] as const)(
    "%s con un 4xx de Supabase que no es 429 responde 202 igual y se anota solo el código",
    async (_id, fn) => {
      const a = arreglo({ responder: () => errorGotrue(422, "validation_failed") });
      expect((await fn(peticion({ email: CORREO }), a.deps)).status).toBe(202);
      expect(a.avisos.map((x) => x.evento)).toEqual(["auth_rejected"]);
    },
  );

  it("E-08 con el límite de correo de Supabase (`over_email_send_rate_limit`) responde 202 igual", async () => {
    const a = arreglo({ responder: () => errorGotrue(429, "over_email_send_rate_limit") });
    expect((await recuperar(peticion({ email: CORREO }), a.deps)).status).toBe(202);
  });
});

describe("E-04 confirmación: el enlace del correo + nombre y contraseña de quien lo abre", () => {
  const CUERPO = { tokenHash: "abc123", type: "email", displayName: "Ana", password: FRASE };
  /** Supabase falso: /verify da una sesión (con el nombre de los metadatos que diga la prueba); /user responde `usuario`. */
  const supa =
    (
      usuario: () => Response = () => Response.json({ id: PERFIL }),
      metadatos: unknown = "Atacante",
    ) =>
    async (l: Llamada) =>
      l.url.pathname === "/auth/v1/verify" ? sesion(metadatos) : usuario();

  it("24 · en orden: verifica, UN solo cambio de contraseña con el nombre, cierra las otras, crea el perfil y fija la cookie", async () => {
    const orden: string[] = [];
    const a = arreglo({
      responder: async (l) => {
        orden.push(l.url.pathname);
        return supa()(l);
      },
      exigir: (ambito) => {
        orden.push(ambito);
        return Promise.resolve();
      },
      cerrarOtras: () => {
        orden.push("otras");
        return Promise.resolve();
      },
      perfil: () => {
        orden.push("perfil");
        return Promise.resolve();
      },
    });
    const r = await confirmar(peticion({ ...CUERPO, displayName: " Ana " }), a.deps);
    expect(r.status).toBe(204);
    expect(orden).toEqual(["auth_link:ip", "/auth/v1/verify", "/auth/v1/user", "otras", "perfil"]);
    const [verify, user] = a.g.llamadas;
    expect(verify!.cuerpo).toMatchObject({ token_hash: "abc123", type: "email" });
    expect(a.g.llamadas).toHaveLength(2);
    expect(user!.metodo).toBe("PUT");
    expect(user!.cuerpo).toEqual({ password: FRASE, data: { display_name: "Ana" } });
    expect(setCookies(r).some((x) => x.startsWith("moneo-sesion") && /HttpOnly/i.test(x))).toBe(
      true,
    );
  });

  it("23 · el cambio de contraseña usa el token de ESA sesión y las otras sesiones se cierran con él", async () => {
    const cerrar = vi.fn<DependenciasCuenta["cerrarOtras"]>(() => Promise.resolve());
    const a = arreglo({ responder: supa(), cerrarOtras: cerrar });
    await confirmar(peticion(CUERPO), a.deps);
    const token = a.g.llamadas[1]!.cabeceras.get("authorization")!.replace("Bearer ", "");
    expect(token.split(".")).toHaveLength(3);
    expect(cerrar).toHaveBeenCalledWith(token, expect.anything());
  });

  it("24 · el perfil lleva el nombre del cuerpo, no el de los metadatos que dejó otra persona", async () => {
    const a = arreglo({ responder: supa(() => Response.json({ id: PERFIL }), "Atacante") });
    await confirmar(peticion(CUERPO), a.deps);
    expect(a.perfiles).toEqual([[PERFIL, "Ana"]]);
  });

  it("borra los trozos de una sesión vieja que la nueva no reemplaza", async () => {
    const a = arreglo({ responder: supa() });
    const viejas = cookiesDeSesion({ access_token: "x".repeat(5000), refresh_token: "r" }, 3000);
    expect(viejas.map((c) => c.name)).toContain("moneo-sesion.1");
    const cab = viejas.map((c) => `${c.name}=${c.value}`).join("; ");
    const r = await confirmar(peticion(CUERPO, cab), a.deps);
    const c = setCookies(r);
    const borradas = c.filter((x) => /Max-Age=0/i.test(x)).map((x) => x.split("=")[0]);
    const escritas = c.filter((x) => !/Max-Age=0/i.test(x)).map((x) => x.split("=")[0]);
    for (const v of viejas.map((x) => x.name)) {
      expect(escritas.includes(v) || borradas.includes(v), `${v} quedaría viva`).toBe(true);
    }
  });

  it.each([
    ["nombre vacío", { displayName: "   " }],
    ["nombre con carácter de control", { displayName: "A\u0000na" }],
    ["nombre de más de 60 caracteres", { displayName: "x".repeat(61) }],
    ["sin nombre", { displayName: undefined }],
    ["contraseña de 14 caracteres", { password: "a".repeat(14) }],
    ["contraseña de más de 72 bytes", { password: "ñ".repeat(37) }],
    ["sin contraseña", { password: undefined }],
    ["un campo de más", { extra: 1 }],
    ["tokenHash con caracteres raros", { tokenHash: "a b<" }],
    ["enlace de recuperación", { type: "recovery" }],
  ])("24 · %s → 400 sin gastar el enlace ni contar el límite", async (_c, cambio) => {
    const a = arreglo({ responder: supa() });
    const e = await errorDe(confirmar(peticion({ ...CUERPO, ...cambio }), a.deps));
    expect(e.codigo).toBe("invalid_request");
    expect(a.g.llamadas).toEqual([]);
    expect(a.intentos).toEqual([]);
    expect(a.perfiles).toEqual([]);
  });

  it("29 · pasado el límite por IP: 429 con Retry-After y el enlace no se gasta", async () => {
    const a = arreglo({
      responder: supa(),
      exigir: () => Promise.reject(new ErrorApi("too_many_attempts", undefined, 400)),
    });
    const e = await errorDe(confirmar(peticion(CUERPO), a.deps));
    expect(e.codigo).toBe("too_many_attempts");
    expect(e.reintentoSegundos).toBe(400);
    expect(a.g.llamadas).toEqual([]);
  });

  it("24 · enlace vencido o usado (4xx) → 400 link_invalid, sin cambiar nada ni perfil", async () => {
    const a = arreglo({ responder: () => errorGotrue(403, "otp_expired") });
    const e = await errorDe(confirmar(peticion(CUERPO), a.deps));
    expect(e.codigo).toBe("link_invalid");
    expect(a.g.llamadas.map((l) => l.url.pathname)).toEqual(["/auth/v1/verify"]);
    expect(a.perfiles).toEqual([]);
  });

  it.each([
    ["same_password", 422],
    ["weak_password", 422],
  ])(
    "24 · si Supabase rechaza la contraseña (%s) → 400 con la regla, sin cerrar sesiones ni cookie",
    async (codigo, estado) => {
      const cerrar = vi.fn<DependenciasCuenta["cerrarOtras"]>(() => Promise.resolve());
      const a = arreglo({
        responder: supa(() => errorGotrue(estado, codigo)),
        cerrarOtras: cerrar,
      });
      const e = await errorDe(confirmar(peticion(CUERPO), a.deps));
      expect(e.codigo).toBe("invalid_request");
      expect(e.extensiones?.errors).toEqual([{ field: "password", rule: codigo }]);
      expect(cerrar).not.toHaveBeenCalled();
      expect(a.perfiles).toEqual([]);
    },
  );

  it("24 · si el cambio de contraseña falla por otra razón → 500 y no hay cookie ni perfil", async () => {
    const cerrar = vi.fn<DependenciasCuenta["cerrarOtras"]>(() => Promise.resolve());
    const a = arreglo({
      responder: supa(() => errorGotrue(500, "unexpected_failure")),
      cerrarOtras: cerrar,
    });
    await expect(confirmar(peticion(CUERPO), a.deps)).rejects.not.toBeInstanceOf(ErrorApi);
    expect(cerrar).not.toHaveBeenCalled();
    expect(a.perfiles).toEqual([]);
  });

  it("30 · un 429 en el cambio de contraseña NO es `busy`: el enlace ya se gastó y «reintenta» sería falso", async () => {
    const a = arreglo({ responder: supa(() => errorGotrue(429, "over_request_rate_limit")) });
    const falla = await confirmar(peticion(CUERPO), a.deps).then(
      () => null,
      (e: unknown) => e,
    );
    expect(falla).not.toBeNull();
    expect(falla).not.toBeInstanceOf(ErrorApi);
    expect(a.perfiles).toEqual([]);
  });

  it("24 · si cerrar las otras sesiones falla → se propaga (500), sin perfil ni cookie", async () => {
    const a = arreglo({
      responder: supa(),
      cerrarOtras: () => Promise.reject(new Error("logout")),
    });
    await expect(confirmar(peticion(CUERPO), a.deps)).rejects.toThrow("logout");
    expect(a.perfiles).toEqual([]);
  });

  it("24 · si crear el perfil falla, no hay respuesta con cookie (se propaga el error)", async () => {
    const a = arreglo({ responder: supa(), perfil: () => Promise.reject(new Error("db")) });
    await expect(confirmar(peticion(CUERPO), a.deps)).rejects.toThrow("db");
  });
});

describe("E-05 login (DN-2, M-14)", () => {
  it("cuenta IP y cuenta ANTES de llamar a Supabase, con el correo normalizado", async () => {
    const orden: string[] = [];
    const a = arreglo({
      responder: (l) => {
        orden.push(l.url.pathname);
        return sesion("Ana");
      },
      exigir: (ambito) => {
        orden.push(ambito);
        return Promise.resolve();
      },
    });
    const r = await entrar(peticion({ email: " ANA@moneo.test", password: FRASE }), a.deps);
    expect(r.status).toBe(204);
    expect(orden).toEqual(["login:ip", "login:account", "/auth/v1/token"]);
    expect(a.intentos).toEqual(["login:ip=203.0.113.7", `login:account=${CORREO}`]);
    expect(a.perfiles).toEqual([[PERFIL, "Ana"]]);
    expect(setCookies(r).some((x) => x.startsWith("moneo-sesion"))).toBe(true);
  });

  it("pasado el límite: 429 y NO se prueba la contraseña", async () => {
    const a = arreglo({
      responder: () => sesion("Ana"),
      exigir: (ambito) =>
        ambito === "login:account"
          ? Promise.reject(new ErrorApi("too_many_attempts", undefined, 120))
          : Promise.resolve(),
    });
    const e = await errorDe(entrar(peticion({ email: CORREO, password: FRASE }), a.deps));
    expect(e.codigo).toBe("too_many_attempts");
    expect(e.reintentoSegundos).toBe(120);
    expect(a.g.llamadas).toEqual([]);
  });

  it("credenciales incorrectas → 401 invalid_credentials, sin perfil", async () => {
    const a = arreglo({ responder: () => errorGotrue(400, "invalid_credentials") });
    const e = await errorDe(entrar(peticion({ email: CORREO, password: OTRA_FRASE }), a.deps));
    expect(e.codigo).toBe("invalid_credentials");
    expect(a.perfiles).toEqual([]);
  });

  it("correo sin confirmar → 403 email_not_confirmed", async () => {
    const a = arreglo({ responder: () => errorGotrue(400, "email_not_confirmed") });
    const e = await errorDe(entrar(peticion({ email: CORREO, password: FRASE }), a.deps));
    expect(e.codigo).toBe("email_not_confirmed");
  });

  it("Supabase caído → error inesperado (500), no 401", async () => {
    const a = arreglo({ responder: () => errorGotrue(503, "unexpected_failure") });
    await expect(
      entrar(peticion({ email: CORREO, password: FRASE }), a.deps),
    ).rejects.not.toBeInstanceOf(ErrorApi);
  });

  it("login correcto: borra los fallos de ESA cuenta y no toca el contador de la IP (F4-05c)", async () => {
    const a = arreglo({ responder: () => sesion("Ana") });
    await entrar(peticion({ email: " ANA@moneo.test", password: FRASE }), a.deps);
    expect(a.reinicios).toEqual([`login:account=${CORREO}`]);
  });

  it("los logins que fallan no reinician nada: 401, 403 sin confirmar, 429 y caída de Supabase", async () => {
    const casos: [string, () => Response | Promise<Response>, boolean][] = [
      ["credenciales", () => errorGotrue(400, "invalid_credentials"), false],
      ["sin confirmar", () => errorGotrue(400, "email_not_confirmed"), false],
      ["Supabase caído", () => errorGotrue(503, "unexpected_failure"), false],
    ];
    for (const [, responder] of casos) {
      const a = arreglo({ responder });
      await entrar(peticion({ email: CORREO, password: FRASE }), a.deps).catch(() => {});
      expect(a.reinicios).toEqual([]);
    }
    const limitado = arreglo({
      responder: () => sesion("Ana"),
      exigir: () => Promise.reject(new ErrorApi("too_many_attempts", undefined, 60)),
    });
    await entrar(peticion({ email: CORREO, password: FRASE }), limitado.deps).catch(() => {});
    expect(limitado.reinicios).toEqual([]);
  });

  it("si el borrado del contador falla, la persona igual entra y queda anotado sin datos", async () => {
    const a = arreglo({
      responder: () => sesion("Ana"),
      reiniciar: () => Promise.reject(new Error(`falla con ${CORREO}`)),
    });
    const r = await entrar(peticion({ email: CORREO, password: FRASE }), a.deps);
    expect(r.status).toBe(204);
    expect(a.perfiles).toHaveLength(1);
    expect(a.avisos).toHaveLength(1);
    expect(a.avisos[0]?.evento).toBe("login_counter_reset_failed");
    expect(JSON.stringify(a.avisos[0])).not.toContain(CORREO);
  });

  it("nombre alterado en los metadatos → la reparación del perfil usa el nombre por defecto", async () => {
    const a = arreglo({ responder: () => sesion("x".repeat(61)) });
    await entrar(peticion({ email: CORREO, password: FRASE }), a.deps);
    expect(a.perfiles).toEqual([[PERFIL, NOMBRE_POR_DEFECTO]]);
  });

  it("repara un perfil que falte: asegurarPerfil corre en cada login", async () => {
    const a = arreglo({ responder: () => sesion("Ana") });
    await entrar(peticion({ email: CORREO, password: FRASE }), a.deps);
    await entrar(peticion({ email: CORREO, password: FRASE }), a.deps);
    expect(a.perfiles).toHaveLength(2);
  });
});

describe("E-09 restablecer con token_hash + contraseña (F4-05b-D4)", () => {
  /** Supabase falso: /verify da una sesión; /user responde según `usuario`. */
  const supa = (usuario: () => Response) => async (l: Llamada) =>
    l.url.pathname === "/auth/v1/verify" ? sesion("Rita") : usuario();

  it("verifica el enlace, cambia la contraseña con ESE token, cierra las otras y deja la cookie", async () => {
    const cerrar = vi.fn<DependenciasCuenta["cerrarOtras"]>(() => Promise.resolve());
    const a = arreglo({
      responder: supa(() => Response.json({ id: PERFIL })),
      cerrarOtras: cerrar,
    });
    const r = await restablecer(peticion({ tokenHash: "abc123", password: OTRA_FRASE }), a.deps);
    expect(r.status).toBe(204);
    const [verify, user] = a.g.llamadas;
    expect(verify!.cuerpo).toMatchObject({ token_hash: "abc123", type: "recovery" });
    expect(user!.metodo).toBe("PUT");
    expect(user!.url.pathname).toBe("/auth/v1/user");
    expect(user!.cuerpo).toEqual({ password: OTRA_FRASE });
    const token = user!.cabeceras.get("authorization")!.replace("Bearer ", "");
    expect(cerrar).toHaveBeenCalledWith(token, expect.anything());
    expect(a.perfiles).toEqual([[PERFIL, "Rita"]]);
    expect(setCookies(r).some((x) => x.startsWith("moneo-sesion"))).toBe(true);
  });

  it("DN-1 se valida ANTES de gastar el enlace: 14 caracteres → 400 sin llamar a Supabase", async () => {
    const a = arreglo({ responder: supa(() => Response.json({})) });
    const e = await errorDe(
      restablecer(peticion({ tokenHash: "abc123", password: "a".repeat(14) }), a.deps),
    );
    expect(e.codigo).toBe("invalid_request");
    expect(a.g.llamadas).toEqual([]);
  });

  it("enlace vencido o usado → 400 link_invalid, sin cambiar nada", async () => {
    const a = arreglo({ responder: () => errorGotrue(403, "otp_expired") });
    const e = await errorDe(
      restablecer(peticion({ tokenHash: "abc123", password: OTRA_FRASE }), a.deps),
    );
    expect(e.codigo).toBe("link_invalid");
    expect(a.g.llamadas.map((l) => l.url.pathname)).toEqual(["/auth/v1/verify"]);
  });

  it("misma contraseña → 400 con la regla, sin cerrar sesiones ni cookie", async () => {
    const cerrar = vi.fn<DependenciasCuenta["cerrarOtras"]>(() => Promise.resolve());
    const a = arreglo({
      responder: supa(() => errorGotrue(422, "same_password")),
      cerrarOtras: cerrar,
    });
    const e = await errorDe(
      restablecer(peticion({ tokenHash: "abc123", password: OTRA_FRASE }), a.deps),
    );
    expect(e.extensiones?.errors).toEqual([{ field: "password", rule: "same_password" }]);
    expect(cerrar).not.toHaveBeenCalled();
  });

  it("si cerrar las otras sesiones falla → se propaga (500), no 204", async () => {
    const a = arreglo({
      responder: supa(() => Response.json({ id: PERFIL })),
      cerrarOtras: () => Promise.reject(new Error("logout")),
    });
    await expect(
      restablecer(peticion({ tokenHash: "abc123", password: OTRA_FRASE }), a.deps),
    ).rejects.toThrow("logout");
  });
});

describe("E-09: límite por IP compartido con E-04 y el enlace sin gastar si el cuerpo no vale", () => {
  const supa = async (l: Llamada) =>
    l.url.pathname === "/auth/v1/verify" ? sesion("Rita") : Response.json({ id: PERFIL });

  it("29 · cuenta `auth_link:ip` DESPUÉS de validar y ANTES de verificar el enlace", async () => {
    const orden: string[] = [];
    const a = arreglo({
      responder: async (l) => {
        orden.push(l.url.pathname);
        return supa(l);
      },
      exigir: (ambito) => {
        orden.push(ambito);
        return Promise.resolve();
      },
    });
    await restablecer(peticion({ tokenHash: "abc123", password: OTRA_FRASE }), a.deps);
    expect(orden.slice(0, 2)).toEqual(["auth_link:ip", "/auth/v1/verify"]);
  });

  it("29 · pasado el límite: 429 y el enlace no se gasta; un cuerpo inválido da 400 y no cuenta", async () => {
    const limitado = arreglo({
      responder: supa,
      exigir: () => Promise.reject(new ErrorApi("too_many_attempts", undefined, 200)),
    });
    const e = await errorDe(
      restablecer(peticion({ tokenHash: "abc123", password: OTRA_FRASE }), limitado.deps),
    );
    expect(e.codigo).toBe("too_many_attempts");
    expect(limitado.g.llamadas).toEqual([]);

    const invalido = arreglo({ responder: supa });
    const e2 = await errorDe(
      restablecer(peticion({ tokenHash: "abc123", password: "a".repeat(14) }), invalido.deps),
    );
    expect(e2.codigo).toBe("invalid_request");
    expect(invalido.intentos).toEqual([]);
  });

  it("30 · un 429 en el cambio de contraseña NO es `busy`", async () => {
    const a = arreglo({
      responder: (l) =>
        l.url.pathname === "/auth/v1/verify"
          ? sesion("Rita")
          : errorGotrue(429, "over_request_rate_limit"),
    });
    const falla = await restablecer(
      peticion({ tokenHash: "abc123", password: OTRA_FRASE }),
      a.deps,
    ).then(
      () => null,
      (e: unknown) => e,
    );
    expect(falla).not.toBeNull();
    expect(falla).not.toBeInstanceOf(ErrorApi);
  });
});

describe("29 · los dos límites por IP (E-02, E-03 y E-08 comparten uno; E-04 y E-09, otro)", () => {
  /** Contadores en memoria con el límite REAL: el 11.º intento de un ámbito se pasa. */
  function conLimiteReal(a: ReturnType<typeof arreglo>) {
    const cuentas = new Map<string, number>();
    const incrementar = (scope: string, hash: Uint8Array) => {
      const k = `${scope}:${Buffer.from(hash).toString("hex")}`;
      const n = (cuentas.get(k) ?? 0) + 1;
      cuentas.set(k, n);
      return Promise.resolve(n);
    };
    const reloj = { llave: () => "l".repeat(32), ahora: () => 1_800_000_000_000, incrementar };
    return {
      ...a.deps,
      exigirIntento: (ambito, clave) => exigirIntento(ambito, clave, reloj),
      registrarIntento: (ambito, clave) => registrarIntento(ambito, clave, reloj),
    } satisfies Partial<DependenciasCuenta>;
  }
  const correoN = (i: number) => `persona${i}@moneo.test`;
  const supaBueno = async (l: Llamada) =>
    l.url.pathname === "/auth/v1/verify" ? sesion("Rita") : Response.json({ id: PERFIL });

  it("la 11.ª petición de E-02, E-03 y E-08 juntas → 429 con Retry-After, con correo registrado o inventado, sin llamar a Supabase", async () => {
    const a = arreglo({ responder: () => Response.json({}) });
    const deps = conLimiteReal(a);
    for (let i = 0; i < 4; i++) await registrar(peticion({ email: correoN(i) }), deps);
    for (let i = 4; i < 7; i++) await reenviarConfirmacion(peticion({ email: correoN(i) }), deps);
    for (let i = 7; i < 10; i++) await recuperar(peticion({ email: correoN(i) }), deps);
    const antes = a.g.llamadas.length;
    expect(antes).toBe(10);
    for (const [fn, correo] of [
      [registrar, "registrado@moneo.test"],
      [reenviarConfirmacion, "inventado@moneo.test"],
      [recuperar, "otro@moneo.test"],
    ] as const) {
      const e = await errorDe(fn(peticion({ email: correo }), deps));
      expect(e.codigo).toBe("too_many_attempts");
      expect(e.reintentoSegundos).toBeGreaterThanOrEqual(1);
      expect(e.reintentoSegundos).toBeLessThanOrEqual(900);
    }
    expect(a.g.llamadas).toHaveLength(antes);
  });

  it("E-04 y E-09 comparten otro tope de 10; no se tocan con el de correo", async () => {
    const a = arreglo({ responder: supaBueno });
    const deps = conLimiteReal(a);
    for (let i = 0; i < 5; i++) {
      await confirmar(
        peticion({ tokenHash: `h${i}`, type: "email", displayName: "Ana", password: FRASE }),
        deps,
      );
      await restablecer(peticion({ tokenHash: `r${i}`, password: OTRA_FRASE }), deps);
    }
    const antes = a.g.llamadas.length;
    for (const fn of [
      () =>
        confirmar(
          peticion({ tokenHash: "x", type: "email", displayName: "Ana", password: FRASE }),
          deps,
        ),
      () => restablecer(peticion({ tokenHash: "y", password: OTRA_FRASE }), deps),
    ]) {
      expect((await errorDe(fn())).codigo).toBe("too_many_attempts");
    }
    expect(a.g.llamadas).toHaveLength(antes);
    // El tope de correo sigue libre: E-08 todavía pasa.
    expect((await recuperar(peticion({ email: correoN(1) }), deps)).status).toBe(202);
  });

  it("otra IP no se ve afectada, y agotar el tope de enlaces no toca el de correo", async () => {
    const a = arreglo({ responder: supaBueno });
    const deps = conLimiteReal(a);
    for (let i = 0; i < 10; i++) {
      await restablecer(peticion({ tokenHash: `r${i}`, password: OTRA_FRASE }), deps);
    }
    expect(
      (await errorDe(restablecer(peticion({ tokenHash: "z", password: OTRA_FRASE }), deps))).codigo,
    ).toBe("too_many_attempts");
    // El tope de correo (E-02, E-03, E-08) sigue libre.
    expect((await registrar(peticion({ email: CORREO }), deps)).status).toBe(202);
    // Otra IP tiene su propio contador.
    const otraIp = { ...deps, ip: () => "198.51.100.77" };
    expect(
      (await restablecer(peticion({ tokenHash: "w", password: OTRA_FRASE }), otraIp)).status,
    ).toBe(204);
  });

  it("un cuerpo inválido da 400 y no gasta el tope", async () => {
    const a = arreglo({ responder: () => Response.json({}) });
    const deps = conLimiteReal(a);
    for (let i = 0; i < 12; i++) {
      expect((await errorDe(registrar(peticion({ email: "no-es-correo" }), deps))).codigo).toBe(
        "invalid_request",
      );
    }
    expect((await registrar(peticion({ email: CORREO }), deps)).status).toBe(202);
  });

  it("los ámbitos existen con 10 intentos en 15 minutos", () => {
    expect(LIMITES["auth_mail:ip"]).toEqual({ maximo: 10, ventanaSegundos: 900 });
    expect(LIMITES["auth_link:ip"]).toEqual({ maximo: 10, ventanaSegundos: 900 });
  });
});

describe("30 · un 429 de Supabase que no es del correo → 503 `busy` con Retry-After y `auth_rejected`", () => {
  const CASOS = [
    ["E-02", (d: Partial<DependenciasCuenta>) => registrar(peticion({ email: CORREO }), d)],
    [
      "E-03",
      (d: Partial<DependenciasCuenta>) => reenviarConfirmacion(peticion({ email: CORREO }), d),
    ],
    [
      "E-04",
      (d: Partial<DependenciasCuenta>) =>
        confirmar(
          peticion({ tokenHash: "abc123", type: "email", displayName: "Ana", password: FRASE }),
          d,
        ),
    ],
    [
      "E-05",
      (d: Partial<DependenciasCuenta>) => entrar(peticion({ email: CORREO, password: FRASE }), d),
    ],
    ["E-08", (d: Partial<DependenciasCuenta>) => recuperar(peticion({ email: CORREO }), d)],
    [
      "E-09",
      (d: Partial<DependenciasCuenta>) =>
        restablecer(peticion({ tokenHash: "abc123", password: OTRA_FRASE }), d),
    ],
  ] as const;

  it.each(CASOS)("%s · con `over_request_rate_limit`", async (_id, llamar) => {
    const a = arreglo({ responder: () => errorGotrue(429, "over_request_rate_limit") });
    const e = await errorDe(llamar(a.deps));
    expect(e.codigo).toBe("busy");
    expect(e.reintentoSegundos).toBe(60);
    expect(a.avisos.map((x) => x.evento)).toEqual(["auth_rejected"]);
    expect(JSON.stringify(a.avisos)).toContain("over_request_rate_limit");
    expect(a.perfiles).toEqual([]);
  });

  it.each(CASOS)("%s · con un 429 sin código", async (_id, llamar) => {
    const a = arreglo({ responder: () => Response.json({ msg: "MARCADOR" }, { status: 429 }) });
    const e = await errorDe(llamar(a.deps));
    expect(e.codigo).toBe("busy");
    expect(e.reintentoSegundos).toBe(60);
    expect(a.avisos.map((x) => x.evento)).toEqual(["auth_rejected"]);
    expect(JSON.stringify(a.avisos)).not.toContain("MARCADOR");
  });

  it.each(CASOS.filter(([id]) => ["E-02", "E-03", "E-08"].includes(id)))(
    "%s · con `over_email_send_rate_limit` sigue en 202 (depende del correo)",
    async (_id, llamar) => {
      const a = arreglo({ responder: () => errorGotrue(429, "over_email_send_rate_limit") });
      expect((await llamar(a.deps)).status).toBe(202);
    },
  );

  it("E-05 con un 429 general no reinicia ni cuenta nada más que los dos intentos previos", async () => {
    const a = arreglo({ responder: () => errorGotrue(429, "over_request_rate_limit") });
    await errorDe(entrar(peticion({ email: CORREO, password: FRASE }), a.deps));
    expect(a.intentos).toEqual(["login:ip=203.0.113.7", `login:account=${CORREO}`]);
    expect(a.reinicios).toEqual([]);
  });

  it("E-05 con un 400 de credenciales sigue siendo 401 (el 429 no cambia lo demás)", async () => {
    const a = arreglo({ responder: () => errorGotrue(400, "invalid_credentials") });
    const e = await errorDe(entrar(peticion({ email: CORREO, password: FRASE }), a.deps));
    expect(e.codigo).toBe("invalid_credentials");
  });
});
