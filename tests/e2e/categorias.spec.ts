/**
 * E2E · Categorías (F6-02c; casos 1 a 39).
 *
 * Contra la app y el Supabase LOCAL con Mailpit, con personas propias (registro por el correo, como `cuentas.spec.ts`).
 * Lo que necesita un fallo raro (8, 13, 15, 21 a 24, 27 a 29, 35 y 36) se simula con `page.route` SOLO en la escritura: las
 * lecturas de E-32 son las reales (así se ve que la pantalla recarga y toma lo nuevo). El espacio, las categorías y sus
 * archivados se arman por la API (`page.request`), nunca por SQL. El pool `dueno` NO se cierra aquí. Sin `describe.serial`
 * ni pausas fijas.
 *
 * Cada prueba es independiente: crea categorías con nombre propio en el espacio COMUN de `beforeAll`. Las que miran grupos
 * vacíos usan sus propios espacios (B: solo «Alimentación»; V: sin semilla).
 */
import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page, type Route } from "@playwright/test";
import { abrir, BASE, reiniciarContadorIp } from "./_ayudantes";
import {
  archivarCategoriaPorApi,
  archivarSubcategoriaPorApi,
  categoriaPorApi,
  categoriasPorApi,
  conSesion,
  espacioConSemilla,
  perfilId,
  persona,
  quitarPersonas,
  renombrarCategoriaPorApi,
  subcategoriaPorApi,
  sumarColaborador,
  type CategoriaApi,
  type Persona,
} from "./_personas";

// ───────── Mundo compartido ─────────
const COMUN: { ana?: Persona; beto?: Persona; spaceId: string; anaId: string; betoId: string } = {
  spaceId: "",
  anaId: "",
  betoId: "",
};
/** Espacio B (solo «Alimentación», con sus 6 subcategorías) y V (sin categorías), de personas propias. */
const B: { persona?: Persona; spaceId: string } = { spaceId: "" };
const V: { persona?: Persona; spaceId: string } = { spaceId: "" };

const nombre = (p: string) => `${p} ${randomUUID().slice(0, 6)}`;
async function comoAna(browser: Browser) {
  if (!COMUN.ana) throw new Error("falta Ana");
  return conSesion(browser, COMUN.ana);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const ana = await persona(browser, "cat-ana", "Ana Dueña");
  COMUN.ana = ana;
  const a = await conSesion(browser, ana);
  await a.page.goto("/plan");
  COMUN.spaceId = await espacioConSemilla(a.page, ["food", "eating_out", "emergency_fund"]);
  COMUN.anaId = await perfilId(a.page);
  COMUN.beto = await persona(browser, "cat-beto", "Beto Colab");
  const b = await sumarColaborador(browser, a.page, COMUN.spaceId, COMUN.beto);
  COMUN.betoId = await perfilId(b.page);
  COMUN.beto.estado = await b.contexto.storageState();
  await b.contexto.close();
  await a.contexto.close();

  B.persona = await persona(browser, "cat-b", "Beatriz Sola");
  const sb = await conSesion(browser, B.persona);
  await sb.page.goto("/plan");
  B.spaceId = await espacioConSemilla(sb.page, ["food"]);
  await sb.contexto.close();

  V.persona = await persona(browser, "cat-v", "Vera Vacía");
  const sv = await conSesion(browser, V.persona);
  await sv.page.goto("/plan");
  V.spaceId = await espacioConSemilla(sv.page, []);
  await sv.contexto.close();
});
test.beforeEach(async () => {
  await reiniciarContadorIp();
});
test.afterAll(async () => {
  await quitarPersonas();
});

// ───────── Escrituras simuladas (R) ─────────
type Escritura = { metodo: string; ruta: string; cuerpo?: Record<string, unknown> };
type Respuesta = { status: number; cuerpo?: unknown } | "abortar";
const problema = (status: number, code: string, extra: Record<string, unknown> = {}) => ({
  status,
  cuerpo: { code, status, requestId: "r-1", ...extra },
});
const SIN_RESPUESTA: Respuesta = "abortar";
const OCUPADO = problema(503, "busy");

/**
 * Intercepta las rutas de categorías y subcategorías del espacio. Las lecturas (GET) pasan al servidor real y se cuentan;
 * una escritura que `responder` contesta se simula, y la que no, también pasa al servidor real. Toda escritura se anota.
 */
async function simular(
  page: Page,
  spaceId: string,
  responder: (e: Escritura) => Respuesta | undefined,
  leer?: (n: number) => Promise<Respuesta | undefined> | Respuesta | undefined,
) {
  const escrituras: Escritura[] = [];
  const estado = { lecturas: 0 };
  const patron = new RegExp(`/api/v1/spaces/${spaceId}/(categories|subcategories)`);
  await page.route(patron, async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "GET") {
      estado.lecturas += 1;
      const previa = await leer?.(estado.lecturas);
      if (previa === "abortar") return route.abort();
      if (previa) {
        return route.fulfill({
          status: previa.status,
          contentType: previa.status >= 400 ? "application/problem+json" : "application/json",
          body: JSON.stringify(previa.cuerpo ?? {}),
        });
      }
      return route.continue();
    }
    const datos = req.postData();
    const e: Escritura = {
      metodo: req.method(),
      ruta: url.pathname,
      cuerpo: datos ? (JSON.parse(datos) as Record<string, unknown>) : undefined,
    };
    escrituras.push(e);
    const r = responder(e);
    if (r === undefined) return route.continue();
    if (r === "abortar") return route.abort();
    return route.fulfill({
      status: r.status,
      contentType: r.status >= 400 ? "application/problem+json" : "application/json",
      body: r.cuerpo === undefined ? "" : JSON.stringify(r.cuerpo),
    });
  });
  return { escrituras, estado };
}

const esCrearCategoria = (e: Escritura) => e.metodo === "POST" && /\/categories$/.test(e.ruta);
const esEditarCategoria = (e: Escritura) =>
  e.metodo === "PATCH" && /\/categories\/[^/]+$/.test(e.ruta);
const esArchivarCategoria = (e: Escritura) => /\/categories\/[^/]+\/archive$/.test(e.ruta);
const esDesarchivarCategoria = (e: Escritura) => /\/categories\/[^/]+\/unarchive$/.test(e.ruta);
const esCrearSub = (e: Escritura) => e.metodo === "POST" && /\/subcategories$/.test(e.ruta);
const esEditarSub = (e: Escritura) =>
  e.metodo === "PATCH" && /\/subcategories\/[^/]+$/.test(e.ruta);
const esArchivarSub = (e: Escritura) => /\/subcategories\/[^/]+\/archive$/.test(e.ruta);
const esDesarchivarSub = (e: Escritura) => /\/subcategories\/[^/]+\/unarchive$/.test(e.ruta);

const TEXTO_CAMBIO_AJENO = "Alguien cambió esta categoría. Revisa y vuelve a intentarlo.";
const TEXTO_DUDOSO = "No sabemos si se guardó. Revisa antes de repetir.";
const TEXTO_NO_SE_CREO = "No sabemos si se creó. Revisa la lista antes de crearla otra vez.";

/** Arma una categoría con nombre propio en el espacio COMUN y devuelve una sesión de Ana. */
async function conCategoria(browser: Browser, grupo: CategoriaApi["group"] = "needs") {
  const s = await comoAna(browser);
  const c = await categoriaPorApi(s.page, COMUN.spaceId, nombre("Cat"), grupo);
  return { ...s, c };
}
const hoja = (page: Page) => page.getByRole("dialog");
/** Abre el detalle y espera a tener los datos de E-32: lo que se cambie después ya no llega en la primera carga. */
async function abrirDetalle(page: Page, c: CategoriaApi) {
  await abrir(page, detalle(c.id));
  await expect(page.getByRole("heading", { level: 1, name: c.name })).toBeVisible();
}
const detalle = (id: string) => `/plan/categorias/${id}`;

// ───────── 0 · acceso ─────────
test("1 · /ajustes tiene la fila «Categorías» (≥ 44 px, con chevron) y lleva a /plan/categorias", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  await abrir(page, "/ajustes");
  const fila = page.getByRole("link", { name: "Categorías", exact: true });
  await expect(fila).toBeVisible();
  const otra = page.getByRole("link", { name: "Espacio e invitación" });
  const [a, b] = [await fila.boundingBox(), await otra.boundingBox()];
  expect(a?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(a?.height).toBe(b?.height);
  expect(a?.width).toBe(b?.width);
  await expect(fila.locator("svg")).toHaveCount(1);
  await fila.click();
  await expect(page).toHaveURL(`${BASE}/plan/categorias`);
  await expect(page.getByRole("heading", { level: 1, name: "Categorías" })).toBeVisible();
  await contexto.close();
});

test("2 · /plan sigue diciendo «Próximamente» con un enlace «Categorías»; «Plan» está activa en la lista y en el detalle", async ({
  browser,
}) => {
  const { contexto, page, c } = await conCategoria(browser);
  await abrir(page, "/plan");
  await expect(page.getByText("Próximamente")).toBeVisible();
  const enlace = page.getByRole("main").getByRole("link", { name: "Categorías" });
  await expect(enlace).toHaveCount(1);
  await enlace.click();
  await expect(page).toHaveURL(`${BASE}/plan/categorias`);
  const plan = page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Plan" });
  await expect(plan.first()).toHaveAttribute("aria-current", "page");
  await abrirDetalle(page, c);
  await expect(page.getByRole("heading", { level: 1, name: c.name })).toBeVisible();
  await expect(plan.first()).toHaveAttribute("aria-current", "page");
  await contexto.close();
});

// ───────── 1 · P5 ─────────
test("3, 5, 6 y 39 · cuatro tarjetas en orden (h2), subcategorías separadas por « · », archivadas plegadas (h3)", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  if (!B.persona) throw new Error("falta B");
  const { contexto, page } = await conSesion(browser, B.persona);
  const vieja = await categoriaPorApi(page, B.spaceId, "Vieja", "wants");
  await archivarCategoriaPorApi(page, B.spaceId, vieja);
  const sembrada = (await categoriasPorApi(page, B.spaceId)).find((c) => c.name === "Alimentación");
  const primera = sembrada?.subcategories[0];
  if (!primera) throw new Error("falta la subcategoría");
  await archivarSubcategoriaPorApi(page, B.spaceId, primera);
  const delServidor = await categoriasPorApi(page, B.spaceId);

  await abrir(page, "/plan/categorias");
  const h2 = page.getByRole("main").getByRole("heading", { level: 2 });
  await expect(h2).toHaveText(["Necesidades", "Deseos", "Ahorro", "Inversión"]);
  for (const g of ["needs", "wants", "savings", "investment"]) {
    await expect(
      page.getByTestId(`grupo-${g}`).getByRole("button", { name: "+ Categoría" }),
    ).toHaveCount(1);
  }
  // c3: grupos sin categorías activas (la archivada «Vieja» no cuenta)
  for (const g of ["wants", "savings", "investment"]) {
    await expect(page.getByTestId(`grupo-${g}`)).toContainText("Sin categorías en este grupo.");
  }
  await expect(page.getByTestId("grupo-needs")).not.toContainText("Sin categorías en este grupo.");
  await expect(page.getByTestId("grupo-wants")).not.toContainText("Vieja");

  // c5: nombre y, debajo, las subcategorías en el orden del servidor
  const alimentacion = delServidor.find((c) => c.name === "Alimentación");
  if (!alimentacion) throw new Error("falta Alimentación");
  expect(alimentacion.subcategories).toHaveLength(6);
  const fila = page.getByTestId("fila-categoria").filter({ hasText: "Alimentación" });
  await expect(fila.getByTestId("categoria-nombre")).toHaveText("Alimentación");
  await expect(fila.getByTestId("categoria-subs")).toHaveText(
    alimentacion.subcategories
      .filter((s) => !s.archived)
      .map((s) => s.name)
      .join(" · "),
  );
  await fila.click();
  await expect(page).toHaveURL(`${BASE}/plan/categorias/${alimentacion.id}`);
  await page.goBack();

  // c6 y c39: «Archivadas (1)» es un h3 plegado
  const h3 = page.getByRole("heading", { level: 3, name: "Archivadas (1)" });
  await expect(h3).toBeVisible();
  const plegable = h3.getByRole("button");
  await expect(plegable).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("fila-archivada")).toHaveCount(0);
  await plegable.click();
  const archivada = page.getByTestId("fila-archivada");
  await expect(archivada).toHaveCount(1);
  await expect(archivada).toContainText("Vieja");
  await expect(archivada).toContainText("Deseos");
  await expect(archivada.getByRole("button", { name: "Desarchivar" })).toBeVisible();
  await contexto.close();
});

test("7 · un espacio sin categorías muestra las cuatro tarjetas con su texto vacío y «+ Categoría»", async ({
  browser,
}) => {
  if (!V.persona) throw new Error("falta V");
  const { contexto, page } = await conSesion(browser, V.persona);
  await abrir(page, "/plan/categorias");
  await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText([
    "Necesidades",
    "Deseos",
    "Ahorro",
    "Inversión",
  ]);
  for (const g of ["needs", "wants", "savings", "investment"]) {
    const t = page.getByTestId(`grupo-${g}`);
    await expect(t).toContainText("Sin categorías en este grupo.");
    await expect(t.getByRole("button", { name: "+ Categoría" })).toBeVisible();
  }
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(0);
  await contexto.close();
});

test("8 (R) · cargando: un esqueleto; error: «No pudimos cargar las categorías.» y «Reintentar» vuelve a pedir E-32", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  let soltar: () => void = () => undefined;
  const compuerta = new Promise<void>((r) => (soltar = r));
  const s = await simular(
    page,
    COMUN.spaceId,
    () => undefined,
    async (n) => {
      if (n !== 1) return undefined;
      await compuerta;
      return problema(500, "internal");
    },
  );
  await page.goto("/plan/categorias");
  await expect(page.getByTestId("esqueleto-categorias")).toBeVisible();
  soltar();
  await expect(page.getByText("No pudimos cargar las categorías.")).toBeVisible();
  await expect(page.getByTestId("esqueleto-categorias")).toHaveCount(0);
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByTestId("grupo-needs")).toBeVisible();
  await expect(page.getByText("No pudimos cargar las categorías.")).toHaveCount(0);
  expect(s.estado.lecturas).toBe(2);
  await contexto.close();
});

test("9 · el colaborador crea una categoría y la ve en la lista", async ({ browser }) => {
  if (!COMUN.beto) throw new Error("falta Beto");
  const { contexto, page } = await conSesion(browser, COMUN.beto);
  const n = nombre("De Beto");
  await abrir(page, "/plan/categorias");
  await page.getByTestId("grupo-wants").getByRole("button", { name: "+ Categoría" }).click();
  await hoja(page).getByLabel("Nombre").fill(n);
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  await expect(hoja(page)).toHaveCount(0);
  await expect(page.getByTestId("grupo-wants").getByText(n)).toBeVisible();
  await contexto.close();
});

test("6 · «Desarchivar» en la lista la devuelve a su grupo, con la versión vigente", async ({
  browser,
}) => {
  const { contexto, page, c } = await conCategoria(browser, "savings");
  const archivada = await archivarCategoriaPorApi(page, COMUN.spaceId, c);
  await abrir(page, "/plan/categorias");
  await page
    .getByRole("heading", { level: 3, name: /^Archivadas/ })
    .getByRole("button")
    .click();
  const peticion = page.waitForRequest((r) => r.url().endsWith(`/categories/${c.id}/unarchive`));
  await page
    .getByTestId("fila-archivada")
    .filter({ hasText: c.name })
    .getByRole("button", { name: "Desarchivar" })
    .click();
  expect((await peticion).postDataJSON()).toEqual({ version: archivada.version });
  await expect(page.getByText("Categoría desarchivada.")).toBeVisible();
  await expect(page.getByTestId("grupo-savings").getByText(c.name, { exact: true })).toBeVisible();
  await contexto.close();
});

// ───────── 2 · crear categoría ─────────
test("10 y 11 · «+ Categoría» abre «Nueva categoría en Deseos»; un nombre vacío no envía nada; 201 → se cierra, aparece en su grupo y «Categoría creada.»", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posts.push(r.url());
  });
  await abrir(page, "/plan/categorias");
  await page.getByTestId("grupo-wants").getByRole("button", { name: "+ Categoría" }).click();
  await expect(hoja(page).getByText("Nueva categoría en Deseos")).toBeVisible();
  // c10: vacío y solo espacios → error junto al campo, sin petición
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  await expect(hoja(page).getByRole("alert")).toContainText(/nombre/i);
  await hoja(page).getByLabel("Nombre").fill("   ");
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  await expect(hoja(page).getByRole("alert")).toContainText(/nombre/i);
  await hoja(page).getByLabel("Nombre").fill("a".repeat(41));
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  await expect(hoja(page).getByRole("alert")).toContainText("40");
  expect(posts.filter((u) => u.includes("/categories"))).toHaveLength(0);
  // c11
  const n = nombre("Gatos");
  await hoja(page).getByLabel("Nombre").fill(`  ${n}  `);
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  await expect(hoja(page)).toHaveCount(0);
  await expect(page.getByTestId("grupo-wants").getByText(n, { exact: true })).toBeVisible();
  await expect(page.getByText("Categoría creada.")).toBeVisible();
  const guardada = (await categoriasPorApi(page, COMUN.spaceId)).find((c) => c.name === n);
  expect(guardada?.group).toBe("wants");
  await contexto.close();
});

test("12 · dos toques seguidos en «Crear» → una sola petición", async ({ browser }) => {
  const { contexto, page } = await comoAna(browser);
  const creaciones: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/categories$/.test(new URL(r.url()).pathname)) {
      creaciones.push(r.url());
    }
  });
  await abrir(page, "/plan/categorias");
  await page.getByTestId("grupo-savings").getByRole("button", { name: "+ Categoría" }).click();
  const n = nombre("Doble");
  await hoja(page).getByLabel("Nombre").fill(n);
  await hoja(page).getByRole("button", { name: "Crear" }).dblclick();
  await expect(page.getByTestId("grupo-savings").getByText(n)).toBeVisible();
  expect(creaciones).toHaveLength(1);
  expect((await categoriasPorApi(page, COMUN.spaceId)).filter((c) => c.name === n)).toHaveLength(1);
  await contexto.close();
});

test("13 (R) · 409 name_taken sin archivedId → «Ya existe una categoría con ese nombre.» junto al campo", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const s = await simular(page, COMUN.spaceId, (e) =>
    esCrearCategoria(e) ? problema(409, "name_taken") : undefined,
  );
  await abrir(page, "/plan/categorias");
  await page.getByTestId("grupo-needs").getByRole("button", { name: "+ Categoría" }).click();
  await hoja(page).getByLabel("Nombre").fill(nombre("Repetida"));
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  const campo = hoja(page).getByLabel("Nombre");
  await expect(hoja(page).getByRole("alert")).toHaveText("Ya existe una categoría con ese nombre.");
  await expect(campo).toHaveAttribute("aria-invalid", "true");
  await expect(hoja(page)).toBeVisible();
  expect(s.escrituras).toHaveLength(1);
  await contexto.close();
});

test("14 · name_taken con archivedId → «Ya existe «X», archivada.» y «Desarchivar «X»»: llama a E-36 con su versión y vuelve a su grupo de siempre", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page } = await comoAna(browser);
  const n = nombre("Archivada");
  const c = await categoriaPorApi(page, COMUN.spaceId, n, "needs");
  const renombrada = await renombrarCategoriaPorApi(page, COMUN.spaceId, c, `${n} b`);
  const vuelta = await renombrarCategoriaPorApi(page, COMUN.spaceId, renombrada, n);
  const peticiones: { ruta: string; cuerpo: unknown }[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") {
      peticiones.push({ ruta: new URL(r.url()).pathname, cuerpo: r.postDataJSON() as unknown });
    }
  });
  await abrir(page, "/plan/categorias");
  await expect(page.getByTestId("grupo-needs").getByText(n, { exact: true })).toBeVisible();
  // se archiva en otro lado con la pantalla ya abierta: en memoria sigue activa
  const archivada = await archivarCategoriaPorApi(page, COMUN.spaceId, vuelta);
  expect(archivada.version).toBeGreaterThan(c.version + 1);
  // Se intenta crear en OTRO grupo: la archivada vuelve al suyo, no al de la hoja.
  await page.getByTestId("grupo-wants").getByRole("button", { name: "+ Categoría" }).click();
  await hoja(page).getByLabel("Nombre").fill(n);
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  // Mismo nombre en otro grupo sí se puede si no existe; aquí la API compara por categoría, no por grupo.
  await expect(hoja(page).getByText(`Ya existe «${n}», archivada.`)).toBeVisible();
  const boton = hoja(page).getByRole("button", { name: `Desarchivar «${n}»` });
  await expect(boton).toBeVisible();
  await boton.click();
  await expect(hoja(page)).toHaveCount(0);
  const e36 = peticiones.find((p) => p.ruta.endsWith(`/categories/${c.id}/unarchive`));
  expect(e36?.cuerpo).toEqual({ version: archivada.version });
  // «su grupo de siempre»: needs, no wants
  await expect(page.getByTestId("grupo-needs").getByText(n, { exact: true })).toBeVisible();
  await expect(page.getByTestId("grupo-wants").getByText(n, { exact: true })).toHaveCount(0);
  // y no se creó otra con el mismo nombre
  expect(peticiones.filter((p) => /\/categories$/.test(p.ruta))).toHaveLength(1);
  const lista = await categoriasPorApi(page, COMUN.spaceId);
  expect(lista.filter((x) => x.name === n)).toHaveLength(1);
  expect(lista.find((x) => x.name === n)).toMatchObject({
    id: c.id,
    archived: false,
    group: "needs",
  });
  await contexto.close();
});

test("15 (R) · sin respuesta o busy en E-33 → no se reenvía; se recarga E-32 y la hoja conserva lo escrito con «No sabemos si se creó…»", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  for (const [modo, respuesta] of [
    ["sin respuesta", SIN_RESPUESTA],
    ["busy", OCUPADO],
  ] as const) {
    const { contexto, page } = await comoAna(browser);
    const s = await simular(page, COMUN.spaceId, (e) =>
      esCrearCategoria(e) ? respuesta : undefined,
    );
    await abrir(page, "/plan/categorias");
    await expect(page.getByTestId("grupo-needs")).toBeVisible();
    const lecturas = s.estado.lecturas;
    await page.getByTestId("grupo-needs").getByRole("button", { name: "+ Categoría" }).click();
    const n = nombre("Dudosa");
    await hoja(page).getByLabel("Nombre").fill(n);
    await hoja(page).getByRole("button", { name: "Crear" }).click();
    await expect(hoja(page).getByText(TEXTO_NO_SE_CREO), modo).toBeVisible();
    await expect(hoja(page).getByLabel("Nombre"), modo).toHaveValue(n);
    await expect.poll(() => s.estado.lecturas, modo).toBeGreaterThan(lecturas);
    expect(s.escrituras, `${modo}: una sola escritura, sin reenvío`).toHaveLength(1);
    await contexto.close();
  }
});

test("15 (R) · atrás con la petición en vuelo: la duda la dice la página y no se retrocede de más", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  let soltar: () => void = () => undefined;
  const compuerta = new Promise<void>((r) => (soltar = r));
  await page.route(`**/api/v1/spaces/${COMUN.spaceId}/categories`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await compuerta;
    return route.abort();
  });
  await abrir(page, "/plan");
  await page.getByRole("main").getByRole("link", { name: "Categorías" }).click();
  await page.getByTestId("grupo-needs").getByRole("button", { name: "+ Categoría" }).click();
  await hoja(page).getByLabel("Nombre").fill(nombre("Vuelo"));
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  await page.goBack();
  await expect(hoja(page)).toHaveCount(0);
  soltar();
  await expect(page.getByRole("alert").filter({ hasText: TEXTO_NO_SE_CREO })).toBeVisible();
  await expect(page).toHaveURL(`${BASE}/plan/categorias`);
  await contexto.close();
});

test("16 · el atrás del navegador cierra la hoja y deja a la persona en /plan/categorias", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  await abrir(page, "/plan/categorias");
  await page.getByTestId("grupo-needs").getByRole("button", { name: "+ Categoría" }).click();
  await expect(hoja(page)).toBeVisible();
  await page.goBack();
  await expect(hoja(page)).toHaveCount(0);
  await expect(page).toHaveURL(`${BASE}/plan/categorias`);
  // recargar con la hoja abierta no envía nada
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") posts.push(r.url());
  });
  await page.getByTestId("grupo-needs").getByRole("button", { name: "+ Categoría" }).click();
  await expect(hoja(page)).toBeVisible();
  await page.reload();
  await page.waitForLoadState("networkidle");
  expect(posts).toEqual([]);
  await contexto.close();
});

// ───────── 3 · detalle ─────────
test("17 y 39 · el detalle: h1 con el nombre, campo, grupos como radios, aviso, «Guardar» principal, «Subcategorías» (h3) y «Archivar categoría» al final", async ({
  browser,
}) => {
  const { contexto, page, c } = await conCategoria(browser, "savings");
  await abrirDetalle(page, c);
  await expect(page.getByRole("heading", { level: 1, name: c.name })).toBeVisible();
  await expect(page.getByLabel("Nombre")).toHaveValue(c.name);
  const radios = page.getByRole("radio");
  await expect(radios).toHaveCount(4);
  await expect(page.getByRole("radio", { name: "Ahorro" })).toBeChecked();
  for (const otro of ["Necesidades", "Deseos", "Inversión"]) {
    await expect(page.getByRole("radio", { name: otro })).not.toBeChecked();
  }
  await expect(page.getByText("Cambiar de grupo mueve también su historial.")).toBeVisible();
  const guardar = page.getByRole("button", { name: "Guardar", exact: true });
  await expect(guardar).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Subcategorías" })).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Subcategoría" })).toBeVisible();
  const archivar = page.getByRole("button", { name: "Archivar categoría" });
  await expect(archivar).toBeVisible();
  // «Guardar» es la acción principal (menta) y «Archivar categoría» tiene estilo de peligro
  await expect(guardar).toHaveClass(/bg-highlight/);
  await expect(archivar).not.toHaveClass(/bg-highlight/);
  await expect(archivar).toHaveClass(/destructive|danger/);
  // «Archivar categoría» es lo último de la página
  const [yArchivar, yGuardar, ySub] = [
    (await archivar.boundingBox())?.y ?? 0,
    (await guardar.boundingBox())?.y ?? 0,
    (await page.getByRole("button", { name: "+ Subcategoría" }).boundingBox())?.y ?? 0,
  ];
  expect(yArchivar).toBeGreaterThan(ySub);
  expect(ySub).toBeGreaterThan(yGuardar);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await contexto.close();
});

test("18 · un id inexistente, de otro espacio o mal formado → «Esta categoría no existe.» y «Volver a Categorías»", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const deOtroEspacio = (await categoriasPorApi(page, COMUN.spaceId))[0];
  if (!deOtroEspacio) throw new Error("el espacio no tiene categorías");
  // una categoría de OTRO espacio: Beatriz (B) tiene «Alimentación»
  if (!B.persona) throw new Error("falta B");
  const b = await conSesion(browser, B.persona);
  const ajena = (await categoriasPorApi(b.page, B.spaceId))[0];
  await b.contexto.close();
  if (!ajena) throw new Error("falta la categoría ajena");
  for (const id of [randomUUID(), ajena.id, "no-es-un-uuid"]) {
    await abrir(page, detalle(id));
    await expect(page.getByText("Esta categoría no existe.")).toBeVisible();
    const volver = page.getByRole("link", { name: "Volver a Categorías" });
    await expect(volver).toBeVisible();
    await expect(page.getByRole("button", { name: "Guardar" })).toHaveCount(0);
    if (id === "no-es-un-uuid") {
      await volver.click();
      await expect(page).toHaveURL(`${BASE}/plan/categorias`);
    }
  }
  await contexto.close();
});

test("19 y 20 · sin cambios «Guardar» no envía y dice «No hay cambios para guardar.»; cambiar nombre y grupo → 200, todo muestra lo nuevo y «Cambios guardados.»", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page, c } = await conCategoria(browser, "needs");
  const escrituras: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") escrituras.push(`${r.method()} ${r.url()}`);
  });
  await abrirDetalle(page, c);
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText("No hay cambios para guardar.")).toBeVisible();
  expect(escrituras).toEqual([]);

  // c20: nombre y grupo
  const nuevo = nombre("Renombrada");
  await page.getByLabel("Nombre").fill(nuevo);
  await page.getByRole("radio", { name: "Inversión" }).check();
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText("Cambios guardados.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: nuevo })).toBeVisible();
  await expect(page.getByLabel("Nombre")).toHaveValue(nuevo);
  await expect(page.getByRole("radio", { name: "Inversión" })).toBeChecked();
  expect(escrituras).toHaveLength(1);
  // la lista muestra la categoría en la tarjeta del grupo nuevo
  await page.getByRole("link", { name: "Todas las categorías" }).click();
  await expect(
    page.getByTestId("grupo-investment").getByText(nuevo, { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("grupo-needs").getByText(nuevo, { exact: true })).toHaveCount(0);
  await contexto.close();
});

test("21 (R) · name_taken al editar: junto al campo; con archivedId nombra a la archivada", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page, c } = await conCategoria(browser);
  const otra = await categoriaPorApi(page, COMUN.spaceId, nombre("Vieja"), "wants");
  let respuesta: Respuesta = problema(409, "name_taken");
  await simular(page, COMUN.spaceId, (e) => (esEditarCategoria(e) ? respuesta : undefined));
  await abrirDetalle(page, c);
  // se archiva con la pantalla ya abierta: para nombrarla hay que recargar E-32
  await archivarCategoriaPorApi(page, COMUN.spaceId, otra);
  await page.getByLabel("Nombre").fill(nombre("Otro"));
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Ya existe una categoría con ese nombre." }),
  ).toBeVisible();
  await expect(page.getByLabel("Nombre")).toHaveAttribute("aria-invalid", "true");
  respuesta = problema(409, "name_taken", { archivedId: otra.id });
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(
    page.getByText(
      `Ya existe «${otra.name}», archivada. Desarchívala desde la lista o usa otro nombre.`,
    ),
  ).toBeVisible();
  await contexto.close();
});

test("22 (R) · version_conflict → se recarga E-32, el formulario toma los datos nuevos y dice el texto; no se reenvía", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page, c } = await conCategoria(browser);
  const s = await simular(page, COMUN.spaceId, (e) =>
    esEditarCategoria(e) ? problema(409, "version_conflict") : undefined,
  );
  await abrirDetalle(page, c);
  // otra persona la renombra mientras esta pantalla está abierta
  const ajeno = nombre("Cambio ajeno");
  await renombrarCategoriaPorApi(page, COMUN.spaceId, c, ajeno);
  const lecturas = s.estado.lecturas;
  await page.getByLabel("Nombre").fill(nombre("Mío"));
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText(TEXTO_CAMBIO_AJENO)).toBeVisible();
  await expect(page.getByLabel("Nombre")).toHaveValue(ajeno);
  await expect(page.getByRole("heading", { level: 1, name: ajeno })).toBeVisible();
  expect(s.estado.lecturas).toBeGreaterThan(lecturas);
  expect(s.escrituras).toHaveLength(1);
  await contexto.close();
});

test("23 (R) · resource_archived al editar → se recarga E-32 y la página pasa a solo lectura", async ({
  browser,
}) => {
  const { contexto, page, c } = await conCategoria(browser);
  await simular(page, COMUN.spaceId, (e) =>
    esEditarCategoria(e) ? problema(409, "resource_archived") : undefined,
  );
  await abrirDetalle(page, c);
  await archivarCategoriaPorApi(page, COMUN.spaceId, c); // se archivó en otro lado
  await page.getByLabel("Nombre").fill(nombre("Tarde"));
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText("Archivada", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Nombre")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Desarchivar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Guardar", exact: true })).toHaveCount(0);
  await contexto.close();
});

test("24 (R) · sin respuesta o busy al editar → no se reenvía; se recarga E-32 y aparece el texto dudoso", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  for (const [modo, respuesta] of [
    ["sin respuesta", SIN_RESPUESTA],
    ["busy", OCUPADO],
  ] as const) {
    const { contexto, page, c } = await conCategoria(browser);
    const s = await simular(page, COMUN.spaceId, (e) =>
      esEditarCategoria(e) ? respuesta : undefined,
    );
    await abrirDetalle(page, c);
    const lecturas = s.estado.lecturas;
    await page.getByLabel("Nombre").fill(nombre("Dudo"));
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: /no sabemos si se guardó/i }),
      modo,
    ).toBeVisible();
    await expect.poll(() => s.estado.lecturas, modo).toBeGreaterThan(lecturas);
    expect(s.escrituras, modo).toHaveLength(1);
    await contexto.close();
  }
  expect(TEXTO_DUDOSO).toMatch(/guardó/);
});

// ───────── 4 · archivar y desarchivar ─────────
test("25 · «Archivar categoría» abre el diálogo con el texto del c25; «Cancelar» no envía nada", async ({
  browser,
}) => {
  const { contexto, page, c } = await conCategoria(browser);
  const escrituras: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") escrituras.push(r.url());
  });
  await abrirDetalle(page, c);
  await page.getByRole("button", { name: "Archivar categoría" }).click();
  const dialogo = page.getByRole("alertdialog");
  await expect(dialogo.getByRole("heading", { name: `¿Archivar «${c.name}»?` })).toBeVisible();
  await expect(
    dialogo.getByText(
      "Lo que tenga disponible vuelve a Por asignar. Si la desarchivas, no regresa. Ya no aparecerá al registrar ni al asignar.",
    ),
  ).toBeVisible();
  await dialogo.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialogo).toHaveCount(0);
  expect(escrituras).toEqual([]);
  await expect(page.getByRole("button", { name: "Archivar categoría" })).toBeVisible();
  await contexto.close();
});

test("26 · archivar con disponible 0 → /plan/categorias, entre las archivadas y «Categoría archivada.»", async ({
  browser,
}) => {
  const { contexto, page, c } = await conCategoria(browser, "wants");
  await abrirDetalle(page, c);
  await page.getByRole("button", { name: "Archivar categoría" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Archivar" }).click();
  await expect(page).toHaveURL(`${BASE}/plan/categorias`);
  await expect(page.getByText("Categoría archivada.")).toBeVisible();
  await expect(page.getByTestId("grupo-wants").getByText(c.name, { exact: true })).toHaveCount(0);
  const plegable = page
    .getByRole("heading", { level: 3, name: /^Archivadas \(\d+\)$/ })
    .getByRole("button");
  await plegable.click();
  await expect(page.getByTestId("fila-archivada").filter({ hasText: c.name })).toBeVisible();
  await contexto.close();
});

test("26 (R) · con returnedToUnassigned «70000.00» → «$ 70.000 volvieron a Por asignar.»", async ({
  browser,
}) => {
  const { contexto, page, c } = await conCategoria(browser);
  await simular(page, COMUN.spaceId, (e) =>
    esArchivarCategoria(e)
      ? {
          status: 200,
          cuerpo: {
            ...c,
            archived: true,
            version: c.version + 1,
            returnedToUnassigned: "70000.00",
          },
        }
      : undefined,
  );
  await abrirDetalle(page, c);
  await page.getByRole("button", { name: "Archivar categoría" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Archivar" }).click();
  await expect(page).toHaveURL(`${BASE}/plan/categorias`);
  await expect(page.getByText("$ 70.000 volvieron a Por asignar.")).toBeVisible();
  await expect(page.getByText("Categoría archivada.")).toHaveCount(0);
  await contexto.close();
});

test("27 (R) · negative_available → el diálogo se cierra, el texto del c27 y la categoría sigue activa", async ({
  browser,
}) => {
  const { contexto, page, c } = await conCategoria(browser);
  await simular(page, COMUN.spaceId, (e) =>
    esArchivarCategoria(e) ? problema(409, "negative_available") : undefined,
  );
  await abrirDetalle(page, c);
  await page.getByRole("button", { name: "Archivar categoría" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Archivar" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(
    page.getByText(
      "Tiene sobregiro: se gastó más de lo asignado. Cúbrelo en el Plan y vuelve a intentarlo.",
    ),
  ).toBeVisible();
  await expect(page).toHaveURL(`${BASE}${detalle(c.id)}`);
  await expect(page.getByRole("button", { name: "Archivar categoría" })).toBeVisible();
  await expect(page.getByText("Archivada", { exact: true })).toHaveCount(0);
  await contexto.close();
});

test("28 (R) · 422 amount_out_of_range al archivar → el texto del c28", async ({ browser }) => {
  const { contexto, page, c } = await conCategoria(browser);
  await simular(page, COMUN.spaceId, (e) =>
    esArchivarCategoria(e) ? problema(422, "amount_out_of_range") : undefined,
  );
  await abrirDetalle(page, c);
  await page.getByRole("button", { name: "Archivar categoría" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Archivar" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(
    page.getByText(
      "No se puede archivar por los movimientos de esta categoría. Revisa (corrige o anula) sus movimientos.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Archivar categoría" })).toBeVisible();
  await contexto.close();
});

test("29 (R) · version_conflict al archivar → recarga y el texto del c22; sin respuesta o busy → recarga y texto dudoso, sin reenviar", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  for (const [modo, respuesta, texto] of [
    ["version_conflict", problema(409, "version_conflict"), TEXTO_CAMBIO_AJENO],
    ["sin respuesta", SIN_RESPUESTA, TEXTO_DUDOSO],
    ["busy", OCUPADO, /no sabemos si se guardó/i],
  ] as const) {
    const { contexto, page, c } = await conCategoria(browser);
    const s = await simular(page, COMUN.spaceId, (e) =>
      esArchivarCategoria(e) ? respuesta : undefined,
    );
    await abrirDetalle(page, c);
    const lecturas = s.estado.lecturas;
    await page.getByRole("button", { name: "Archivar categoría" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Archivar" }).click();
    await expect(page.getByRole("alert").filter({ hasText: texto }), modo).toBeVisible();
    await expect.poll(() => s.estado.lecturas, modo).toBeGreaterThan(lecturas);
    expect(s.escrituras, modo).toHaveLength(1);
    await expect(page.getByRole("alertdialog"), modo).toHaveCount(0);
    await contexto.close();
  }
});

test("30 · una archivada se ve en solo lectura con «Desarchivar»; al desarchivar vuelve editable", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page, c } = await conCategoria(browser, "wants");
  await subcategoriaPorApi(page, COMUN.spaceId, c.id, "Hija");
  await archivarCategoriaPorApi(
    page,
    COMUN.spaceId,
    (await categoriasPorApi(page, COMUN.spaceId)).find((x) => x.id === c.id) ?? c,
  );
  await abrirDetalle(page, c);
  await expect(page.getByRole("heading", { level: 1, name: c.name })).toBeVisible();
  await expect(page.getByText("Archivada", { exact: true })).toBeVisible();
  await expect(page.getByTestId("grupo-actual")).toHaveText("Deseos");
  await expect(page.getByLabel("Nombre")).toHaveCount(0);
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByText("Hija")).toBeVisible();
  await expect(page.getByTestId("fila-subcategoria")).toHaveCount(0); // sin acciones: no son tocables
  await expect(page.getByRole("button", { name: "+ Subcategoría" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Archivar categoría" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Guardar", exact: true })).toHaveCount(0);
  const desarchivar = page.getByRole("button", { name: "Desarchivar", exact: true });
  await expect(desarchivar).toHaveClass(/bg-highlight/);
  await desarchivar.click();
  await expect(page.getByLabel("Nombre")).toHaveValue(c.name);
  await expect(page.getByText("Archivada", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Subcategoría" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Archivar categoría" })).toBeVisible();
  await contexto.close();
});

test("30 (R) · desarchivar con version_conflict → recarga y el texto del c22; un 200 sin cambio cuenta como éxito", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page, c } = await conCategoria(browser);
  const archivada = await archivarCategoriaPorApi(page, COMUN.spaceId, c);
  let respuesta: Respuesta = problema(409, "version_conflict");
  const s = await simular(page, COMUN.spaceId, (e) =>
    esDesarchivarCategoria(e) ? respuesta : undefined,
  );
  await abrirDetalle(page, c);
  const lecturas = s.estado.lecturas;
  await page.getByRole("button", { name: "Desarchivar", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: TEXTO_CAMBIO_AJENO })).toBeVisible();
  await expect.poll(() => s.estado.lecturas).toBeGreaterThan(lecturas);
  await expect(page.getByText("Archivada", { exact: true })).toBeVisible();
  // un 200 «sin cambio» (la categoría ya estaba activa en el servidor) es éxito
  // otra persona la desarchivó: el servidor responde 200 sin escribir y E-32 ya la trae activa
  const u = await page.request.post(
    `/api/v1/spaces/${COMUN.spaceId}/categories/${c.id}/unarchive`,
    {
      headers: { Origin: BASE },
      data: { version: archivada.version },
    },
  );
  expect(u.status()).toBe(200);
  // el cuerpo simulado es el que E-36 devolvió de verdad (su contrato es estricto)
  respuesta = { status: 200, cuerpo: (await u.json()) as unknown };
  await page.getByRole("button", { name: "Desarchivar", exact: true }).click();
  await expect(page.getByText("Categoría desarchivada.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Archivar categoría" })).toBeVisible();
  await contexto.close();
});

// ───────── 5 · subcategorías ─────────
test("31, 32 y 34 · crear, tocar para renombrar y archivar una subcategoría; aparece en la fila de P5", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { contexto, page, c } = await conCategoria(browser);
  const escrituras: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") escrituras.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  await abrirDetalle(page, c);
  // c32: crear (con validación del nombre del c10)
  await page.getByRole("button", { name: "+ Subcategoría" }).click();
  await expect(hoja(page).getByText("Nueva subcategoría")).toBeVisible();
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  await expect(hoja(page).getByRole("alert")).toContainText(/nombre/i);
  expect(escrituras).toEqual([]);
  const sub = nombre("Sub");
  await hoja(page).getByLabel("Nombre").fill(sub);
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  await expect(hoja(page)).toHaveCount(0);
  const fila = page.getByTestId("fila-subcategoria").filter({ hasText: sub });
  await expect(fila).toBeVisible();
  expect(escrituras).toHaveLength(1);

  // c31: la fila abre la hoja «Subcategoría»; sin cambios no se envía; renombrar → c34
  await fila.click();
  await expect(
    hoja(page).getByRole("heading", { name: "Subcategoría", exact: true }),
  ).toBeVisible();
  await expect(hoja(page).getByLabel("Nombre")).toHaveValue(sub);
  await hoja(page).getByRole("button", { name: "Guardar" }).click();
  await expect(hoja(page).getByText("No hay cambios para guardar.")).toBeVisible();
  expect(escrituras).toHaveLength(1);
  const nueva = nombre("Renombrada");
  await hoja(page).getByLabel("Nombre").fill(nueva);
  await hoja(page).getByRole("button", { name: "Guardar" }).click();
  await expect(hoja(page)).toHaveCount(0);
  await expect(page.getByTestId("fila-subcategoria").filter({ hasText: nueva })).toBeVisible();
  await expect(page.getByTestId("fila-subcategoria").filter({ hasText: sub })).toHaveCount(0);

  // c32: la fila de la categoría en P5 la muestra
  await page.getByRole("link", { name: "Todas las categorías" }).click();
  await expect(
    page.getByTestId("fila-categoria").filter({ hasText: c.name }).getByTestId("categoria-subs"),
  ).toHaveText(nueva);

  // c31: archivar desde la hoja, sin diálogo; queda plegada bajo «Archivadas (1)» con «Desarchivar»
  await page.getByTestId("fila-categoria").filter({ hasText: c.name }).click();
  await page.getByTestId("fila-subcategoria").filter({ hasText: nueva }).click();
  await hoja(page).getByRole("button", { name: "Archivar", exact: true }).click();
  await expect(hoja(page)).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByTestId("fila-subcategoria")).toHaveCount(0);
  const h3 = page.getByRole("heading", { level: 3, name: "Archivadas (1)" });
  await expect(h3).toBeVisible();
  await h3.getByRole("button").click();
  const archivada = page.getByTestId("fila-subcategoria-archivada").filter({ hasText: nueva });
  await expect(archivada).toBeVisible();
  await archivada.getByRole("button", { name: "Desarchivar" }).click();
  await expect(page.getByTestId("fila-subcategoria").filter({ hasText: nueva })).toBeVisible();
  await contexto.close();
});

test("33 · name_taken en subcategoría: sin archivedId el texto del c33; con archivedId «Desarchivar «X»» (E-40) y vuelve activa", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { contexto, page, c } = await conCategoria(browser);
  const viva = nombre("Viva");
  await subcategoriaPorApi(page, COMUN.spaceId, c.id, viva);
  const vieja = nombre("Vieja");
  const archivada = await subcategoriaPorApi(page, COMUN.spaceId, c.id, vieja);
  await archivarSubcategoriaPorApi(page, COMUN.spaceId, archivada);
  await abrirDetalle(page, c);
  await page.getByRole("button", { name: "+ Subcategoría" }).click();
  await hoja(page).getByLabel("Nombre").fill(viva);
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  await expect(hoja(page).getByRole("alert")).toHaveText(
    "Ya existe una subcategoría con ese nombre.",
  );
  await hoja(page).getByLabel("Nombre").fill(vieja);
  await hoja(page).getByRole("button", { name: "Crear" }).click();
  await expect(hoja(page).getByText(`Ya existe «${vieja}», archivada.`)).toBeVisible();
  await hoja(page)
    .getByRole("button", { name: `Desarchivar «${vieja}»` })
    .click();
  await expect(hoja(page)).toHaveCount(0);
  await expect(page.getByTestId("fila-subcategoria").filter({ hasText: vieja })).toBeVisible();
  const lista = await categoriasPorApi(page, COMUN.spaceId);
  const subs = lista.find((x) => x.id === c.id)?.subcategories ?? [];
  expect(subs.filter((s) => s.name === vieja)).toHaveLength(1);
  expect(subs.find((s) => s.name === vieja)?.archived).toBe(false);
  await contexto.close();
});

test("34 (R) · version_conflict al renombrar una subcategoría → recarga y el texto del c22", async ({
  browser,
}) => {
  const { contexto, page, c } = await conCategoria(browser);
  const sub = await subcategoriaPorApi(page, COMUN.spaceId, c.id, nombre("Sub"));
  const s = await simular(page, COMUN.spaceId, (e) =>
    esEditarSub(e) ? problema(409, "version_conflict") : undefined,
  );
  await abrirDetalle(page, c);
  const lecturas = s.estado.lecturas;
  await page.getByTestId("fila-subcategoria").filter({ hasText: sub.name }).click();
  await hoja(page).getByLabel("Nombre").fill(nombre("Otro"));
  await hoja(page).getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("alert").filter({ hasText: TEXTO_CAMBIO_AJENO })).toBeVisible();
  await expect.poll(() => s.estado.lecturas).toBeGreaterThan(lecturas);
  expect(s.escrituras).toHaveLength(1);
  await contexto.close();
});

test("36 (R) · E-39 confirmado sin respuesta: la hoja se cierra y la página dice la duda", async ({
  browser,
}) => {
  const { contexto, page, c } = await conCategoria(browser);
  const sub = await subcategoriaPorApi(page, COMUN.spaceId, c.id, nombre("Sub"));
  await simular(page, COMUN.spaceId, (e) => (esArchivarSub(e) ? SIN_RESPUESTA : undefined));
  await abrirDetalle(page, c);
  await page.getByTestId("fila-subcategoria").filter({ hasText: sub.name }).click();
  await archivarSubcategoriaPorApi(page, COMUN.spaceId, sub); // sí se guardó, pero la respuesta no llega
  await hoja(page).getByRole("button", { name: "Archivar", exact: true }).click();
  await expect(hoja(page)).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: TEXTO_DUDOSO })).toBeVisible();
  await expect(page).toHaveURL(`${BASE}${detalle(c.id)}`);
  await contexto.close();
});

test("34 (R) · tras version_conflict la hoja toma el nombre nuevo: «Guardar» no pisa el cambio ajeno", async ({
  browser,
}) => {
  const { contexto, page, c } = await conCategoria(browser);
  const sub = await subcategoriaPorApi(page, COMUN.spaceId, c.id, nombre("Sub"));
  await abrirDetalle(page, c);
  await page.getByTestId("fila-subcategoria").filter({ hasText: sub.name }).click();
  const ajeno = nombre("Ajeno");
  const r = await page.request.patch(`/api/v1/spaces/${COMUN.spaceId}/subcategories/${sub.id}`, {
    headers: { Origin: BASE },
    data: { name: ajeno, version: sub.version },
  });
  expect(r.status()).toBe(200);
  await hoja(page).getByLabel("Nombre").fill(nombre("Mío"));
  await hoja(page).getByRole("button", { name: "Guardar" }).click();
  await expect(hoja(page).getByRole("alert").filter({ hasText: TEXTO_CAMBIO_AJENO })).toBeVisible();
  await expect(hoja(page).getByLabel("Nombre")).toHaveValue(ajeno);
  await contexto.close();
});

test("35 (R) · resource_archived en E-37, E-38, E-39 o E-40 → la hoja se cierra, se recarga E-32 y la página pasa a solo lectura", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const variantes = ["E-37", "E-38", "E-39", "E-40"] as const;
  for (const v of variantes) {
    const { contexto, page, c } = await conCategoria(browser);
    const viva = await subcategoriaPorApi(page, COMUN.spaceId, c.id, nombre("Viva"));
    const guardada = await subcategoriaPorApi(page, COMUN.spaceId, c.id, nombre("Guardada"));
    await archivarSubcategoriaPorApi(page, COMUN.spaceId, guardada);
    const conflicto = problema(409, "resource_archived");
    const s = await simular(page, COMUN.spaceId, (e) => {
      if (v === "E-37" && esCrearSub(e)) return conflicto;
      if (v === "E-38" && esEditarSub(e)) return conflicto;
      if (v === "E-39" && esArchivarSub(e)) return conflicto;
      if (v === "E-40" && esDesarchivarSub(e)) return conflicto;
      return undefined;
    });
    await abrirDetalle(page, c);
    await archivarCategoriaPorApi(page, COMUN.spaceId, c); // se archivó en otro lado
    const lecturas = s.estado.lecturas;
    if (v === "E-37") {
      await page.getByRole("button", { name: "+ Subcategoría" }).click();
      await hoja(page).getByLabel("Nombre").fill(nombre("Nueva"));
      await hoja(page).getByRole("button", { name: "Crear" }).click();
    } else if (v === "E-38") {
      await page.getByTestId("fila-subcategoria").filter({ hasText: viva.name }).click();
      await hoja(page).getByLabel("Nombre").fill(nombre("Cambio"));
      await hoja(page).getByRole("button", { name: "Guardar" }).click();
    } else if (v === "E-39") {
      await page.getByTestId("fila-subcategoria").filter({ hasText: viva.name }).click();
      await hoja(page).getByRole("button", { name: "Archivar", exact: true }).click();
    } else {
      await page
        .getByRole("heading", { level: 3, name: "Archivadas (1)" })
        .getByRole("button")
        .click();
      await page
        .getByTestId("fila-subcategoria-archivada")
        .getByRole("button", { name: "Desarchivar" })
        .click();
    }
    await expect(page.getByText("Archivada", { exact: true }), v).toBeVisible();
    await expect(hoja(page), v).toHaveCount(0);
    await expect(page.getByRole("button", { name: "+ Subcategoría" }), v).toHaveCount(0);
    await expect.poll(() => s.estado.lecturas, v).toBeGreaterThan(lecturas);
    expect(s.escrituras, v).toHaveLength(1);
    await contexto.close();
  }
});

test("36 (R) · sin respuesta en E-37 → no se reenvía y «No sabemos si se creó…»; en E-38, E-39 o E-40 → recarga y el texto dudoso", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  for (const v of ["E-37", "E-38", "E-39", "E-40"] as const) {
    const { contexto, page, c } = await conCategoria(browser);
    const viva = await subcategoriaPorApi(page, COMUN.spaceId, c.id, nombre("Viva"));
    const guardada = await subcategoriaPorApi(page, COMUN.spaceId, c.id, nombre("Guardada"));
    await archivarSubcategoriaPorApi(page, COMUN.spaceId, guardada);
    const s = await simular(page, COMUN.spaceId, (e) => {
      if (v === "E-37" && esCrearSub(e)) return SIN_RESPUESTA;
      if (v === "E-38" && esEditarSub(e)) return SIN_RESPUESTA;
      if (v === "E-39" && esArchivarSub(e)) return SIN_RESPUESTA;
      if (v === "E-40" && esDesarchivarSub(e)) return SIN_RESPUESTA;
      return undefined;
    });
    await abrirDetalle(page, c);
    const lecturas = s.estado.lecturas;
    if (v === "E-37") {
      await page.getByRole("button", { name: "+ Subcategoría" }).click();
      await hoja(page).getByLabel("Nombre").fill(nombre("Nueva"));
      await hoja(page).getByRole("button", { name: "Crear" }).click();
      await expect(hoja(page).getByText(TEXTO_NO_SE_CREO), v).toBeVisible();
    } else {
      if (v === "E-38") {
        await page.getByTestId("fila-subcategoria").filter({ hasText: viva.name }).click();
        await hoja(page).getByLabel("Nombre").fill(nombre("Cambio"));
        await hoja(page).getByRole("button", { name: "Guardar" }).click();
      } else if (v === "E-39") {
        await page.getByTestId("fila-subcategoria").filter({ hasText: viva.name }).click();
        await hoja(page).getByRole("button", { name: "Archivar", exact: true }).click();
      } else {
        await page
          .getByRole("heading", { level: 3, name: "Archivadas (1)" })
          .getByRole("button")
          .click();
        await page
          .getByTestId("fila-subcategoria-archivada")
          .getByRole("button", { name: "Desarchivar" })
          .click();
      }
      await expect(page.getByText(TEXTO_DUDOSO).first(), v).toBeVisible();
    }
    await expect.poll(() => s.estado.lecturas, v).toBeGreaterThan(lecturas);
    expect(s.escrituras, `${v}: sin reenvío`).toHaveLength(1);
    await contexto.close();
  }
});

// ───────── 6 · encabezados ─────────
test("39 · encabezados del detalle: nombre h1; «Subcategorías» y «Archivadas (N)» h3", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page, c } = await conCategoria(browser);
  const sub = await subcategoriaPorApi(page, COMUN.spaceId, c.id, nombre("Sub"));
  await archivarSubcategoriaPorApi(page, COMUN.spaceId, sub);
  await abrirDetalle(page, c);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.name);
  await expect(
    page.getByRole("heading", { level: 3, name: "Subcategorías", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 3, name: "Archivadas (1)", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("main").getByRole("heading", { level: 2 }).first()).toBeVisible();
  await contexto.close();
});
