/**
 * E2E · Navegación y acceso (F6-01b; casos 35 a 39, 43, 44 y 46).
 *
 * Contra la app y el Supabase LOCAL con Mailpit, con cuentas propias (registro por el correo, como `sesion.spec.ts`)
 * y espacios creados con E-11. No toca nada de `sesion.spec.ts`. El pool `dueno` NO se cierra aquí: se cierra solo al
 * quedar ocioso (`allowExitOnIdle`), porque con un worker los módulos se comparten entre archivos.
 *
 *   35  acceso según sesión y espacio        36  sin scroll horizontal, píldora o barra lateral
 *   37  aria-current y foco visible          38  nada fuera del origen (la fuente es propia)
 *   39  un nombre con HTML se lee literal    43  E-10 falla: error y «Reintentar», sin navegar
 *   44  una recarga fallida no tapa la vista 46  /ajustes: correo, Salir y Salir de todos
 */
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { permitir, quitarPermiso } from "../auth-local/_comun";
import { abrir, BASE, enlaceDelCorreo, reiniciarContadorIp } from "./_ayudantes";

const NOMBRE_CON_HTML = "<b>Casa</b>";
const NOMBRE_LARGO = "Abcdefghij".repeat(6); // 60 letras seguidas, sin espacios
const clave = `frase de prueba ${randomBytes(6).toString("hex")}`;

type Cuenta = { correo: string; estado?: Awaited<ReturnType<BrowserContext["storageState"]>> };
const conHtml: Cuenta = { correo: `nav-html-${randomUUID()}@moneo.test` };
const largo: Cuenta = { correo: `nav-largo-${randomUUID()}@moneo.test` };
const sinEspacio: Cuenta = { correo: `nav-sin-${randomUUID()}@moneo.test` };
const salida: Cuenta = { correo: `nav-salida-${randomUUID()}@moneo.test` };
const TODAS = [conHtml, largo, sinEspacio, salida];

/** Registro completo por el enlace del correo; deja la sesión en el contexto y, si hay nombre, crea el espacio (E-11). */
async function crearCuenta(browser: Browser, cuenta: Cuenta, espacio: string | null) {
  const contexto = await browser.newContext({ baseURL: BASE });
  const page = await contexto.newPage();
  await reiniciarContadorIp();
  await abrir(page, "/registro");
  await page.getByLabel("Correo").fill(cuenta.correo);
  await page.getByRole("button", { name: "Enviar enlace" }).click();
  await expect(page.getByRole("heading", { name: "Revisa tu correo" })).toBeVisible();
  const enlace = await enlaceDelCorreo(cuenta.correo, "Confirma tu correo", "/confirmar");
  await page.goto(enlace);
  await page.getByLabel("Nombre").fill("Persona Nav");
  await page.getByLabel("Contraseña", { exact: true }).fill(clave);
  await page.getByRole("button", { name: "Crear mi cuenta" }).click();
  await expect(page).toHaveURL(/\/(empezar|plan)$/);
  if (espacio !== null) {
    const r = await page.request.post("/api/v1/spaces", {
      headers: { Origin: BASE },
      data: { name: espacio, seedCategories: [] },
    });
    expect(r.status()).toBe(201);
  }
  cuenta.estado = await contexto.storageState();
  await contexto.close();
}

async function conSesion(browser: Browser, cuenta: Cuenta, tamano = { width: 360, height: 800 }) {
  const contexto = await browser.newContext({
    baseURL: BASE,
    storageState: cuenta.estado,
    viewport: tamano,
  });
  return { contexto, page: await contexto.newPage() };
}

const MOVIL_1 = { width: 360, height: 800 };
const MOVIL_2 = { width: 390, height: 844 };
const ESCRITORIO = { width: 1280, height: 800 };
const TAMANOS = [MOVIL_1, MOVIL_2, ESCRITORIO];
const VISTAS = ["/plan", "/cuentas", "/estadisticas", "/ajustes"] as const;
const AUTH = ["/entrar", "/registro", "/recuperar", "/confirmar", "/restablecer"] as const;

const sinScrollHorizontal = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  for (const c of TODAS) await permitir(c.correo);
  await crearCuenta(browser, conHtml, NOMBRE_CON_HTML);
  await crearCuenta(browser, largo, NOMBRE_LARGO);
  await crearCuenta(browser, sinEspacio, null);
  await crearCuenta(browser, salida, "Casa de salida");
});

test.beforeEach(async () => {
  await reiniciarContadorIp();
});

test.afterAll(async () => {
  for (const c of TODAS) await quitarPermiso(c.correo);
});

test("35 · acceso según sesión y espacio", async ({ page, browser }) => {
  // Sin sesión: todo lleva a /entrar.
  for (const ruta of VISTAS) {
    await page.goto(ruta);
    await expect(page).toHaveURL(`${BASE}/entrar`);
  }
  // Con sesión y sin espacio: a /empezar.
  const s = await conSesion(browser, sinEspacio);
  for (const ruta of VISTAS) {
    await s.page.goto(ruta);
    await expect(s.page).toHaveURL(`${BASE}/empezar`);
  }
  await expect(s.page.getByTestId("identidad")).toBeVisible();
  await s.contexto.close();
  // Con espacio: `/` y `/empezar` llevan a /plan; /ajustes se muestra.
  const c = await conSesion(browser, conHtml);
  await c.page.goto("/");
  await expect(c.page).toHaveURL(`${BASE}/plan`);
  await c.page.goto("/empezar");
  await expect(c.page).toHaveURL(`${BASE}/plan`);
  await c.page.goto("/ajustes");
  await expect(c.page).toHaveURL(`${BASE}/ajustes`);
  await expect(c.page.getByRole("heading", { level: 1, name: "Ajustes" })).toBeVisible();
  await c.contexto.close();
});

test("36 · sin scroll horizontal; píldora en móvil y barra lateral en escritorio", async ({
  page,
  browser,
}) => {
  for (const tam of TAMANOS) {
    await page.setViewportSize(tam);
    for (const ruta of AUTH) {
      await abrir(page, ruta);
      expect(await sinScrollHorizontal(page), `${ruta} a ${tam.width}`).toBe(true);
    }
  }
  const movil = (tam: { width: number }) => tam.width < 1024;
  for (const [cuenta, esperado] of [
    [conHtml, NOMBRE_CON_HTML],
    [largo, NOMBRE_LARGO],
  ] as const) {
    for (const tam of TAMANOS) {
      const { contexto, page: p } = await conSesion(browser, cuenta, tam);
      for (const ruta of VISTAS) {
        await abrir(p, ruta);
        await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
        expect(
          await sinScrollHorizontal(p),
          `${ruta} a ${tam.width} (${esperado.length} letras)`,
        ).toBe(true);
        // Una sola navegación a la vista; la otra lleva display: none.
        await expect(p.locator('nav[aria-label="Principal"]:visible')).toHaveCount(1);
        const caja = await p.locator('nav[aria-label="Principal"]:visible').boundingBox();
        if (movil(tam)) {
          expect(caja!.y + caja!.height).toBeGreaterThan(tam.height - 40);
          expect(caja!.width).toBeLessThanOrEqual(tam.width);
        } else {
          expect(caja!.x).toBeLessThan(4);
          expect(caja!.height).toBeGreaterThan(tam.height / 2);
        }
        for (const nombre of ["Plan", "Cuentas", "Estadísticas"]) {
          await expect(
            p.locator('nav[aria-label="Principal"]:visible').getByRole("link", { name: nombre }),
          ).toBeVisible();
        }
      }
      await contexto.close();
    }
  }
  // /empezar (sin espacio) también.
  for (const tam of TAMANOS) {
    const { contexto, page: p } = await conSesion(browser, sinEspacio, tam);
    await abrir(p, "/empezar");
    await expect(p.getByTestId("identidad")).toBeVisible();
    expect(await sinScrollHorizontal(p), `/empezar a ${tam.width}`).toBe(true);
    await contexto.close();
  }
});

test("37 · aria-current en la pestaña activa y foco visible, crema sobre la píldora y la barra", async ({
  browser,
}) => {
  for (const tam of [MOVIL_1, ESCRITORIO]) {
    const { contexto, page } = await conSesion(browser, conHtml, tam);
    await abrir(page, "/cuentas");
    const nav = page.locator('nav[aria-label="Principal"]:visible');
    await expect(nav.getByRole("link", { name: "Cuentas" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Plan" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Estadísticas" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    // Se recorre con Tab hasta llegar a «Estadísticas» y el foco se ve.
    let llego = false;
    for (let i = 0; i < 12 && !llego; i++) {
      await page.keyboard.press("Tab");
      llego = await page.evaluate(() => {
        const a = document.activeElement;
        return a instanceof HTMLAnchorElement && a.textContent?.includes("Estadísticas") === true;
      });
    }
    expect(llego, `Tab llegó a Estadísticas (${tam.width})`).toBe(true);
    const foco = await page.evaluate(() => {
      const e = getComputedStyle(document.activeElement as Element);
      return { estilo: e.outlineStyle, ancho: parseFloat(e.outlineWidth), color: e.outlineColor };
    });
    expect(foco.estilo).not.toBe("none");
    expect(foco.ancho).toBeGreaterThanOrEqual(2);
    expect(foco.color).toBe("rgb(251, 246, 236)"); // nav-ring #FBF6EC
    await contexto.close();
  }
});

test("38 · cargar /entrar y /plan no pide nada fuera del origen; la fuente es propia", async ({
  browser,
}) => {
  const origen = new URL(BASE).origin;
  const pedidas: string[] = [];
  const { contexto, page } = await conSesion(browser, conHtml);
  page.on("request", (r) => pedidas.push(r.url()));
  // /entrar sin sesión: otro contexto, sin cookies.
  const anonimo = await browser.newContext({ baseURL: BASE });
  const pa = await anonimo.newPage();
  pa.on("request", (r) => pedidas.push(r.url()));
  await abrir(pa, "/entrar");
  await abrir(page, "/plan");
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
  const ajenas = pedidas.filter((u) => !/^(data|blob):/.test(u) && new URL(u).origin !== origen);
  expect(ajenas).toEqual([]);
  expect(pedidas.some((u) => u.startsWith(origen) && /\.woff2(\?|$)/.test(u))).toBe(true);
  // La fuente propia SE USA (no basta con que el archivo se pida): el título la tiene en su font-family y está cargada.
  const familia = await pa.evaluate(
    () => getComputedStyle(document.querySelector(".font-display")!).fontFamily,
  );
  expect(familia.toLowerCase()).toContain("bricolage");
  const cargada = await pa.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some(
      (f) => f.family.toLowerCase().includes("bricolage") && f.status === "loaded",
    );
  });
  expect(cargada).toBe(true);
  await anonimo.close();
  await contexto.close();
});

test("39 · un espacio llamado <b>Casa</b> se lee literal", async ({ browser }) => {
  for (const tam of [MOVIL_1, ESCRITORIO]) {
    const { contexto, page } = await conSesion(browser, conHtml, tam);
    await abrir(page, "/plan");
    await expect(
      page.getByText(NOMBRE_CON_HTML, { exact: true }).filter({ visible: true }),
    ).toBeVisible();
    expect(await page.locator("b").count()).toBe(0);
    await contexto.close();
  }
});

test("43 · si E-10 falla, la vista muestra el error con su código y «Reintentar»; nunca navega", async ({
  browser,
}) => {
  const { contexto, page } = await conSesion(browser, conHtml);
  // Ninguna navegación indebida (a /empezar o /entrar) en todo el caso, aunque ocurra tarde.
  const destinos: string[] = [];
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) destinos.push(new URL(f.url()).pathname);
  });
  let falla = true;
  await page.route("**/api/v1/me", (ruta) =>
    falla
      ? ruta.fulfill({
          status: 500,
          contentType: "application/problem+json",
          body: JSON.stringify({ code: "internal", requestId: "r-43" }),
        })
      : ruta.continue(),
  );
  const primera = page.waitForResponse((r) => r.url().includes("/api/v1/me"));
  await page.goto("/plan");
  await primera;
  await expect(page.getByRole("alert").filter({ hasText: "r-43" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reintentar" })).toBeVisible();
  await expect(page.locator('nav[aria-label="Principal"]:visible')).toHaveCount(0);
  await expect(page).toHaveURL(`${BASE}/plan`);
  await expect(page.getByRole("button", { name: "Reintentar" })).toBeVisible();
  // Sin red: lo mismo.
  await page.unroute("**/api/v1/me");
  await page.route("**/api/v1/me", (ruta) => ruta.abort());
  const fallida = page.waitForEvent("requestfailed", (r) => r.url().includes("/api/v1/me"));
  await page.getByRole("button", { name: "Reintentar" }).click();
  await fallida;
  await expect(page.getByRole("button", { name: "Reintentar" })).toBeVisible();
  await expect(page).toHaveURL(`${BASE}/plan`);
  // Con E-10 sano, «Reintentar» muestra la vista.
  falla = false;
  await page.unroute("**/api/v1/me");
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reintentar" })).toHaveCount(0);
  expect(destinos.filter((d) => d !== "/plan")).toEqual([]);
  await contexto.close();
});

test("44 · si E-10 ya respondió y una recarga falla, la vista sigue visible", async ({
  browser,
}) => {
  const { contexto, page } = await conSesion(browser, conHtml);
  await abrir(page, "/plan");
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
  await page.route("**/api/v1/me", (ruta) =>
    ruta.fulfill({
      status: 500,
      contentType: "application/problem+json",
      body: JSON.stringify({ code: "internal", requestId: "r-44" }),
    }),
  );
  const recarga = page.waitForResponse((r) => r.url().includes("/api/v1/me"));
  // Volver a enfocar la ventana recarga las consultas.
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  expect((await recarga).status()).toBe(500);
  // Deja que el fallo se procese (React Query notifica en el siguiente ciclo) antes de las aserciones negativas.
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reintentar" })).toHaveCount(0);
  await expect(page.locator('nav[aria-label="Principal"]:visible')).toHaveCount(1);
  await contexto.close();
});

test("46 · /ajustes se abre desde las tres vistas; muestra el correo; Salir lleva a /entrar", async ({
  browser,
}) => {
  for (const tam of [MOVIL_1, ESCRITORIO]) {
    for (const vista of ["/plan", "/cuentas", "/estadisticas"]) {
      const { contexto, page } = await conSesion(browser, salida, tam);
      await abrir(page, vista);
      await page.getByRole("link", { name: "Ajustes" }).click();
      await expect(page).toHaveURL(`${BASE}/ajustes`);
      await expect(page.getByRole("heading", { level: 1, name: "Ajustes" })).toBeVisible();
      await expect(page.getByText(salida.correo)).toBeVisible();
      await expect(page.getByRole("button", { name: "Salir", exact: true })).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Salir de todos los dispositivos" }),
      ).toBeVisible();
      await contexto.close();
    }
  }
  // Salir desde ahí lleva a /entrar, y volver a /plan también. Con una sesión nueva, para no gastar la de los demás.
  const contexto = await browser.newContext({ baseURL: BASE });
  const page = await contexto.newPage();
  await abrir(page, "/entrar");
  await page.getByLabel("Correo").fill(salida.correo);
  await page.getByLabel("Contraseña", { exact: true }).fill(clave);
  // Quien ya tiene espacio no pasa por /empezar al entrar (se vigila desde antes de pulsar «Entrar»).
  const rutasAlEntrar: string[] = [];
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) rutasAlEntrar.push(new URL(f.url()).pathname);
  });
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(`${BASE}/plan`);
  expect(rutasAlEntrar).not.toContain("/empezar");
  await page.getByRole("link", { name: "Ajustes" }).click();
  await expect(page).toHaveURL(`${BASE}/ajustes`);
  // Sin parpadeo de error ni vuelta a /plan con la guardia montada: se vigila desde antes de pulsar «Salir».
  await page.evaluate(() => {
    (window as unknown as { __parpadeo: boolean }).__parpadeo = false;
    new MutationObserver(() => {
      if (document.body.textContent?.includes("No pudimos cargar tu espacio")) {
        (window as unknown as { __parpadeo: boolean }).__parpadeo = true;
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const rutas: string[] = [];
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) rutas.push(new URL(f.url()).pathname);
  });
  await page.getByRole("button", { name: "Salir", exact: true }).click();
  await expect(page).toHaveURL(`${BASE}/entrar`);
  expect(rutas.filter((r) => r === "/plan" || r === "/empezar")).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { __parpadeo: boolean }).__parpadeo)).toBe(
    false,
  );
  await page.goto("/plan");
  await expect(page).toHaveURL(`${BASE}/entrar`);
  await contexto.close();
});
