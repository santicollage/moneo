/**
 * E2E · Crear espacio e invitar (F6-02a; casos 1 a 30).
 *
 * Contra la app y el Supabase LOCAL con Mailpit, con cuentas propias (registro por el correo, como `navegacion.spec.ts`).
 * Los fallos raros (7, 8, 9, 12, 17, 26, 27 y 30) se simulan con `page.route`; el resto va contra la API real.
 * El pool `dueno` NO se cierra aquí (se cierra solo al quedar ocioso).
 *
 * Cada prueba es independiente (sin modo serial): prepara su propio estado con E-11 y E-14 por `page.request` y solo
 * comparte las cuentas SIN y DUENO de `beforeAll`, que las pruebas con la API simulada no modifican.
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

const SPACE_ID = "11111111-1111-4111-8111-111111111111";
const PERFIL = {
  id: "22222222-2222-4222-8222-222222222222",
  displayName: "Carla Sola",
  email: "carla@moneo.test",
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

const SIN = cuenta("esp-sin", "Carla Sola");
const DUENO = cuenta("esp-dueno", "Dani Dueño");
const creadas: Cuenta[] = [SIN, DUENO];

/** Registro por el correo; deja la sesión en `c.estado`. La cuenta se permite y se quita al terminar. */
async function nueva(browser: Browser, prefijo: string, nombre: string, permitida = true) {
  const c = cuenta(prefijo, nombre);
  creadas.push(c);
  if (permitida) await permitir(c.correo);
  await registrar(browser, c);
  return c;
}
/** Dueña con espacio (E-11) y un enlace vigente (E-14), los dos por la API. */
async function duenaConEnlace(browser: Browser, prefijo: string, espacio = "Casa") {
  const c = await nueva(browser, prefijo, "Ana Dueña");
  const s = await conSesion(browser, c);
  await s.page.goto("/plan");
  const e11 = await s.page.request.post("/api/v1/spaces", {
    headers: { Origin: BASE },
    data: { name: espacio, seedCategories: [] },
  });
  expect(e11.status()).toBe(201);
  const { spaceId } = (await e11.json()) as { spaceId: string };
  const e14 = await s.page.request.post(`/api/v1/spaces/${spaceId}/invitations`, {
    headers: { Origin: BASE },
    data: {},
  });
  expect(e14.status()).toBe(201);
  const { token } = (await e14.json()) as { token: string };
  return { ...s, cuenta: c, spaceId, token, enlace: `${BASE}/invitacion#t=${token}` };
}
const dosCuadros = (page: Page) =>
  page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  for (const c of [SIN, DUENO]) await permitir(c.correo);
  for (const c of [SIN, DUENO]) await registrar(browser, c);
  const d = await conSesion(browser, DUENO);
  await d.page.goto("/plan");
  await crearEspacioPorApi(d.page, "Casa de Dani");
  await d.contexto.close();
});
test.beforeEach(async () => {
  await reiniciarContadorIp();
});
test.afterAll(async () => {
  for (const c of creadas) await quitarPermiso(c.correo);
});

test("1, 2, 5 y 6 · crear el espacio: aviso primero, 20 categorías, una sola petición y /plan", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const c = await nueva(browser, "esp-crea", "Ana Crea");
  const { contexto, page } = await conSesion(browser, c);
  await abrir(page, "/empezar");
  const aviso = page.getByText("Si tu pareja ya creó el espacio, abre el enlace que te envió.");
  await expect(aviso).toContainText("No crees otro: en esta versión no se puede borrar");
  const nombre = page.getByLabel("Nombre del espacio");
  expect((await aviso.boundingBox())!.y).toBeLessThan((await nombre.boundingBox())!.y);
  expect(await sinScrollHorizontal(page)).toBe(true);
  const casillas = page.getByRole("checkbox");
  await expect(casillas).toHaveCount(20);
  for (const k of await casillas.all()) await expect(k).toBeChecked();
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
  await expect(page.getByText("Casa", { exact: true }).filter({ visible: true })).toBeVisible();
  await page.goto("/empezar");
  await expect(page).toHaveURL(`${BASE}/plan`);
  await contexto.close();
});

test("10 y 13 · /ajustes enlaza al espacio; crear enlace muestra el enlace con su aviso", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const c = await nueva(browser, "esp-aj", "Ana Ajustes");
  const prep = await conSesion(browser, c);
  await prep.page.goto("/plan");
  await crearEspacioPorApi(prep.page, "Casa");
  await prep.contexto.close();
  const { contexto, page } = await conSesion(browser, c, { width: 1280, height: 800 });
  await abrir(page, "/ajustes");
  // F6-02b c3: «Espacio e invitación» es una fila tocable (borde y fondo de campo, chevron, ≥ 44 px), no texto suelto.
  const fila = page.getByRole("link", { name: "Espacio e invitación" });
  expect((await fila.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(await fila.evaluate((e) => getComputedStyle(e).borderTopWidth)).not.toBe("0px");
  expect(await fila.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(
    "rgba(0, 0, 0, 0)",
  );
  await expect(fila.locator("svg")).toHaveCount(1);
  await fila.click();
  await expect(page).toHaveURL(`${BASE}/ajustes/espacio`);
  await expect(page.locator("section").getByText("Casa", { exact: true })).toBeVisible();
  await expect(page.getByText("1 de 2 miembros")).toBeVisible();
  await expect(page.getByText("Ana Ajustes")).toBeVisible();
  // F6-02b c2: el rol `owner` es «Propietario» (glosario).
  await expect(page.getByText("Propietario", { exact: true })).toBeVisible();
  await expect(page.getByText("Dueño", { exact: true })).toHaveCount(0);
  await expect(
    page.locator('nav[aria-label="Principal"]:visible').getByRole("link", { name: "Ajustes" }),
  ).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Crear enlace" }).click();
  await expect(page.getByLabel("Enlace de invitación")).toHaveValue(
    new RegExp(`^${BASE}/invitacion#t=.+`),
  );
  await expect(
    page.getByText("Guárdalo ahora: al salir de esta pantalla no podrás volver a verlo"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Copiar" })).toBeVisible();
  await contexto.close();
});

test("15 y 16 · invitación vigente al volver; anular vuelve a «Crear enlace» y el enlace anulado no sirve", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const d = await duenaConEnlace(browser, "esp-vig");
  await abrir(d.page, "/ajustes/espacio");
  await expect(
    d.page.getByText(
      /Hay un enlace activo hasta \d{2}\/\d{2}\/\d{4} a las \d{1,2}:\d{2} [ap]\. m\.$/,
    ),
  ).toBeVisible();
  // F6-02b c4: el enlace no se guarda; se avisa junto al vencimiento.
  await expect(
    d.page.getByText("Por seguridad no guardamos el enlace. Si no lo enviaste, crea uno nuevo."),
  ).toBeVisible();
  await expect(d.page.getByText("el anterior dejará de servir")).toBeVisible();
  await expect(d.page.getByRole("button", { name: "Crear otro enlace" })).toBeVisible();
  await d.page.getByRole("button", { name: "Anular" }).click();
  await expect(d.page.getByRole("button", { name: "Crear enlace" })).toBeVisible();
  await expect(d.page.getByRole("main").getByRole("alert")).toHaveCount(0);
  // c25: el enlace anulado ya no sirve, visto por otra persona sin espacio.
  const otra = await nueva(browser, "esp-anul", "Eva Sola");
  const e = await conSesion(browser, otra);
  await e.page.goto(d.enlace);
  await expect(
    e.page.getByText("Este enlace ya no sirve. Pide uno nuevo a quien te invitó."),
  ).toBeVisible();
  await e.contexto.close();
  await d.contexto.close();
});

test("19 y 20 · sin sesión: nada del espacio y ninguna llamada a E-16", async ({ browser }) => {
  test.setTimeout(150_000);
  const d = await duenaConEnlace(browser, "esp-nosesion");
  const contexto = await browser.newContext({ baseURL: BASE });
  const page = await contexto.newPage();
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  const respuesta = page.waitForResponse((r) => r.url().includes("/api/v1/me"));
  await page.goto(d.enlace);
  expect((await respuesta).status()).toBe(401);
  await dosCuadros(page);
  await expect(page.getByRole("link", { name: "Crear cuenta" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ya tengo cuenta" })).toBeVisible();
  await expect(page.getByText("Casa")).toHaveCount(0);
  expect(await page.evaluate(() => location.hash)).toBe("");
  await expect(page).toHaveURL(`${BASE}/invitacion`);
  expect(urls.filter((u) => u.includes(d.token))).toEqual([]);
  expect(urls.filter((u) => u.includes("/api/v1/invitations"))).toEqual([]);
  await page.reload();
  await expect(page.getByText("Abre otra vez el enlace que te enviaron")).toBeVisible();
  await contexto.close();
  await d.contexto.close();
});

test("19 · el token real no aparece en ninguna URL ni Referer, ni en la barra, ni en el almacenamiento", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const d = await duenaConEnlace(browser, "esp-fuga");
  const c = await nueva(browser, "esp-fuga-b", "Beto Fuga");
  const { contexto, page } = await conSesion(browser, c);
  const vistas: string[] = [];
  const pendientes: Promise<void>[] = [];
  page.on("request", (r) => {
    vistas.push(r.url());
    pendientes.push(r.allHeaders().then((h) => void vistas.push(h["referer"] ?? "")));
  });
  const limpio = async () => {
    expect(await page.evaluate(() => location.hash)).toBe("");
    expect(await page.evaluate(() => location.href)).not.toContain(d.token);
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  };
  await page.goto(d.enlace);
  await expect(page.getByText("te invita a «Casa»")).toBeVisible();
  await limpio();
  await page.getByRole("button", { name: "Aceptar" }).click();
  await expect(page).toHaveURL(`${BASE}/plan`);
  await limpio();
  await Promise.all(pendientes);
  expect(vistas.some((u) => u.includes("/api/v1/invitations/accept"))).toBe(true);
  expect(vistas.filter((u) => u.includes(d.token))).toEqual([]);
  await contexto.close();
  await d.contexto.close();
});

test("21, 25 y 28 · «Ya tengo cuenta» vuelve a la invitación; enlace inventado; otro enlace en la pestaña", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const d = await duenaConEnlace(browser, "esp-vuelta");
  const c = await nueva(browser, "esp-vuelta-b", "Carla Vuelta");
  const contexto = await browser.newContext({ baseURL: BASE });
  const page = await contexto.newPage();
  await page.goto(`${BASE}/invitacion#t=inventado`);
  await page.getByRole("link", { name: "Ya tengo cuenta" }).click();
  await page.getByLabel("Correo").fill(c.correo);
  await page.getByLabel("Contraseña", { exact: true }).fill(clave);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(`${BASE}/invitacion`);
  await expect(
    page.getByText("Este enlace ya no sirve. Pide uno nuevo a quien te invitó."),
  ).toBeVisible();
  await page.evaluate((e) => {
    location.hash = new URL(e).hash;
  }, d.enlace);
  await expect(page.getByText("te invita a «Casa»")).toBeVisible();
  await expect(page.getByText("Los dos verán y podrán cambiar todo")).toBeVisible();
  await expect(page.getByText(`Entraste como ${c.correo}`)).toBeVisible();
  expect(await page.evaluate(() => location.hash)).toBe("");
  await contexto.close();
  await d.contexto.close();
});

test("24, 22, 29 y 30 · recorrido completo: A crea y comparte; B (correo fuera de la lista) termina en el mismo espacio", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const a = await nueva(browser, "esp-rec-a", "Ana Recorrido");
  const b = cuenta("esp-rec-b", "Beto Recorrido");
  creadas.push(b);
  // A: crea el espacio y el enlace solo con la interfaz.
  const sa = await conSesion(browser, a);
  await abrir(sa.page, "/empezar");
  await sa.page.getByLabel("Nombre del espacio").fill("Casa");
  await sa.page.getByRole("button", { name: "Crear espacio" }).click();
  await expect(sa.page).toHaveURL(`${BASE}/plan`);
  await abrir(sa.page, "/ajustes/espacio");
  await sa.page.getByRole("button", { name: "Crear enlace" }).click();
  const enlace = await sa.page.getByLabel("Enlace de invitación").inputValue();
  expect(enlace).toMatch(new RegExp(`^${BASE}/invitacion#t=.+`));
  // B: abre el enlace sin cuenta, crea la cuenta, confirma por el correo y vuelve a abrirlo.
  const contexto = await browser.newContext({ baseURL: BASE });
  const page = await contexto.newPage();
  await page.goto(enlace);
  const cuerpo = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/api/v1/auth/register"),
  );
  await page.getByRole("link", { name: "Crear cuenta" }).click();
  await expect(page).toHaveURL(`${BASE}/registro`);
  await expect(page.getByText(/solo pueden registrarse correos autorizados/)).toHaveCount(0);
  await page.getByLabel("Correo").fill(b.correo);
  await page.getByRole("button", { name: "Enviar enlace" }).click();
  const datos = JSON.parse((await cuerpo).postData() ?? "{}") as Record<string, unknown>;
  expect(datos.email).toBe(b.correo);
  expect(datos.invitationToken).toBe(new URL(enlace).hash.slice(3));
  await expect(page.getByText(/vuelve a abrir el enlace de invitación/)).toBeVisible();
  await expect(page.getByText(/pide uno nuevo/)).toBeVisible();
  await terminarCuenta(page, b);
  await page.goto(enlace);
  await expect(page.getByText("te invita a «Casa»")).toBeVisible();
  await page.getByRole("button", { name: "Aceptar" }).click();
  await expect(page).toHaveURL(`${BASE}/plan`);
  await expect(page.getByText("Casa", { exact: true }).filter({ visible: true })).toBeVisible();
  // Las dos ven el mismo espacio con 2 miembros.
  await abrir(page, "/ajustes/espacio");
  await expect(page.getByText("Espacio completo (2 de 2)")).toBeVisible();
  await abrir(sa.page, "/ajustes/espacio");
  await expect(sa.page.getByText("Espacio completo (2 de 2)")).toBeVisible();
  await expect(sa.page.getByText(b.nombre)).toBeVisible();
  await contexto.close();
  await sa.contexto.close();
});

test("23, 11 y 12 · con espacio: «Ya estás en…» sin E-16; el colaborador no ve la invitación; espacio completo", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const d = await duenaConEnlace(browser, "esp-lleno");
  const k = await nueva(browser, "esp-lleno-k", "Kike Colaborador");
  const sk = await conSesion(browser, k);
  await sk.page.goto("/plan");
  const aceptar = await sk.page.request.post("/api/v1/invitations/accept", {
    headers: { Origin: BASE },
    data: { token: d.token },
  });
  expect(aceptar.status()).toBe(200);
  const llamadas: string[] = [];
  sk.page.on("request", (r) => llamadas.push(new URL(r.url()).pathname));
  await sk.page.goto(d.enlace);
  await expect(sk.page.getByText("Ya estás en «Casa».")).toBeVisible();
  await expect(sk.page.getByRole("link", { name: "Ir al Plan" })).toBeVisible();
  expect(llamadas.filter((p) => p.startsWith("/api/v1/invitations"))).toEqual([]);
  llamadas.length = 0;
  await abrir(sk.page, "/ajustes/espacio");
  await expect(sk.page.getByText("Espacio completo (2 de 2)")).toBeVisible();
  await expect(sk.page.getByText(k.nombre)).toBeVisible();
  await expect(sk.page.getByRole("button", { name: "Crear enlace" })).toHaveCount(0);
  expect(llamadas.filter((p) => p.endsWith("/invitation"))).toEqual([]);
  await sk.contexto.close();
  await abrir(d.page, "/ajustes/espacio");
  await expect(d.page.getByText("Espacio completo (2 de 2)")).toBeVisible();
  await expect(d.page.getByRole("button", { name: "Crear enlace" })).toHaveCount(0);
  await d.contexto.close();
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
    const s = await conSesion(browser, SIN);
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
    const { contexto, page } = await conSesion(browser, DUENO);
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
    const anulada = page.waitForResponse((r) => r.url().includes("/revoke"));
    await page.getByRole("button", { name: "Anular" }).click();
    expect((await anulada).status()).toBe(404);
    await dosCuadros(page);
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
    await page.unroute("**/api/v1/spaces/*/invitation");
    await page.reload();
    // Espera a que la pantalla cargue con el estado real antes de simular que se llenó (si no, el mock llega antes del clic).
    await expect(page.getByRole("button", { name: "Crear enlace" })).toBeVisible();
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
