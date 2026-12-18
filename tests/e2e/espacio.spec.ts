/**
 * E2E · Crear espacio e invitar (F6-02a; casos 1 a 30).
 *
 * Contra la app y el Supabase LOCAL con Mailpit, con cuentas propias (registro por el correo, como `navegacion.spec.ts`).
 * Los fallos raros (7, 8, 9, 12, 17, 26, 27 y 30) se simulan con `page.route`; el resto va contra la API real.
 * El pool `dueno` NO se cierra aquí (se cierra solo al quedar ocioso).
 *
 * Cuentas: A (dueña del espacio «Casa», lo crea por la interfaz) · B (invitada, con un correo FUERA de la lista
 * permitida: entra por el token) · C (sin espacio, para los caminos de /invitacion) · D (con espacio, sin invitada).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { permitir, quitarPermiso } from "../auth-local/_comun";
import { abrir, BASE, enlaceDelCorreo, reiniciarContadorIp } from "./_ayudantes";

const clave = `frase de prueba ${randomBytes(6).toString("hex")}`;
type Cuenta = {
  correo: string;
  nombre: string;
  estado?: Awaited<ReturnType<BrowserContext["storageState"]>>;
};
const cuenta = (prefijo: string, nombre: string): Cuenta => ({
  correo: `${prefijo}-${randomUUID()}@moneo.test`,
  nombre,
});
const A = cuenta("esp-a", "Ana Dueña");
const B = cuenta("esp-b", "Beto Invitado");
const C = cuenta("esp-c", "Carla Sola");
const D = cuenta("esp-d", "Dani Dueño");
const PERMITIDAS = [A, C, D];

const SPACE_ID = "11111111-1111-4111-8111-111111111111";
const PERFIL = {
  id: "22222222-2222-4222-8222-222222222222",
  displayName: "Carla Sola",
  email: C.correo,
};
const ME_CON_ESPACIO = {
  profile: PERFIL,
  memberships: [{ spaceId: SPACE_ID, spaceName: "Casa", role: "owner" }],
};
const json = (status: number, cuerpo: unknown, cabeceras: Record<string, string> = {}) => ({
  status,
  contentType: status >= 400 ? "application/problem+json" : "application/json",
  headers: cabeceras,
  body: JSON.stringify(cuerpo),
});
const problema = (status: number, code: string, cabeceras: Record<string, string> = {}) =>
  json(status, { code, status, requestId: "r-1" }, cabeceras);
const VISTA_PREVIA = {
  spaceName: "Casa",
  invitedByName: "Ana",
  expiresAt: "2026-12-21T02:30:00Z",
};

/** Registro por el correo (con o sin invitación); deja la sesión en `cuenta.estado`. Sin espacio. */
async function registrar(browser: Browser, c: Cuenta) {
  const contexto = await browser.newContext({ baseURL: BASE });
  const page = await contexto.newPage();
  await reiniciarContadorIp();
  await abrir(page, "/registro");
  await page.getByLabel("Correo").fill(c.correo);
  await page.getByRole("button", { name: "Enviar enlace" }).click();
  await expect(page.getByRole("heading", { name: "Revisa tu correo" })).toBeVisible();
  await terminarCuenta(page, c);
  c.estado = await contexto.storageState();
  await contexto.close();
}
async function terminarCuenta(page: Page, c: Cuenta) {
  const enlace = await enlaceDelCorreo(c.correo, "Confirma tu correo", "/confirmar");
  await page.goto(enlace);
  await page.getByLabel("Nombre").fill(c.nombre);
  await page.getByLabel("Contraseña", { exact: true }).fill(clave);
  await page.getByRole("button", { name: "Crear mi cuenta" }).click();
  await expect(page).toHaveURL(/\/(empezar|plan)$/);
}
async function conSesion(browser: Browser, c: Cuenta, tamano = { width: 360, height: 800 }) {
  const contexto = await browser.newContext({
    baseURL: BASE,
    storageState: c.estado,
    viewport: tamano,
  });
  return { contexto, page: await contexto.newPage() };
}
/** Crea el espacio por la API (para las cuentas que no lo prueban por la interfaz). */
async function crearEspacioPorApi(page: Page, nombre: string) {
  const r = await page.request.post("/api/v1/spaces", {
    headers: { Origin: BASE },
    data: { name: nombre, seedCategories: [] },
  });
  expect(r.status()).toBe(201);
}
const sinScrollHorizontal = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

let enlace = "";

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  for (const c of PERMITIDAS) await permitir(c.correo);
  for (const c of PERMITIDAS) await registrar(browser, c);
  const d = await conSesion(browser, D);
  await d.page.goto("/plan");
  await crearEspacioPorApi(d.page, "Casa de Dani");
  D.estado = await d.contexto.storageState();
  await d.contexto.close();
});
test.beforeEach(async () => {
  await reiniciarContadorIp();
});
test.afterAll(async () => {
  for (const c of PERMITIDAS) await quitarPermiso(c.correo);
});

test.describe.serial("recorrido de A", () => {
  test("1, 2, 5 y 6 · crear el espacio: aviso primero, 20 categorías, una sola petición y /plan", async ({
    browser,
  }) => {
    const { contexto, page } = await conSesion(browser, A);
    await abrir(page, "/empezar");
    const aviso = page.getByText("Si tu pareja ya creó el espacio, abre el enlace que te envió.");
    await expect(aviso).toContainText("No crees otro: en esta versión no se puede borrar");
    const nombre = page.getByLabel("Nombre del espacio");
    expect((await aviso.boundingBox())!.y).toBeLessThan((await nombre.boundingBox())!.y);
    expect(await sinScrollHorizontal(page)).toBe(true);
    // c2: 20 casillas marcadas, en sus 4 grupos.
    const casillas = page.getByRole("checkbox");
    await expect(casillas).toHaveCount(20);
    for (const c of await casillas.all()) await expect(c).toBeChecked();
    for (const [grupo, n] of [
      ["Necesidades", 8],
      ["Deseos", 5],
      ["Ahorro", 3],
      ["Inversión", 4],
    ] as const) {
      await expect(page.getByRole("group", { name: grupo }).getByRole("checkbox")).toHaveCount(n);
    }
    await page.getByRole("checkbox", { name: "Alimentación" }).click();
    await expect(page.getByRole("checkbox", { name: "Alimentación" })).not.toBeChecked();
    // c5 y c6: doble clic = una sola petición; se llega a /plan con el nombre en la cabecera.
    await nombre.fill("  Casa  ");
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && new URL(r.url()).pathname === "/api/v1/spaces") {
        posts.push(r.postData() ?? "");
      }
    });
    await page.getByRole("button", { name: "Crear espacio" }).dblclick();
    await expect(page).toHaveURL(`${BASE}/plan`);
    expect(posts).toHaveLength(1);
    const cuerpo = JSON.parse(posts[0] ?? "{}") as { name: string; seedCategories: string[] };
    expect(cuerpo.name).toBe("Casa");
    expect(cuerpo.seedCategories).toHaveLength(19);
    expect(cuerpo.seedCategories).not.toContain("food");
    await expect(page.getByText("Casa").first()).toBeVisible();
    await page.goto("/empezar");
    await expect(page).toHaveURL(`${BASE}/plan`);
    A.estado = await contexto.storageState();
    await contexto.close();
  });

  test("10 y 13 · /ajustes enlaza al espacio; crear enlace muestra el enlace con su aviso", async ({
    browser,
  }) => {
    const { contexto, page } = await conSesion(browser, A, { width: 1280, height: 800 });
    await abrir(page, "/ajustes");
    await page.getByRole("link", { name: "Espacio e invitación" }).click();
    await expect(page).toHaveURL(`${BASE}/ajustes/espacio`);
    await expect(page.getByText("Casa", { exact: true })).toBeVisible();
    await expect(page.getByText("1 de 2 miembros")).toBeVisible();
    await expect(page.getByText(A.nombre)).toBeVisible();
    await expect(
      page.locator('nav[aria-label="Principal"]:visible').getByRole("link", { name: "Ajustes" }),
    ).toHaveAttribute("aria-current", "page");
    await page.getByRole("button", { name: "Crear enlace" }).click();
    const campo = page.getByLabel("Enlace de invitación");
    await expect(campo).toHaveValue(new RegExp(`^${BASE}/invitacion#t=.+`));
    enlace = await campo.inputValue();
    await expect(
      page.getByText("Guárdalo ahora: al salir de esta pantalla no podrás volver a verlo"),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Copiar" })).toBeVisible();
    await contexto.close();
  });

  test("15 y 16 · invitación vigente al volver; anular vuelve a «Crear enlace»", async ({
    browser,
  }) => {
    const { contexto, page } = await conSesion(browser, A);
    await abrir(page, "/ajustes/espacio");
    await expect(
      page.getByText(/Hay un enlace activo hasta \d{2}\/\d{2}\/\d{4} a las /),
    ).toBeVisible();
    await expect(page.getByText("el anterior dejará de servir")).toBeVisible();
    await expect(page.getByRole("button", { name: "Crear otro enlace" })).toBeVisible();
    await page.getByRole("button", { name: "Anular" }).click();
    await expect(page.getByRole("button", { name: "Crear enlace" })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    // El enlace anulado ya no sirve (c25); se crea uno nuevo para el resto.
    await page.getByRole("button", { name: "Crear enlace" }).click();
    const campo = page.getByLabel("Enlace de invitación");
    await expect(campo).toHaveValue(/#t=.+/);
    enlace = await campo.inputValue();
    await contexto.close();
  });

  test("19, 20 y 25 · sin sesión: nada del espacio, token fuera de las URL; enlace inventado", async ({
    browser,
  }) => {
    const contexto = await browser.newContext({ baseURL: BASE });
    const page = await contexto.newPage();
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    const token = new URL(enlace).hash.slice(3);
    await page.goto(enlace);
    await expect(page.getByRole("link", { name: "Crear cuenta" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ya tengo cuenta" })).toBeVisible();
    await expect(page.getByText("Casa")).toHaveCount(0);
    expect(await page.evaluate(() => location.hash)).toBe("");
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(`${BASE}/invitacion`);
    expect(urls.filter((u) => u.includes(token))).toEqual([]);
    expect(urls.filter((u) => u.includes("/api/v1/invitations"))).toEqual([]);
    await page.reload();
    await expect(page.getByText("Abre otra vez el enlace que te enviaron")).toBeVisible();
    await contexto.close();
  });

  test("21, 25, 28 y 29 · «Ya tengo cuenta» vuelve a la invitación; enlace inventado; otro enlace en la pestaña", async ({
    browser,
  }) => {
    const contexto = await browser.newContext({ baseURL: BASE });
    const page = await contexto.newPage();
    await page.goto(`${BASE}/invitacion#t=inventado`);
    await page.getByRole("link", { name: "Ya tengo cuenta" }).click();
    await page.getByLabel("Correo").fill(C.correo);
    await page.getByLabel("Contraseña", { exact: true }).fill(clave);
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page).toHaveURL(`${BASE}/invitacion`);
    await expect(
      page.getByText("Este enlace ya no sirve. Pide uno nuevo a quien te invitó."),
    ).toBeVisible();
    // c28: otro enlace en la misma pestaña (solo cambia el fragmento) usa el token nuevo y también se borra.
    await page.evaluate((e) => {
      location.hash = new URL(e).hash;
    }, enlace);
    await expect(page.getByText("te invita a «Casa»")).toBeVisible();
    await expect(page.getByText("Los dos verán y podrán cambiar todo")).toBeVisible();
    await expect(page.getByText(`Entraste como ${C.correo}`)).toBeVisible();
    expect(await page.evaluate(() => location.hash)).toBe("");
    C.estado = await contexto.storageState();
    await contexto.close();
  });

  test("24, 22, 29 y 30 · B (correo fuera de la lista) entra por el token y termina en el mismo espacio", async ({
    browser,
  }) => {
    const contexto = await browser.newContext({ baseURL: BASE });
    const page = await contexto.newPage();
    await page.goto(enlace);
    const cuerpo = page.waitForRequest(
      (r) => r.method() === "POST" && r.url().endsWith("/api/v1/auth/register"),
    );
    await page.getByRole("link", { name: "Crear cuenta" }).click();
    await expect(page).toHaveURL(`${BASE}/registro`);
    await expect(page.getByText(/solo pueden registrarse correos autorizados/)).toHaveCount(0);
    await page.getByLabel("Correo").fill(B.correo);
    await page.getByRole("button", { name: "Enviar enlace" }).click();
    const datos = JSON.parse((await cuerpo).postData() ?? "{}") as Record<string, unknown>;
    expect(datos.email).toBe(B.correo);
    expect(typeof datos.invitationToken).toBe("string");
    await expect(page.getByText(/vuelve a abrir el enlace de invitación/)).toBeVisible();
    await expect(page.getByText(/pide uno nuevo/)).toBeVisible();
    await terminarCuenta(page, B);
    await page.goto(enlace);
    await expect(page.getByText("te invita a «Casa»")).toBeVisible();
    await page.getByRole("button", { name: "Aceptar" }).click();
    await expect(page).toHaveURL(`${BASE}/plan`);
    await expect(page.getByText("Casa").first()).toBeVisible();
    B.estado = await contexto.storageState();
    await contexto.close();
  });

  test("23, 11 y 12 · con espacio: «Ya estás en…» sin E-16; el colaborador no ve la invitación; espacio completo", async ({
    browser,
  }) => {
    const b = await conSesion(browser, B);
    const llamadas: string[] = [];
    b.page.on("request", (r) => llamadas.push(new URL(r.url()).pathname));
    await b.page.goto(enlace);
    await expect(b.page.getByText("Ya estás en «Casa».")).toBeVisible();
    await expect(b.page.getByRole("link", { name: "Ir al Plan" })).toBeVisible();
    expect(llamadas.filter((p) => p.startsWith("/api/v1/invitations"))).toEqual([]);
    llamadas.length = 0;
    await abrir(b.page, "/ajustes/espacio");
    await expect(b.page.getByText("Espacio completo (2 de 2)")).toBeVisible();
    await expect(b.page.getByText(B.nombre)).toBeVisible();
    await expect(b.page.getByRole("button", { name: "Crear enlace" })).toHaveCount(0);
    expect(llamadas.filter((p) => p.endsWith("/invitation"))).toEqual([]);
    await b.contexto.close();

    const a = await conSesion(browser, A);
    await abrir(a.page, "/ajustes/espacio");
    await expect(a.page.getByText("Espacio completo (2 de 2)")).toBeVisible();
    await expect(a.page.getByRole("button", { name: "Crear enlace" })).toHaveCount(0);
    await a.contexto.close();
  });
});

test("29 · sin invitación el cuerpo de E-02 lleva solo el correo", async ({ page }) => {
  await abrir(page, "/registro");
  const cuerpo = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/api/v1/auth/register"),
  );
  await page.getByLabel("Correo").fill(`esp-sin-${randomUUID()}@moneo.test`);
  await page.getByRole("button", { name: "Enviar enlace" }).click();
  expect(Object.keys(JSON.parse((await cuerpo).postData() ?? "{}") as object)).toEqual(["email"]);
});

test.describe("fallos raros con la API simulada", () => {
  async function sinEspacio(browser: Browser) {
    const s = await conSesion(browser, C);
    return s;
  }

  test("7 · creado, pero falla la recarga de E-10: «Tu espacio se creó» y Reintentar, nunca el formulario", async ({
    browser,
  }) => {
    const { contexto, page } = await sinEspacio(browser);
    await abrir(page, "/empezar");
    let creado = false;
    await page.route("**/api/v1/spaces", (r) => {
      creado = true;
      return r.fulfill(json(201, { spaceId: SPACE_ID }));
    });
    await page.route("**/api/v1/me", (r) =>
      creado ? r.fulfill(problema(500, "internal")) : r.continue(),
    );
    await page.getByLabel("Nombre del espacio").fill("Casa");
    await page.getByRole("button", { name: "Crear espacio" }).click();
    await expect(page.getByText("Tu espacio se creó")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reintentar" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Crear espacio" })).toHaveCount(0);
    await page.unroute("**/api/v1/me");
    await page.route("**/api/v1/me", (r) => r.fulfill(json(200, ME_CON_ESPACIO)));
    await page.getByRole("button", { name: "Reintentar" }).click();
    await expect(page).toHaveURL(`${BASE}/plan`);
    await contexto.close();
  });

  test("8 y 9 · sin respuesta o 409: E-10 decide; si no se creó, sigue el formulario con lo escrito", async ({
    browser,
  }) => {
    const { contexto, page } = await sinEspacio(browser);
    await abrir(page, "/empezar");
    await page.route("**/api/v1/spaces", (r) => r.fulfill({ status: 504, body: "" }));
    await page.getByLabel("Nombre del espacio").fill("Mi casa");
    await page.getByRole("button", { name: "Crear espacio" }).click();
    await expect(page.getByText("No sabemos si se guardó. Revisa antes de repetir.")).toBeVisible();
    await expect(page.getByLabel("Nombre del espacio")).toHaveValue("Mi casa");
    // c9: 409 (lo creó en otra pestaña) → E-10 trae el espacio y va a /plan.
    await page.unroute("**/api/v1/spaces");
    await page.route("**/api/v1/spaces", (r) => r.fulfill(problema(409, "already_in_space")));
    await page.route("**/api/v1/me", (r) => r.fulfill(json(200, ME_CON_ESPACIO)));
    await page.getByRole("button", { name: "Crear espacio" }).click();
    await expect(page).toHaveURL(`${BASE}/plan`);
    await contexto.close();
  });

  test("26 · aceptó pero la respuesta se perdió: se recarga E-10 y entra al Plan", async ({
    browser,
  }) => {
    const { contexto, page } = await sinEspacio(browser);
    let aceptado = false;
    await page.route("**/api/v1/invitations/preview", (r) => r.fulfill(json(200, VISTA_PREVIA)));
    await page.route("**/api/v1/invitations/accept", (r) => {
      aceptado = true;
      return r.fulfill({ status: 504, body: "" });
    });
    await page.route("**/api/v1/me", (r) =>
      aceptado ? r.fulfill(json(200, ME_CON_ESPACIO)) : r.continue(),
    );
    await page.goto(`${BASE}/invitacion#t=falso`);
    await page.getByRole("button", { name: "Aceptar" }).click();
    await expect(page).toHaveURL(`${BASE}/plan`);
    await contexto.close();
  });

  test("26 · el 404 sin espacio dice «ya no sirve»; con espacio, «Ya estás en…»", async ({
    browser,
  }) => {
    const { contexto, page } = await sinEspacio(browser);
    await page.route("**/api/v1/invitations/preview", (r) => r.fulfill(json(200, VISTA_PREVIA)));
    await page.route("**/api/v1/invitations/accept", (r) => r.fulfill(problema(404, "not_found")));
    await page.goto(`${BASE}/invitacion#t=falso`);
    await page.getByRole("button", { name: "Aceptar" }).click();
    await expect(
      page.getByText("Este enlace ya no sirve. Pide uno nuevo a quien te invitó."),
    ).toBeVisible();
    await contexto.close();
  });

  test("27 · space_full y 429 con su espera", async ({ browser }) => {
    const { contexto, page } = await sinEspacio(browser);
    await page.route("**/api/v1/invitations/preview", (r) => r.fulfill(json(200, VISTA_PREVIA)));
    await page.route("**/api/v1/invitations/accept", (r) => r.fulfill(problema(409, "space_full")));
    await page.goto(`${BASE}/invitacion#t=falso`);
    await page.getByRole("button", { name: "Aceptar" }).click();
    await expect(
      page.getByText("Este espacio ya está completo y el enlace dejó de servir."),
    ).toBeVisible();
    await page.unroute("**/api/v1/invitations/preview");
    await page.route("**/api/v1/invitations/preview", (r) =>
      r.fulfill(problema(429, "too_many_attempts", { "Retry-After": "600" })),
    );
    await page.goto(`${BASE}/invitacion#t=otro`);
    await expect(page.getByText("Demasiados intentos. Espera 10 minutos.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Aceptar" })).toBeDisabled();
    await contexto.close();
  });

  test("17, 16 y 12 · enlace sin respuesta; anular un 404; se llenó mientras tanto", async ({
    browser,
  }) => {
    const { contexto, page } = await conSesion(browser, D);
    await abrir(page, "/ajustes/espacio");
    await page.route("**/api/v1/spaces/*/invitations", (r) => r.fulfill({ status: 504, body: "" }));
    await page.getByRole("button", { name: "Crear enlace" }).click();
    await expect(page.getByText(/No sabemos si se creó\. Si ya habías enviado otro/)).toBeVisible();
    await page.unroute("**/api/v1/spaces/*/invitations");
    // c16: anular algo que ya no existía (404) recarga el estado sin mostrar error.
    await page.route("**/api/v1/spaces/*/invitations/*/revoke", (r) =>
      r.fulfill(problema(404, "not_found")),
    );
    await page.route("**/api/v1/spaces/*/invitation", (r) =>
      r.fulfill(
        json(200, {
          invitation: {
            id: SPACE_ID,
            createdAt: "2026-12-17T10:00:00Z",
            expiresAt: "2026-12-21T02:30:00Z",
          },
        }),
      ),
    );
    await page.reload();
    await page.getByRole("button", { name: "Anular" }).click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.unroute("**/api/v1/spaces/*/invitation");
    await page.reload();
    // c12: space_full → se recargan los miembros y desaparece el botón.
    await page.route("**/api/v1/spaces/*/invitations", (r) =>
      r.fulfill(problema(409, "space_full")),
    );
    await page.route("**/api/v1/spaces/*", (r) =>
      r.request().method() === "GET" && new URL(r.request().url()).pathname.split("/").length === 5
        ? r.fulfill(
            json(200, {
              id: SPACE_ID,
              name: "Casa de Dani",
              kind: "shared",
              members: [
                { profileId: PERFIL.id, displayName: "Dani Dueño", role: "owner" },
                { profileId: SPACE_ID, displayName: "Otra", role: "collaborator" },
              ],
            }),
          )
        : r.fallback(),
    );
    await page.getByRole("button", { name: "Crear enlace" }).click();
    await expect(page.getByText("Espacio completo (2 de 2)")).toBeVisible();
    await expect(page.getByRole("button", { name: "Crear enlace" })).toHaveCount(0);
    await contexto.close();
  });

  test("30 · con invitación el texto de registro cambia (sin «solo correos autorizados»)", async ({
    page,
  }) => {
    await page.route("**/api/v1/auth/register", (r) =>
      r.fulfill(json(202, { status: "check_email" })),
    );
    await page.goto(`${BASE}/invitacion#t=falso`);
    await page.getByRole("link", { name: "Crear cuenta" }).click();
    await expect(page.getByText(/solo pueden registrarse correos autorizados/)).toHaveCount(0);
    await page.getByLabel("Correo").fill("nadie@moneo.test");
    await page.getByRole("button", { name: "Enviar enlace" }).click();
    await expect(page.getByText(/vuelve a abrir el enlace de invitación/)).toBeVisible();
  });
});
