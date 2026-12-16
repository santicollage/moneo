/**
 * F4-05b · «Hecho cuando» contra Supabase LOCAL con Mailpit (`pnpm test:auth-local`; manual).
 *
 *   1. Un correo no permitido recibe 202 por E-02 y no se crea usuario ni perfil.
 *   2. Un `signUp` directo con la clave publicable (saltándose E-02) lo rechaza el hook S-7.
 *   3. Confirmación completa (F5-07d2): E-02 solo con el correo → correo en Mailpit → E-04 con el enlace,
 *      el nombre y la contraseña que elige quien lo abre → cookie y perfil con ese nombre; el mismo
 *      enlace no sirve dos veces; antes de confirmar, cualquier contraseña da 401.
 *   4. Recuperación completa (F4-05b-D4): E-08 → correo → E-09 con el token_hash y la contraseña
 *      nueva → cierra las otras sesiones y deja dentro → la vieja ya no entra y la nueva sí; el
 *      enlace no sirve dos veces ni abre sesión por E-04.
 *   5. F5-01c (casos 26 y 28): un correo que NO estaba en la lista se registra con un token de
 *      invitación vigente → el hook lo deja pasar → confirma → tiene perfil y NO es miembro del
 *      espacio (EN-2: vuelve a abrir el enlace y acepta con E-17).
 *
 *   6. F5-07d2 (casos 23a, 23b y 24): quien registra el correo de otra persona (antes o después de E-02) no
 *      deja su contraseña ni su nombre; un nombre o contraseña inválidos no gastan el enlace; si falla el cambio de contraseña
 *      o el cierre de otras sesiones no sale cookie y E-08 + E-09 permiten entrar.
 *
 * Usa las funciones de los Route Handlers (`cuenta.ts`) con el Supabase y el Postgres locales de
 * verdad; solo el contador de intentos y el perfil se conectan a mano como `moneo_app`.
 * Requisitos: los de `sesion-real.test.ts` más TEST_APP_DATABASE_URL.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createRemoteJWKSet } from "jose";
import { afterAll, describe, expect, it } from "vitest";
import {
  confirmar,
  entrar,
  recuperar,
  registrar,
  restablecer,
  type DependenciasCuenta,
} from "@/server/shared/auth/cuenta";
import { leerTokens, parseCookieHeader } from "@/server/shared/auth/cookie-sesion";
import { crearVerificadorJwt } from "@/server/shared/auth/verificador-jwt";
import { crearPrisma } from "@/server/shared/db/client";
import { permitirPorInvitacion } from "@/server/shared/db/lista-permitida";
import { asegurarPerfil } from "@/server/shared/db/perfil";
import { incrementarIntento } from "@/server/shared/db/intentos";
import { ErrorApi } from "@/server/shared/http/errores";
import { exigirIntento, registrarIntento } from "@/server/shared/limite";
import { crearLogger } from "@/server/shared/log";
import {
  cookieDe,
  dueno,
  esperarEnlace,
  type Enlace,
  permitir,
  quitarPermiso,
  usuariosConCorreo,
} from "./_comun";

const URL_SUPA = process.env.TEST_SUPABASE_URL;
const CLAVE = process.env.TEST_SUPABASE_PUBLISHABLE_KEY;
const URL_APP = process.env.TEST_APP_DATABASE_URL;
if (!URL_SUPA || !CLAVE || !URL_APP) {
  throw new Error(
    "Faltan TEST_SUPABASE_URL, TEST_SUPABASE_PUBLISHABLE_KEY o TEST_APP_DATABASE_URL.",
  );
}
const ORIGEN = "http://localhost:3000";
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CFG = { url: URL_SUPA, clavePublica: CLAVE, cookiesSeguras: false };
const prisma = crearPrisma(
  { url: URL_APP, local: true, ca: undefined },
  crearLogger(() => {}),
);
const verificar = crearVerificadorJwt(() => ({
  emisor: `${URL_SUPA}/auth/v1`,
  claves: createRemoteJWKSet(new URL(`${URL_SUPA}/auth/v1/.well-known/jwks.json`)),
}));

const deps: Partial<DependenciasCuenta> = {
  cfg: () => CFG,
  ip: () => randomUUID(), // cada llamada «desde otra IP»: el límite por IP no interfiere aquí
  log: crearLogger(() => {}),
  asegurarPerfil: (id, nombre) => asegurarPerfil(id, nombre, prisma),
  permitirPorInvitacion: (t, c) => permitirPorInvitacion(t, c, prisma),
  registrarIntento: (a, c) =>
    registrarIntento(a, c, {
      llave: () => LLAVE,
      incrementar: (s, h, i) => incrementarIntento(s, h, i, prisma),
    }),
  exigirIntento: (a, c) =>
    exigirIntento(a, c, {
      llave: () => LLAVE,
      incrementar: (s, h, i) => incrementarIntento(s, h, i, prisma),
    }),
};

const creados: string[] = [];
const nuevoCorreo = (p: string) => {
  const c = `f405b-${p}-${randomUUID()}@moneo.test`;
  creados.push(c);
  return c;
};
const frase = () => randomBytes(18).toString("base64url"); // 24 caracteres
const pet = (cuerpo: unknown, cookie?: string) => {
  const peticion = new Request(`${ORIGEN}/api/v1/auth/x`, {
    method: "POST",
    headers: { origin: ORIGEN, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(cuerpo),
  });
  return { peticion, requestId: randomUUID(), leerJson: () => peticion.json() };
};
async function codigoDe(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    if (e instanceof ErrorApi) return e.codigo;
    throw e;
  }
}
const perfilDe = async (id: string) =>
  (
    await dueno.query<{ display_name: string }>(`SELECT display_name FROM profile WHERE id = $1`, [
      id,
    ])
  ).rows[0];
const conCookie = (cookie: string) => new Request(`${ORIGEN}/api/v1/me`, { headers: { cookie } });

afterAll(async () => {
  for (const c of creados) await quitarPermiso(c);
  await prisma.$disconnect();
  await dueno.end();
});

describe("F4-05b registro, confirmación y recuperación contra Supabase local", () => {
  it("1. correo NO permitido: 202 por E-02 y no se crea usuario", async () => {
    const correo = nuevoCorreo("no");
    const r = await registrar(pet({ email: correo }), deps);
    expect(r.status).toBe(202);
    expect(await usuariosConCorreo(correo)).toBe(0);
  });

  it("2. signUp directo con la clave publicable: lo rechaza el hook", async () => {
    const correo = nuevoCorreo("directo");
    const supa = createClient(URL_SUPA, CLAVE, { auth: { persistSession: false } });
    const { error } = await supa.auth.signUp({ email: correo, password: frase() });
    expect(error, "el hook S-7 no rechazó el registro directo").not.toBeNull();
    expect(error!.status).toBeGreaterThanOrEqual(400);
    expect(error!.status).toBeLessThan(500);
    expect(await usuariosConCorreo(correo)).toBe(0);
  });

  it("3. confirmación completa: nombre y contraseña los define quien abre el enlace; perfil creado al confirmar", async () => {
    const correo = nuevoCorreo("si");
    const clave = frase();
    await permitir(correo);
    expect((await registrar(pet({ email: correo }), deps)).status).toBe(202);
    expect(await usuariosConCorreo(correo)).toBe(1);

    // Antes de confirmar nadie conoce una contraseña: cualquiera da 401 (no revela que la cuenta existe).
    expect(await codigoDe(entrar(pet({ email: correo, password: frase() }), deps))).toBe(
      "invalid_credentials",
    );

    const enlace = await esperarEnlace(correo, "Confirma tu correo");
    expect(enlace.type).toBe("email");
    const r = await confirmar(pet({ ...enlace, displayName: "Ana Prueba", password: clave }), deps);
    expect(r.status).toBe(204);
    const cookie = cookieDe(r);
    const s = await verificar(conCookie(cookie));
    expect(s?.correo).toBe(correo);
    expect((await perfilDe(s!.profileId))?.display_name).toBe("Ana Prueba");

    // El mismo enlace no sirve dos veces.
    expect(
      await codigoDe(
        confirmar(pet({ ...enlace, displayName: "Ana Prueba", password: clave }), deps),
      ),
    ).toBe("link_invalid");
    // Y ya puede entrar con la contraseña que eligió.
    expect((await entrar(pet({ email: correo, password: clave }), deps)).status).toBe(204);
  });

  it("4. recuperación completa: E-08 → E-09 (token_hash + contraseña) → solo la nueva entra", async () => {
    const correo = nuevoCorreo("rec");
    const vieja = frase();
    const nueva = frase();
    await permitir(correo);
    await registrar(pet({ email: correo }), deps);
    const vistos = new Set<string>();
    await confirmar(
      pet({
        ...(await esperarEnlace(correo, "Confirma tu correo", vistos)),
        displayName: "Rita",
        password: vieja,
      }),
      deps,
    );
    // Otra sesión abierta (otro teléfono) que E-09 debe cerrar.
    const otro = await entrar(pet({ email: correo, password: vieja }), deps);
    const cookieOtro = cookieDe(otro);

    expect((await recuperar(pet({ email: correo }), deps)).status).toBe(202);
    const enlace = await esperarEnlace(correo, "Restablece tu contraseña", vistos);
    expect(enlace.type).toBe("recovery");
    // El enlace de recuperación no abre sesión por E-04 (sin gastarlo: falla la validación).
    expect(await codigoDe(confirmar(pet(enlace), deps))).toBe("invalid_request");

    const r = await restablecer(pet({ tokenHash: enlace.tokenHash, password: nueva }), deps);
    expect(r.status).toBe(204);
    const s = await verificar(conCookie(cookieDe(r)));
    expect(s?.correo).toBe(correo);
    expect(
      await codigoDe(restablecer(pet({ tokenHash: enlace.tokenHash, password: frase() }), deps)),
    ).toBe("link_invalid");
    expect(await codigoDe(entrar(pet({ email: correo, password: vieja }), deps))).toBe(
      "invalid_credentials",
    );
    expect((await entrar(pet({ email: correo, password: nueva }), deps)).status).toBe(204);

    // La otra sesión quedó cerrada: su token de refresco ya no sirve (su JWT vive hasta su exp, R57).
    const t = await leerTokens(parseCookieHeader(cookieOtro));
    const supa = createClient(URL_SUPA, CLAVE, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const ref = await supa.auth.refreshSession({ refresh_token: t!.tokenRefresco! });
    expect(ref.error).not.toBeNull();
  });

  it("5. casos 26 y 28: registro con invitación → pasa el hook → confirma → NO es miembro (EN-2)", async () => {
    // Espacio con cupo y una invitación abierta, creados como moneo_app (como E-11 y E-14).
    const duena = randomUUID();
    await prisma.profile.create({ data: { id: duena, displayName: "Eva" } });
    const { id: espacio } = await prisma.space.create({
      data: { kind: "shared", name: "Casa F5-01c", createdById: duena },
      select: { id: true },
    });
    await prisma.membership.create({ data: { spaceId: espacio, profileId: duena, role: "owner" } });
    const token = randomBytes(32).toString("base64url");
    await prisma.invitation.create({
      data: {
        spaceId: espacio,
        tokenHash: new Uint8Array(createHash("sha256").update(token).digest()),
        createdById: duena,
        expiresAt: new Date(Date.now() + 72 * 3_600_000),
      },
    });

    const correo = nuevoCorreo("invitada"); // NO se llama a permitir(): lo agrega la invitación
    const r = await registrar(pet({ email: correo, invitationToken: token }), deps);
    expect(r.status).toBe(202);
    expect(await usuariosConCorreo(correo), "el hook S-7 no dejó pasar el correo invitado").toBe(1);

    const confirmado = await confirmar(
      pet({
        ...(await esperarEnlace(correo, "Confirma tu correo")),
        displayName: "Invitada",
        password: frase(),
      }),
      deps,
    );
    const s = await verificar(conCookie(cookieDe(confirmado)));
    expect((await perfilDe(s!.profileId))?.display_name).toBe("Invitada");
    // Caso 28: confirmar no la mete en el espacio.
    expect(await prisma.membership.count({ where: { profileId: s!.profileId } })).toBe(0);
    expect(await prisma.membership.count({ where: { spaceId: espacio, endedAt: null } })).toBe(1);
  });
});

describe("F5-07d2 · la contraseña y el nombre los define quien abre el correo", () => {
  const metadatoDe = async (correo: string) =>
    (
      await dueno.query<{ n: string | null }>(
        `SELECT raw_user_meta_data->>'display_name' AS n FROM auth.users WHERE email = $1`,
        [correo],
      )
    ).rows[0]?.n;

  /** La dueña abre su enlace y define lo suyo; la contraseña y el nombre ajenos no valen. */
  async function duenaDefine(correo: string, enlace: Enlace, ajena: string) {
    const propia = frase();
    const r = await confirmar(
      pet({ ...enlace, displayName: "Dueña Real", password: propia }),
      deps,
    );
    expect(r.status).toBe(204);
    expect(await codigoDe(entrar(pet({ email: correo, password: ajena }), deps))).toBe(
      "invalid_credentials",
    );
    expect((await entrar(pet({ email: correo, password: propia }), deps)).status).toBe(204);
    const s = await verificar(conCookie(cookieDe(r)));
    expect((await perfilDe(s!.profileId))?.display_name).toBe("Dueña Real");
    expect(await metadatoDe(correo)).toBe("Dueña Real");
  }

  it("23a · el registro directo en Supabase va PRIMERO (la contraseña ajena era la vigente) y aun así la dueña define lo suyo", async () => {
    const correo = nuevoCorreo("duena-a");
    const ajena = frase();
    await permitir(correo);
    const supa = createClient(URL_SUPA, CLAVE, { auth: { persistSession: false } });
    const { error } = await supa.auth.signUp({
      email: correo,
      password: ajena,
      options: { data: { display_name: "Atacante" } },
    });
    expect(error, "el registro directo del atacante debe llegar a Supabase").toBeNull();
    // Control: antes de confirmar, la contraseña ajena ES la de la cuenta (403 solo con la contraseña correcta).
    expect(await codigoDe(entrar(pet({ email: correo, password: ajena }), deps))).toBe(
      "email_not_confirmed",
    );

    const enlace = await esperarEnlace(correo, "Confirma tu correo");
    await duenaDefine(correo, enlace, ajena);
  });

  it("23b · E-02 primero y el registro directo después: mismo resultado final", async () => {
    const correo = nuevoCorreo("duena-b");
    const ajena = frase();
    await permitir(correo);
    expect((await registrar(pet({ email: correo }), deps)).status).toBe(202);
    const vistos = new Set<string>();
    const primero = await esperarEnlace(correo, "Confirma tu correo", vistos);
    // Supabase deja pasar un segundo registro del mismo correo solo pasado su intervalo mínimo entre correos
    // (`over_email_send_rate_limit`): se reintenta con plazo hasta que el registro directo llega.
    const supa = createClient(URL_SUPA, CLAVE, { auth: { persistSession: false } });
    const plazo = Date.now() + 10_000;
    let error: Awaited<ReturnType<typeof supa.auth.signUp>>["error"];
    for (;;) {
      ({ error } = await supa.auth.signUp({
        email: correo,
        password: ajena,
        options: { data: { display_name: "Atacante" } },
      }));
      if (error?.code !== "over_email_send_rate_limit" || Date.now() > plazo) break;
      await new Promise((res) => setTimeout(res, 500));
    }
    expect(error, "el registro directo del atacante debe llegar a Supabase").toBeNull();
    // El enlace más reciente (si Supabase reenvió el correo) o el primero.
    // Supabase no cambia la contraseña de un usuario sin confirmar (por eso 23b no lleva el control de 23a), pero puede
    // reenviar el correo con otro enlace: se usa el más reciente si llegó dentro del plazo y, si no, el primero. Cualquiera
    // de los dos lleva al mismo resultado final que se comprueba abajo. Solo se traga el «no llegó»; otro error se propaga.
    const enlace = await esperarEnlace(correo, "Confirma tu correo", vistos, 4_000).catch(
      (e: unknown) => {
        if (e instanceof Error && e.message.startsWith("No llegó a Mailpit")) return primero;
        throw e;
      },
    );
    await duenaDefine(correo, enlace, ajena);
  });

  /** Registra un correo permitido y devuelve el enlace de confirmación (sin abrirlo). */
  async function pendiente(prefijo: string) {
    const correo = nuevoCorreo(prefijo);
    await permitir(correo);
    await registrar(pet({ email: correo }), deps);
    const vistos = new Set<string>();
    return { correo, vistos, enlace: await esperarEnlace(correo, "Confirma tu correo", vistos) };
  }
  /** E-08 + E-09: la persona recupera el acceso con una contraseña nueva. */
  async function recuperarAcceso(correo: string, vistos: Set<string>) {
    const nueva = frase();
    await recuperar(pet({ email: correo }), deps);
    const enlace = await esperarEnlace(correo, "Restablece tu contraseña", vistos);
    expect(
      (await restablecer(pet({ tokenHash: enlace.tokenHash, password: nueva }), deps)).status,
    ).toBe(204);
    expect((await entrar(pet({ email: correo, password: nueva }), deps)).status).toBe(204);
  }

  it("24 · un nombre o una contraseña inválidos dan 400 y el mismo enlace sirve después; el enlace usado da link_invalid", async () => {
    const { correo, enlace } = await pendiente("inval");
    const bueno = { ...enlace, displayName: "Ana", password: frase() };
    expect(await codigoDe(confirmar(pet({ ...bueno, displayName: "   " }), deps))).toBe(
      "invalid_request",
    );
    expect(await codigoDe(confirmar(pet({ ...bueno, password: "corta" }), deps))).toBe(
      "invalid_request",
    );
    expect((await confirmar(pet(bueno), deps)).status).toBe(204);
    expect(await codigoDe(confirmar(pet(bueno), deps))).toBe("link_invalid");
    expect((await entrar(pet({ email: correo, password: bueno.password }), deps)).status).toBe(204);
  });

  it("24 · si falla el cierre de las otras sesiones no sale cookie y E-08 + E-09 permiten entrar", async () => {
    const { correo, vistos, enlace } = await pendiente("cierra");
    const falla: Partial<DependenciasCuenta> = {
      ...deps,
      cerrarOtras: () => Promise.reject(new Error("cierre fallido")),
    };
    await expect(
      confirmar(pet({ ...enlace, displayName: "Ana", password: frase() }), falla),
    ).rejects.toThrow("cierre fallido");
    await recuperarAcceso(correo, vistos);
  });

  it("24 · si falla el cambio de contraseña no sale cookie y E-08 + E-09 permiten entrar", async () => {
    const { correo, vistos, enlace } = await pendiente("cambia");
    const fetchRoto: typeof fetch = (entrada, init) =>
      String(entrada instanceof Request ? entrada.url : entrada).includes("/auth/v1/user") &&
      init?.method === "PUT"
        ? Promise.resolve(Response.json({ error_code: "unexpected_failure" }, { status: 500 }))
        : fetch(entrada, init);
    const falla: Partial<DependenciasCuenta> = { ...deps, fetch: fetchRoto };
    await expect(
      confirmar(pet({ ...enlace, displayName: "Ana", password: frase() }), falla),
    ).rejects.toMatchObject({ name: "PasswordUpdateFailed", code: "unexpected_failure" });
    await recuperarAcceso(correo, vistos);
  });
});
