/**
 * E2E · Registrar movimientos (F6-03a; casos 1 a 7, 12 a 14, 16 a 19, 21, 23 a 26, 28 a 32, 35, 37 a 41, 43 a 50 y 54).
 *
 * Contra la app y el Supabase LOCAL con Mailpit, con personas propias. Espacios, cuentas, categorías y movimientos previos
 * se arman por la API, nunca por SQL. También los casos 7 a 13 y 49 de F6-03b. Las (R) simulan solo la respuesta que hace falta con `page.route`.
 * El pool `dueno` NO se cierra aquí. Sin `describe.serial` ni pausas fijas. Ninguna prueba supone que ayer es del mismo mes.
 */
import { expect, test, type Browser, type Page, type Route } from "@playwright/test";
import { abrir, BASE, reiniciarContadorIp } from "./_ayudantes";
import {
  archivarPorApi,
  categoriaPorApi,
  conSesion,
  cuentaPorApi,
  entrarPorPantalla,
  hoyBogota,
  movimientoPorApi,
  perfilId,
  persona,
  personaConEspacio,
  quitarPersonas,
  saldoPorApi,
  subcategoriaPorApi,
  sumarColaborador,
  type CategoriaApi,
  type CuentaApi,
  type Persona,
  type SubcategoriaApi,
} from "./_personas";

// ───────── Mundo compartido: Ana (dueña) y Leo (colaborador) ─────────
type Mundo = {
  ana: Persona;
  leo: Persona;
  spaceId: string;
  anaId: string;
  leoId: string;
  nequiAna: CuentaApi;
  nequiLeo: CuentaApi;
  banco: CuentaApi;
  mercado: CategoriaApi;
  aseo: SubcategoriaApi;
};
let mundo: Mundo | undefined;
const M = (): Mundo => {
  if (!mundo) throw new Error("falta el mundo");
  return mundo;
};
const VIEJA = { openedOn: "2020-01-01" };
const ESCRITORIO = { width: 1280, height: 800 };
const FORM = "/movimiento/nuevo";

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const a = await personaConEspacio(browser, "mov-ana", "Ana");
  const leo = await persona(browser, "mov-leo", "Leo");
  const l = await sumarColaborador(browser, a.page, a.spaceId, leo);
  const leoId = await perfilId(l.page);
  leo.estado = await l.contexto.storageState();
  await l.contexto.close();
  const cuenta = (name: string, dueno: string) =>
    cuentaPorApi(a.page, a.spaceId, dueno, { name, openingBalance: "1000000.00", ...VIEJA });
  const mercado = await categoriaPorApi(a.page, a.spaceId, "Mercado", "needs");
  await categoriaPorApi(a.page, a.spaceId, "Salidas", "wants");
  mundo = {
    ana: a.persona,
    leo,
    spaceId: a.spaceId,
    anaId: a.profileId,
    leoId,
    nequiAna: await cuenta("Nequi", a.profileId),
    nequiLeo: await cuenta("Nequi", leoId),
    banco: await cuenta("Bancolombia", leoId),
    mercado,
    aseo: await subcategoriaPorApi(a.page, a.spaceId, mercado.id, "Aseo"),
  };
  await a.contexto.close();
});
test.beforeEach(async () => {
  await reiniciarContadorIp();
});
test.afterAll(async () => {
  await quitarPersonas();
});

// ───────── Ayudantes ─────────
const plano = (t: string | null) => (t ?? "").replaceAll("\u00a0", " ");
/** Un texto de pantalla: el espacio de los montos es duro. */
const conMonto = (t: string) =>
  new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "\\s"));
const fechaCorta = (iso: string) => iso.split("-").reverse().join("/");
const ayerBogota = () =>
  new Date(Date.parse(`${hoyBogota()}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

const principal = (page: Page) => page.getByRole("main");
const guardar = (page: Page) => page.getByRole("button", { name: "Guardar", exact: true });
const cuentaDe = (page: Page, nombre: RegExp, grupo = "Cuenta") =>
  page.getByRole("group", { name: grupo, exact: true }).getByRole("radio", { name: nombre });
const foco = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return a instanceof HTMLInputElement
      ? (a.labels?.[0]?.textContent ?? a.name)
      : (a?.tagName ?? "");
  });
const NEQUI_ANA = /Nequi.*Ana/;
const NEQUI_LEO = /Nequi.*Leo/;
const BANCO = /Bancolombia.*Leo/;

async function elegirCategoria(page: Page, nombre: string) {
  await page.getByRole("button", { name: "Buscar o ver todas" }).click();
  // En la lista y no en los recientes: el mismo nombre puede estar en los dos sitios.
  await page
    .getByTestId("grupo-categorias")
    .getByRole("button", { name: nombre, exact: true })
    .click();
}
/** Todo un gasto de $ 23.500 en Mercado con Nequi (Ana), hoy. El monto va al final: queda con el foco. */
async function llenarGasto(page: Page, monto = "23.500") {
  await elegirCategoria(page, "Mercado");
  await cuentaDe(page, NEQUI_ANA).check();
  await page.getByLabel("Monto").fill(monto);
}
const como = (
  browser: Browser,
  quien: "ana" | "leo" = "ana",
  tamano?: { width: number; height: number },
) => conSesion(browser, M()[quien], tamano);

type Envio = { clave: string | undefined; cuerpo: Record<string, unknown>; crudo: string };
type Respuesta = Falsa | "pasar" | "perder" | "abortar";
type Falsa = { status: number; cuerpo?: unknown; cabeceras?: Record<string, string> };
/**
 * Responde a E-29 con lo que diga `responder` (el número de envío empieza en 1). «pasar»: va al servidor.
 * «perder»: el servidor la recibe y la respuesta se corta. «abortar»: no sale.
 */
async function simularE29(
  page: Page,
  responder: (n: number, e: Envio) => Respuesta | Promise<Respuesta>,
): Promise<Envio[]> {
  const envios: Envio[] = [];
  await page.route("**/api/v1/spaces/*/movements", async (route: Route) => {
    const r = route.request();
    if (r.method() !== "POST") return route.continue();
    const crudo = r.postData() ?? "";
    const e: Envio = {
      clave: r.headers()["idempotency-key"],
      cuerpo: JSON.parse(crudo) as Record<string, unknown>,
      crudo,
    };
    envios.push(e);
    const f = await responder(envios.length, e);
    if (f === "pasar") return route.continue();
    if (f === "abortar") return route.abort();
    if (f === "perder") {
      const real = await route.fetch();
      expect(real.status()).toBe(201);
      return route.abort();
    }
    return route.fulfill({
      status: f.status,
      contentType: f.status < 400 ? "application/json" : "application/problem+json",
      headers: f.cabeceras,
      body: JSON.stringify(f.cuerpo ?? {}),
    });
  });
  return envios;
}
const problema = (status: number, code: string, extra: Record<string, unknown> = {}): Falsa => ({
  status,
  cuerpo: { code, status, requestId: "r-1", ...extra },
});
/** Una respuesta que cumple el contrato `MovimientoCreado`. */
function creado(
  e: Envio,
  { status = 201, voided = false, estado = "normal", available = "86500.00" } = {},
): Falsa {
  const kind = e.cuerpo.kind as string;
  const conCategoria = kind === "expense" || kind === "refund";
  const m = M();
  return {
    status,
    cuerpo: {
      movement: {
        id: m.spaceId,
        kind,
        amount: e.cuerpo.amount,
        account: { id: m.nequiAna.id, name: "Nequi" },
        ...(kind === "transfer"
          ? {
              toAccount: { id: m.banco.id, name: "Bancolombia" },
              toHolder: { kind: "member", profileId: m.leoId, displayName: "Leo" },
            }
          : {}),
        ...(conCategoria
          ? { category: { id: m.mercado.id, name: "Mercado", group: "needs" } }
          : {}),
        occurredOn: e.cuerpo.occurredOn,
        note: null,
        holder: { kind: "member", profileId: m.anaId, displayName: "Ana" },
        createdBy: { profileId: m.anaId, displayName: "Ana" },
        voided,
        editable: !voided,
        ...(voided ? { readOnlyReason: "voided" } : {}),
        version: 1,
      },
      ...(conCategoria
        ? {
            categoryAfter: {
              categoryId: m.mercado.id,
              period: hoyBogota().slice(0, 7),
              available,
              status: estado,
            },
          }
        : {}),
    },
  };
}
const DUDA = "No sabemos si se guardó. Reintentar es seguro: no lo registra dos veces.";
const AVISO_DUDA =
  "No sabemos si se guardó el movimiento de $ 23.500. Búscalo en Movimientos antes de repetirlo.";
const aviso = (page: Page, texto: string) =>
  page.getByRole("status").filter({ hasText: conMonto(texto) });
const recargarAlEnfocar = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));

// ───────── 0. Accesos ─────────
test("1 · en móvil, el botón redondo «Nuevo movimiento» sale en /plan, /cuentas y /estadisticas, y solo ahí", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const mas = page.getByRole("link", { name: "Nuevo movimiento" });
  for (const ruta of ["/plan", "/cuentas", "/estadisticas"]) {
    await abrir(page, ruta);
    await expect(mas.filter({ visible: true }), ruta).toHaveCount(1);
    const caja = await mas.filter({ visible: true }).boundingBox();
    const pildora = await page.locator('nav[aria-label="Principal"]:visible').boundingBox();
    if (!caja || !pildora) throw new Error("sin cajas");
    expect(caja.width).toBeCloseTo(caja.height, 0);
    expect(caja.width).toBeGreaterThanOrEqual(44);
    expect(caja.y + caja.height, "encima de la píldora").toBeLessThanOrEqual(pildora.y);
    // Al final de la página, no tapa el contenido.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const fin = await principal(page).boundingBox();
    if (!fin) throw new Error("sin main");
    expect(fin.y + fin.height, `${ruta}: el + no tapa el final`).toBeLessThanOrEqual(caja.y);
    await mas.filter({ visible: true }).click();
    await expect(page).toHaveURL(`${BASE}${FORM}`);
  }
  for (const ruta of [
    "/cuentas/nueva",
    `/cuentas/${M().nequiAna.id}`,
    "/ajustes",
    "/plan/categorias",
  ]) {
    await abrir(page, ruta);
    await expect(principal(page).getByRole("heading", { level: 1 })).toBeVisible();
    await expect(mas.filter({ visible: true }), ruta).toHaveCount(0);
  }
  await contexto.close();
});

test("2 · en escritorio, la barra lateral trae «Nuevo movimiento» en todas las vistas y no hay botón redondo", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser, "ana", ESCRITORIO);
  const nav = page.locator('nav[aria-label="Principal"]:visible');
  for (const ruta of ["/plan", "/cuentas", "/estadisticas", "/ajustes", "/cuentas/nueva", FORM]) {
    await abrir(page, ruta);
    await expect(nav.getByRole("link", { name: "Nuevo movimiento" }), ruta).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Nuevo movimiento" }).filter({ visible: true }),
      ruta,
    ).toHaveCount(1);
  }
  await abrir(page, "/cuentas");
  await nav.getByRole("link", { name: "Nuevo movimiento" }).click();
  await expect(page).toHaveURL(`${BASE}${FORM}`);
  await contexto.close();
});

test("3 y 6 · la pantalla en móvil: sin píldora, «+» ni cabecera; abre en Gasto, con el foco en Monto y nada elegido", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  await abrir(page, FORM);
  await expect(page.getByRole("heading", { level: 1, name: "Nuevo movimiento" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cerrar", exact: true })).toBeVisible();
  await expect(page.locator('nav[aria-label="Principal"]:visible')).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Nuevo movimiento" }).filter({ visible: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Ajustes" }).filter({ visible: true })).toHaveCount(
    0,
  );
  await expect(page.locator("header:visible")).toHaveCount(0);

  await expect(page.getByRole("radio", { name: "Gasto", exact: true })).toBeChecked();
  await expect(page.getByLabel("Monto")).toBeFocused();
  const cuentas = page.getByRole("group", { name: "Cuenta", exact: true }).getByRole("radio");
  await expect(cuentas.first()).toBeVisible();
  expect(await cuentas.count()).toBeGreaterThanOrEqual(3);
  for (const c of await cuentas.all()) await expect(c).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Quitar" })).toHaveCount(0);
  await expect(principal(page).getByText("Falta: monto, categoría, cuenta")).toBeVisible();
  await expect(guardar(page)).toBeDisabled();
  // El orden: tipo, monto, categoría, cuenta, fecha, nota, resumen y «Guardar».
  const alturas: number[] = [];
  for (const l of [
    page.getByRole("radio", { name: "Gasto", exact: true }),
    page.getByLabel("Monto"),
    page.getByRole("button", { name: "Buscar o ver todas" }),
    cuentas.first(),
    page.getByRole("radio", { name: "Hoy", exact: true }),
    page.getByLabel("Nota"),
    page.getByTestId("resumen"),
    guardar(page),
  ]) {
    const caja = await l.boundingBox();
    if (!caja) throw new Error("sin caja");
    alturas.push(caja.y);
  }
  expect(alturas).toEqual([...alturas].sort((a, b) => a - b));
  await contexto.close();
});

test("4 · desde una cuenta activa: «+ Gasto con esta cuenta» y «Transferir» la dejan elegida; una archivada no los tiene", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  await abrir(page, `/cuentas/${m.nequiAna.id}`);
  const menta = (nombre: string, rol: "link" | "button") =>
    page.getByRole(rol, { name: nombre }).evaluate((e) => e.classList.contains("bg-highlight"));
  expect(await menta("Ajustar al banco", "button")).toBe(true);
  expect(await menta("+ Gasto con esta cuenta", "link")).toBe(false);
  expect(await menta("Transferir", "link")).toBe(false);
  await page.getByRole("link", { name: "+ Gasto con esta cuenta" }).click();
  await expect(page.getByRole("radio", { name: "Gasto", exact: true })).toBeChecked();
  await expect(cuentaDe(page, NEQUI_ANA)).toBeChecked();
  await expect(cuentaDe(page, NEQUI_LEO)).not.toBeChecked();

  await page.goBack();
  await page.getByRole("link", { name: "Transferir" }).click();
  await expect(page.getByRole("radio", { name: "Transferir" })).toBeChecked();
  await expect(cuentaDe(page, NEQUI_ANA, "Desde")).toBeChecked();

  // Un valor desconocido se ignora y una cuenta que no está en E-28 no se elige.
  await abrir(page, `${FORM}?tipo=otro&cuenta=${m.spaceId}`);
  await expect(page.getByRole("radio", { name: "Gasto", exact: true })).toBeChecked();
  await expect(principal(page).getByText("Falta: monto, categoría, cuenta")).toBeVisible();

  const vieja = await cuentaPorApi(page, m.spaceId, m.anaId, { name: "Para archivar" });
  await archivarPorApi(page, m.spaceId, vieja);
  await abrir(page, `/cuentas/${vieja.id}`);
  await expect(page.getByRole("button", { name: "Desarchivar" })).toBeVisible();
  await expect(page.getByRole("link", { name: "+ Gasto con esta cuenta" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Transferir" })).toHaveCount(0);
  await contexto.close();
});

test("5 · sin sesión va a /entrar y sin espacio a /empezar", async ({ page, browser }) => {
  await page.goto(FORM);
  await expect(page).toHaveURL(`${BASE}/entrar`);
  const suelta = await persona(browser, "mov-suelta", "Suelta");
  const s = await conSesion(browser, suelta);
  await s.page.goto(FORM);
  await expect(s.page).toHaveURL(`${BASE}/empezar`);
  await s.contexto.close();
});

// ───────── 1. Formulario ─────────
test("7 (R) · el monto se escribe mientras E-28 no responde y se conserva cuando llega o falla", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  let soltar = () => {};
  const espera = new Promise<void>((r) => (soltar = r));
  let falla = true;
  await page.route("**/movement-entry-context", async (route) => {
    await espera;
    if (!falla) return route.continue();
    const f = problema(500, "internal");
    return route.fulfill({
      status: f.status,
      contentType: "application/problem+json",
      body: JSON.stringify(f.cuerpo),
    });
  });
  await page.goto(FORM);
  await page.getByLabel("Monto").fill("23.500");
  await expect(page.getByRole("group", { name: "Cuenta", exact: true })).toHaveCount(0);
  soltar();
  await expect(principal(page).getByRole("alert")).toContainText("Ocurrió un error inesperado.");
  await expect(page.getByLabel("Monto")).toHaveValue("23.500");
  await expect(guardar(page)).toBeDisabled();
  falla = false;
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(cuentaDe(page, NEQUI_ANA)).toBeVisible();
  await expect(page.getByLabel("Monto")).toHaveValue("23.500");
  await expect(principal(page).getByRole("alert")).toHaveCount(0);
  await contexto.close();
});

// ───────── 2. Categoría ─────────
test("12, 13 y 14 · recientes en su orden, elegir y quitar, subcategorías sin elegir y la lista por grupos", async ({
  browser,
}) => {
  const r = await personaConEspacio(browser, "mov-rita", "Rita");
  const { page, spaceId } = r;
  const nu = await cuentaPorApi(page, spaceId, r.profileId, { name: "Nu" });
  const salidas = await categoriaPorApi(page, spaceId, "Salidas", "wants");
  const mercado = await categoriaPorApi(page, spaceId, "Mercado", "needs");
  await categoriaPorApi(page, spaceId, "Arriendo", "needs");
  const aseo = await subcategoriaPorApi(page, spaceId, mercado.id, "Aseo");
  await subcategoriaPorApi(page, spaceId, mercado.id, "Verduras");
  const gasto = { kind: "expense", amount: "10.00", accountId: nu.id };
  await movimientoPorApi(page, spaceId, { ...gasto, categoryId: salidas.id });
  await movimientoPorApi(page, spaceId, {
    ...gasto,
    categoryId: mercado.id,
    subcategoryId: aseo.id,
  });
  await abrir(page, FORM);
  const recientes = page.getByRole("group", { name: "Recientes" }).getByRole("button");
  await expect(recientes).toHaveText(["Mercado › Aseo", "Salidas"]);

  // 14: la lista por grupos, sin los vacíos, en el orden de E-28.
  await page.getByRole("button", { name: "Buscar o ver todas" }).click();
  await expect(page.getByTestId("grupo-categorias").getByRole("heading")).toHaveText([
    "Necesidades",
    "Deseos",
  ]);
  await expect(page.getByTestId("grupo-categorias").getByRole("button")).toHaveText([
    "Arriendo",
    "Mercado",
    "Salidas",
  ]);
  await page.getByLabel("Buscar categoría").fill("verdu");
  await page.getByLabel("Buscar categoría").press("Enter"); // no envía nada ni cierra la lista
  await expect(page.getByRole("button", { name: "Mercado › Verduras" })).toBeVisible();
  await page.getByLabel("Buscar categoría").fill("zzz");
  await expect(principal(page).getByText("Ninguna categoría se llama así.")).toBeVisible();
  await page.getByLabel("Buscar categoría").fill("");

  // 13: elegir «Mercado» quita recientes y búsqueda; ninguna subcategoría viene elegida.
  await page.getByTestId("grupo-categorias").getByRole("button", { name: "Mercado" }).click();
  await expect(page.getByRole("group", { name: "Recientes" })).toHaveCount(0);
  await expect(page.getByLabel("Buscar categoría")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Buscar o ver todas" })).toHaveCount(0);
  const subs = page.getByRole("group", { name: "Subcategoría" }).getByRole("button");
  await expect(subs).toHaveText(["Aseo", "Verduras"]);
  for (const s of await subs.all()) await expect(s).toHaveAttribute("aria-pressed", "false");
  await subs.first().click();
  await expect(subs.first()).toHaveAttribute("aria-pressed", "true");
  await subs.first().click();
  await expect(subs.first()).toHaveAttribute("aria-pressed", "false");

  // 12: un toque en un reciente fija categoría y subcategoría.
  await page.getByRole("button", { name: "Quitar" }).click();
  await recientes.first().click();
  await expect(principal(page).getByText("Mercado", { exact: true })).toBeVisible();
  await expect(subs.first()).toHaveAttribute("aria-pressed", "true");
  await r.contexto.close();
});

test("16 y 19 · sin cuentas, con una sola y sin categorías", async ({ browser }) => {
  const v = await personaConEspacio(browser, "mov-vacia", "Vera");
  const { page, spaceId } = v;
  await abrir(page, FORM);
  await expect(principal(page).getByText("Primero crea una cuenta.")).toBeVisible();
  await expect(principal(page).locator('a[href="/cuentas/nueva"]')).toBeVisible();
  await expect(page.getByLabel("Monto")).toHaveCount(0);
  await expect(guardar(page)).toHaveCount(0);

  const una = await cuentaPorApi(page, spaceId, v.profileId, { name: "Única" });
  await abrir(page, FORM);
  for (const tipo of ["Gasto", "Reembolso"]) {
    await page.getByRole("radio", { name: tipo, exact: true }).check();
    await expect(principal(page).getByText("Aún no hay categorías.")).toBeVisible();
    await expect(principal(page).locator('a[href="/plan/categorias"]')).toBeVisible();
  }
  await page.getByRole("radio", { name: "Transferir" }).check();
  await expect(principal(page).getByText("Aún no hay categorías.")).toHaveCount(0);
  await expect(principal(page).getByText("Para transferir necesitas dos cuentas.")).toBeVisible();
  await expect(guardar(page)).toBeDisabled();

  // Ingreso y Transferir funcionan sin categorías.
  await page.getByRole("radio", { name: "Ingreso" }).check();
  await cuentaDe(page, /Única/).check();
  await page.getByLabel("Monto").fill("300.000");
  await guardar(page).click();
  await expect(aviso(page, "Guardado · Ingreso de $ 300.000")).toBeVisible();
  const dos = await cuentaPorApi(page, spaceId, v.profileId, { name: "Otra" });
  await abrir(page, `${FORM}?tipo=transferir&cuenta=${una.id}`);
  await cuentaDe(page, /Otra/, "Hacia").check();
  await page.getByLabel("Monto").fill("100.000");
  await guardar(page).click();
  await expect(aviso(page, "Guardado · Transferencia de $ 100.000")).toBeVisible();
  expect(await saldoPorApi(page, spaceId, una.id)).toBe("200000.00");
  expect(await saldoPorApi(page, spaceId, dos.id)).toBe("100000.00");
  await v.contexto.close();
});

// ───────── 3. Cuenta ─────────
test("17 y 18 · cada cuenta dice su titular; «Hacia» no ofrece la de «Desde» y se vacía si coincide", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  await cuentaPorApi(page, M().spaceId, M().anaId, {
    name: "Mercado común",
    holder: { kind: "shared" },
  });
  await abrir(page, FORM);
  // Se lee el texto a la vista, no el nombre accesible. El orden es el de E-28.
  const e28 = await page.request.get(`/api/v1/spaces/${M().spaceId}/movement-entry-context`);
  const { accounts } = (await e28.json()) as {
    accounts: { name: string; holder: { displayName?: string } }[];
  };
  const chips = page.getByRole("group", { name: "Cuenta", exact: true }).getByTestId("cuenta");
  await expect(chips).toHaveCount(accounts.length);
  for (const [i, a] of accounts.entries()) {
    await expect(chips.nth(i)).toContainText(a.name);
    await expect(chips.nth(i)).toContainText(a.holder.displayName ?? "Compartida");
    await expect(chips.nth(i).getByText(a.holder.displayName ?? "Compartida")).toBeVisible();
  }
  await expect(chips.filter({ hasText: "Mercado común" })).toContainText("Compartida");
  await expect(chips.filter({ hasText: "Nequi" }).filter({ hasText: "Ana" })).toHaveCount(1);
  await expect(chips.filter({ hasText: "Nequi" }).filter({ hasText: "Leo" })).toHaveCount(1);

  await page.getByRole("radio", { name: "Transferir" }).check();
  await expect(cuentaDe(page, BANCO, "Hacia")).toBeVisible();
  await cuentaDe(page, NEQUI_ANA, "Desde").check();
  await expect(cuentaDe(page, NEQUI_ANA, "Hacia")).toHaveCount(0);
  await cuentaDe(page, BANCO, "Hacia").check();
  await cuentaDe(page, NEQUI_LEO, "Desde").check();
  await expect(cuentaDe(page, BANCO, "Hacia")).toBeChecked();
  await cuentaDe(page, BANCO, "Desde").check();
  await expect(cuentaDe(page, BANCO, "Hacia")).toHaveCount(0);
  await expect(principal(page).getByText("Falta: monto, cuenta de destino")).toBeVisible();
  await contexto.close();
});

// ───────── 4. Fecha y 5. Resumen ─────────
test("21 y 23 · fecha nativa con sus límites, una futura no se envía, y el resumen", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const envios = await simularE29(page, (_, e) => creado(e));
  await abrir(page, FORM);
  await expect(page.getByRole("radio", { name: "Hoy", exact: true })).toBeChecked();
  await elegirCategoria(page, "Mercado");
  await page.getByRole("button", { name: "Aseo", exact: true }).click();
  await cuentaDe(page, NEQUI_ANA).check();
  await page.getByLabel("Monto").fill("23.500");
  await page.getByRole("radio", { name: "Ayer" }).check();
  await expect(page.getByTestId("resumen")).toHaveText(
    `Mercado › Aseo · Nequi (Ana) · Ayer, ${fechaCorta(ayerBogota())}`,
  );
  await page.getByRole("radio", { name: "Otra fecha" }).check();
  const campo = page.getByLabel("Fecha", { exact: true });
  await expect(campo).toHaveAttribute("type", "date");
  await expect(campo).toHaveAttribute("max", hoyBogota());
  await expect(campo).toHaveAttribute("min", "2000-01-01");
  await campo.fill("2199-01-01");
  await expect(principal(page).getByText("La fecha no puede ser después de hoy.")).toBeVisible();
  await expect(guardar(page)).toBeDisabled();
  await page.getByLabel("Monto").press("Enter"); // Enter tampoco envía
  expect(envios).toHaveLength(0);

  await page.getByRole("radio", { name: "Transferir" }).check();
  await cuentaDe(page, BANCO, "Hacia").check();
  await page.getByRole("radio", { name: "Hoy", exact: true }).check();
  await expect(page.getByTestId("resumen")).toHaveText(
    `Nequi (Ana) → Bancolombia (Leo) · Hoy, ${fechaCorta(hoyBogota())}`,
  );
  await contexto.close();
});

test("10, 11, 20 y 22 (R) · la pantalla usa el «today» de E-28, no el del teléfono, y muestra cada error junto a su campo", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  await page.route("**/movement-entry-context", async (route) => {
    const r = await route.fetch();
    await route.fulfill({
      response: r,
      json: { ...((await r.json()) as object), today: "2026-03-01" },
    });
  });
  await abrir(page, FORM);
  await llenarGasto(page);
  await expect(page.getByTestId("resumen")).toContainText("Hoy, 01/03/2026");
  await expect(principal(page).getByText(/Quedará en/)).toHaveCount(0);
  await page.getByRole("radio", { name: "Ayer" }).check();
  await expect(page.getByTestId("resumen")).toContainText("Ayer, 28/02/2026");
  await expect(principal(page).getByText("Quedará en febrero 2026.")).toBeVisible();
  await page.getByRole("radio", { name: "Otra fecha" }).check();
  await expect(page.getByLabel("Fecha", { exact: true })).toHaveAttribute("max", "2026-03-01");

  await page.getByLabel("Monto").fill("0");
  await expect(principal(page).getByText("Debe ser mayor que cero.")).toBeVisible();
  await expect(guardar(page)).toBeDisabled();
  await page.getByLabel("Monto").fill("23.500");
  await expect(principal(page).getByText("Debe ser mayor que cero.")).toHaveCount(0);
  await page.getByLabel("Nota").fill("n".repeat(141));
  await expect(principal(page).getByText("Usa 140 caracteres o menos.")).toBeVisible();
  await expect(guardar(page)).toBeDisabled();
  await contexto.close();
});

test("24 y 25 · tocar una opción quita el foco del texto al primer contacto y ese toque la elige; «Guardar» en el flujo o fijo", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  await abrir(page, FORM);
  await elegirCategoria(page, "Mercado");
  const posicion = () =>
    page.getByTestId("barra-guardar").evaluate((e) => getComputedStyle(e).position);
  const opciones = [
    page.getByRole("radio", { name: "Ayer" }),
    cuentaDe(page, NEQUI_ANA),
    page.getByRole("radio", { name: "Reembolso" }),
  ];
  for (const opcion of opciones) {
    await page.getByLabel("Monto").focus();
    expect(await posicion()).toBe("static");
    await opcion.scrollIntoViewIfNeeded();
    // Solo el primer contacto, sin el `mousedown` que por sí mismo mueve el foco.
    await opcion.dispatchEvent("pointerdown", { bubbles: true });
    await expect(page.getByLabel("Monto")).not.toBeFocused();
    // Con el dedo abajo la barra no se mueve; al levantarlo queda fija.
    expect(await posicion()).toBe("static");
    await opcion.dispatchEvent("pointerup", { bubbles: true });
    await expect.poll(posicion).toBe("sticky");
    // Un toque real: bajar y levantar en el mismo sitio elige la opción.
    await page.getByLabel("Monto").focus();
    await opcion.scrollIntoViewIfNeeded();
    const caja = await opcion.boundingBox();
    if (!caja) throw new Error("sin caja");
    await page.mouse.move(caja.x + caja.width / 2, caja.y + caja.height / 2);
    await page.mouse.down();
    expect(await foco(page)).not.toBe("Monto");
    await page.mouse.up();
    await expect(opcion).toBeChecked();
    expect(await posicion()).toBe("sticky");
  }
  // En una pantalla baja la opción queda justo donde aparece la barra fija: el toque tampoco se pierde.
  await page.setViewportSize({ width: 360, height: 480 });
  for (const opcion of [
    page.getByRole("radio", { name: "Hoy", exact: true }),
    cuentaDe(page, BANCO),
  ]) {
    await page.getByLabel("Monto").focus();
    await opcion.evaluate((e) => e.scrollIntoView({ block: "end" }));
    const caja = await opcion.boundingBox();
    if (!caja) throw new Error("sin caja");
    expect(caja.y, "abajo, donde irá la barra").toBeGreaterThan(400);
    await page.mouse.move(caja.x + caja.width / 2, caja.y + caja.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    await expect(opcion).toBeChecked();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  // También un botón (subcategoría) y un campo de texto distinto.
  await page.getByLabel("Nota").focus();
  expect(await posicion()).toBe("static");
  const aseo = page.getByRole("button", { name: "Aseo", exact: true });
  await aseo.dispatchEvent("pointerdown", { bubbles: true });
  await expect(page.getByLabel("Nota")).not.toBeFocused();
  await aseo.click();
  await expect(aseo).toHaveAttribute("aria-pressed", "true");
  // Fijo: pegado al borde de abajo, también con la página arriba del todo.
  expect(await posicion()).toBe("sticky");
  await page.evaluate(() => window.scrollTo(0, 0));
  const barra = await page.getByTestId("barra-guardar").boundingBox();
  expect(barra && Math.round(barra.y + barra.height)).toBe(844);
  await contexto.close();
});

test("26 · con el foco en el monto y todo listo, un solo toque en «Guardar» envía", async ({
  browser,
}) => {
  // Con ratón: el botón no se mueve entre bajar y levantar el dedo.
  const { contexto, page } = await como(browser);
  const envios = await simularE29(page, (_, e) => creado(e));
  await abrir(page, FORM);
  await llenarGasto(page);
  await expect(page.getByLabel("Monto")).toBeFocused();
  await guardar(page).scrollIntoViewIfNeeded();
  const antes = await guardar(page).boundingBox();
  if (!antes) throw new Error("sin caja");
  await page.mouse.move(antes.x + antes.width / 2, antes.y + antes.height / 2);
  await page.mouse.down();
  expect(await guardar(page).boundingBox()).toEqual(antes);
  await expect(page.getByLabel("Monto")).toBeFocused();
  await page.mouse.up();
  await expect(aviso(page, "Guardado · Mercado: quedan $ 86.500")).toBeVisible();
  expect(envios).toHaveLength(1);
  await contexto.close();

  // Con el dedo.
  const tactil = await browser.newContext({
    baseURL: BASE,
    storageState: M().ana.estado,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const p = await tactil.newPage();
  const otros = await simularE29(p, (_, e) => creado(e));
  await abrir(p, FORM);
  await llenarGasto(p);
  await expect(p.getByLabel("Monto")).toBeFocused();
  await guardar(p).tap();
  await expect(aviso(p, "Guardado · Mercado: quedan $ 86.500")).toBeVisible();
  expect(otros).toHaveLength(1);
  await tactil.close();
});

// ───────── 6. Guardar ─────────
test("28 · un gasto desde /cuentas vuelve a /cuentas con el aviso y el saldo ya bajó, sin recargar", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  const c = await cuentaPorApi(page, m.spaceId, m.anaId, {
    name: "Para el gasto",
    openingBalance: "100000.00",
  });
  await abrir(page, "/cuentas");
  await page.evaluate(() => ((window as unknown as { __marca: number }).__marca = 1));
  await page.getByRole("link", { name: "Nuevo movimiento" }).filter({ visible: true }).click();
  await elegirCategoria(page, "Mercado");
  await cuentaDe(page, /Para el gasto/).check();
  await page.getByLabel("Monto").fill("23.500");
  await guardar(page).click();
  await expect(page).toHaveURL(`${BASE}/cuentas`);
  await expect(aviso(page, "Guardado · Mercado")).toBeInViewport();
  await expect(
    page
      .getByTestId("fila-cuenta")
      .filter({ hasText: "Para el gasto" })
      .getByTestId("cuenta-monto"),
  ).toHaveText(conMonto("$ 76.500"));
  expect(await page.evaluate(() => (window as unknown as { __marca?: number }).__marca)).toBe(1);
  expect(await saldoPorApi(page, m.spaceId, c.id)).toBe("76500.00");
  await contexto.close();
});

test("29 y 30 · ingreso, reembolso y transferencia mueven los saldos; el colaborador gasta de una cuenta de la dueña", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser, "leo");
  const m = M();
  const nueva = (name: string, titular: string) =>
    cuentaPorApi(page, m.spaceId, titular, { name, openingBalance: "100000.00", ...VIEJA });
  const deAna = await nueva("Saldos A", m.anaId);
  const deLeo = await nueva("Saldos B", m.leoId);
  const saldos = async () => [
    await saldoPorApi(page, m.spaceId, deAna.id),
    await saldoPorApi(page, m.spaceId, deLeo.id),
  ];
  const guardarYVolver = async (monto: string, texto: string) => {
    await page.getByLabel("Monto").fill(monto);
    await guardar(page).click();
    await expect(page).toHaveURL(`${BASE}/plan`);
    await expect(aviso(page, texto)).toBeVisible();
  };
  // 30: gasto del colaborador en la cuenta de la dueña.
  await abrir(page, `${FORM}?cuenta=${deAna.id}`);
  await elegirCategoria(page, "Mercado");
  await guardarYVolver("10.000", "Guardado · Mercado");
  expect(await saldos()).toEqual(["90000.00", "100000.00"]);
  // 29
  await abrir(page, `${FORM}?tipo=ingreso&cuenta=${deAna.id}`);
  await guardarYVolver("5.000", "Guardado · Ingreso de $ 5.000");
  expect(await saldos()).toEqual(["95000.00", "100000.00"]);
  await abrir(page, `${FORM}?tipo=reembolso&cuenta=${deAna.id}`);
  await elegirCategoria(page, "Mercado");
  await guardarYVolver("1.000,50", "Guardado · Mercado");
  expect(await saldos()).toEqual(["96000.50", "100000.00"]);
  await abrir(page, `${FORM}?tipo=transferir&cuenta=${deAna.id}`);
  await cuentaDe(page, /Saldos B/, "Hacia").check();
  await guardarYVolver("6.000,50", "Guardado · Transferencia de $ 6.000,50");
  expect(await saldos()).toEqual(["90000.00", "106000.50"]);
  await contexto.close();
});

test("31 · dos toques seguidos: una petición; mientras guarda, todo bloqueado", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  let soltar = () => {};
  const espera = new Promise<void>((r) => (soltar = r));
  const envios = await simularE29(page, async (_, e) => {
    await espera;
    return creado(e);
  });
  await abrir(page, FORM);
  await llenarGasto(page);
  await guardar(page).dblclick();
  await expect(page.getByRole("button", { name: "Guardando…" })).toBeDisabled();
  await expect(page.getByLabel("Monto")).toBeDisabled();
  await expect(page.getByLabel("Nota")).toBeDisabled();
  await expect(cuentaDe(page, NEQUI_ANA)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Quitar" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Cerrar", exact: true })).toBeDisabled();
  soltar();
  await expect(page).toHaveURL(`${BASE}/plan`);
  expect(envios).toHaveLength(1);
  await contexto.close();
});

test("32 · vuelve a donde se abrió; directo o recargado, a /plan; nunca a un parámetro de la URL", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  await simularE29(page, (_, e) => creado(e));
  const cuenta = `/cuentas/${M().nequiAna.id}`;
  const terminar = async () => {
    await llenarGasto(page);
    await guardar(page).click();
  };
  await abrir(page, cuenta);
  await page.getByRole("link", { name: "+ Gasto con esta cuenta" }).click();
  await terminar();
  await expect(page).toHaveURL(`${BASE}${cuenta}`);
  // «Cerrar» también vuelve.
  await page.getByRole("link", { name: "+ Gasto con esta cuenta" }).click();
  await page.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(page).toHaveURL(`${BASE}${cuenta}`);
  // Dos toques seguidos son un solo atrás.
  await abrir(page, "/plan");
  await page
    .locator('nav[aria-label="Principal"]:visible')
    .getByRole("link", { name: "Cuentas" })
    .click();
  await expect(page).toHaveURL(`${BASE}/cuentas`);
  await page.getByRole("link", { name: "Nuevo movimiento" }).filter({ visible: true }).click();
  await page.evaluate(() => {
    const w = window as unknown as { __atras: number };
    w.__atras = 0;
    const atras = history.back.bind(history);
    history.back = () => {
      w.__atras++;
      atras();
    };
  });
  await page.getByRole("button", { name: "Cerrar", exact: true }).evaluate((b: HTMLElement) => {
    b.click();
    b.click();
  });
  await expect(page.getByRole("heading", { level: 1, name: "Cuentas" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __atras: number }).__atras)).toBe(1);
  await expect(page).toHaveURL(`${BASE}/cuentas`);
  await abrir(page, cuenta);
  // Recargado en el formulario.
  await page.getByRole("link", { name: "+ Gasto con esta cuenta" }).click();
  await expect(page).toHaveURL(/movimiento\/nuevo/);
  await page.reload();
  await terminar();
  await expect(page).toHaveURL(`${BASE}/plan`);
  // Directo, con un destino en la URL.
  await abrir(page, `${FORM}?volver=/ajustes&next=https://example.com`);
  await terminar();
  await expect(page).toHaveURL(`${BASE}/plan`);
  // Directo, otra vista y atrás: el atrás saldría de la app, así que va a /plan.
  const limpia = await contexto.newPage();
  await limpia.setViewportSize(ESCRITORIO);
  await abrir(limpia, FORM);
  await limpia
    .locator('nav[aria-label="Principal"]:visible')
    .getByRole("link", { name: "Cuentas" })
    .click();
  await expect(limpia).toHaveURL(`${BASE}/cuentas`);
  await limpia.goBack();
  await expect(cuentaDe(limpia, NEQUI_ANA)).toBeVisible();
  await limpia.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(limpia).toHaveURL(`${BASE}/plan`);
  await contexto.close();
});

// ───────── 7. Aviso ─────────
test("35 · el aviso es un status, dura al menos 5 s, se cierra y cada estado trae su icono", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { contexto, page } = await como(browser);
  await page.clock.install();
  let respuesta = { estado: "normal", available: "86500.00" };
  await simularE29(page, (_, e) => creado(e, respuesta));
  const guardarUno = async () => {
    await abrir(page, FORM);
    await llenarGasto(page);
    await guardar(page).click();
    await expect(page).toHaveURL(`${BASE}/plan`);
  };
  await guardarUno();
  const visto = aviso(page, "Guardado · Mercado: quedan $ 86.500");
  await expect(visto).toBeInViewport();
  await page.clock.runFor(5_000);
  await expect(visto).toBeVisible();
  await page.clock.runFor(30_000);
  await expect(visto).toHaveCount(0);

  const iconos = new Set<string>();
  const estados = [
    ["normal", "86500.00", "quedan $ 86.500"],
    ["threshold", "12000.00", "quedan $ 12.000, ya casi se acaba"],
    ["fully_spent", "0.00", "usado completo"],
    ["overspent", "-8000.00", "en sobregiro: −$ 8.000"],
    ["no_funds", "0.00", "sin fondos este mes"],
  ] as const;
  for (const [estado, available, texto] of estados) {
    respuesta = { estado, available };
    await guardarUno();
    const a = aviso(page, texto);
    await expect(a).toBeVisible();
    iconos.add(await a.locator("svg").first().innerHTML());
    // No tapa la cabecera ni el contenido.
    const caja = await a.boundingBox();
    const main = await principal(page).boundingBox();
    const cabecera = await page.locator("header:visible").boundingBox();
    if (!caja || !main || !cabecera) throw new Error("sin cajas");
    expect(caja.y).toBeGreaterThanOrEqual(cabecera.y + cabecera.height);
    expect(caja.y + caja.height).toBeLessThanOrEqual(main.y);
    await page.getByRole("button", { name: "Cerrar aviso" }).click();
    await expect(a).toHaveCount(0);
  }
  expect(iconos.size).toBe(estados.length);
  await contexto.close();
});

// ───────── 8. Rechazos y dudas ─────────
test("37 (R) · invalid_reference recarga E-28, quita solo ese dato y conserva lo demás", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  let campo = "accountId";
  const envios = await simularE29(page, () => problema(422, "invalid_reference", { field: campo }));
  await abrir(page, FORM);
  await llenarGasto(page);
  await page.getByRole("button", { name: "Aseo", exact: true }).click();
  await page.getByLabel("Nota").fill("pan");
  const enviar = async () => {
    const e28 = page.waitForResponse((r) => r.url().includes("movement-entry-context"));
    await guardar(page).click();
    await e28;
  };
  await enviar();
  await expect(
    page
      .getByRole("group", { name: "Cuenta", exact: true })
      .getByText("Esa cuenta ya no está disponible. Elige otra."),
  ).toBeVisible();
  await expect(cuentaDe(page, NEQUI_ANA)).not.toBeChecked();
  await expect(page.getByLabel("Monto")).toHaveValue("23.500");
  await expect(page.getByLabel("Nota")).toHaveValue("pan");
  await expect(page.getByRole("button", { name: "Aseo", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(principal(page).getByText("Falta: cuenta", { exact: true })).toBeVisible();

  campo = "subcategoryId";
  await cuentaDe(page, NEQUI_ANA).check();
  await expect(principal(page).getByText("Esa cuenta ya no está disponible.")).toHaveCount(0);
  await enviar();
  await expect(
    principal(page).getByText("Esa subcategoría ya no está disponible. Elige otra."),
  ).toBeVisible();
  await expect(cuentaDe(page, NEQUI_ANA)).toBeChecked();
  await expect(page.getByRole("button", { name: "Quitar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Aseo", exact: true })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  campo = "categoryId";
  await enviar();
  await expect(
    principal(page).getByText("Esa categoría ya no está disponible. Elige otra."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Quitar" })).toHaveCount(0);
  await expect(cuentaDe(page, NEQUI_ANA)).toBeChecked();
  await expect(page.getByLabel("Monto")).toHaveValue("23.500");

  // En una transferencia, cada lado por separado.
  campo = "toAccountId";
  await page.getByRole("radio", { name: "Transferir" }).check();
  await cuentaDe(page, BANCO, "Hacia").check();
  await enviar();
  const lado = (nombre: string) => page.getByRole("group", { name: nombre, exact: true });
  const NO_ESTA = "Esa cuenta ya no está disponible. Elige otra.";
  await expect(lado("Hacia").getByText(NO_ESTA)).toBeVisible();
  await expect(lado("Desde").getByText(NO_ESTA)).toHaveCount(0);
  await expect(cuentaDe(page, BANCO, "Hacia")).not.toBeChecked();
  await expect(cuentaDe(page, NEQUI_ANA, "Desde")).toBeChecked();
  // El foco queda en lo que hay que corregir.
  await expect(lado("Hacia")).toBeFocused();
  campo = "fromAccountId";
  await cuentaDe(page, BANCO, "Hacia").check();
  await enviar();
  await expect(lado("Desde").getByText(NO_ESTA)).toBeVisible();
  await expect(cuentaDe(page, NEQUI_ANA, "Desde")).not.toBeChecked();
  await expect(cuentaDe(page, BANCO, "Hacia")).toBeChecked();
  expect(new Set(envios.map((e) => e.clave)).size).toBe(1);
  await contexto.close();
});

test("38 · una fecha anterior a la apertura: el error va junto a la fecha", async ({ browser }) => {
  const { contexto, page } = await como(browser);
  const m = M();
  const deHoy = await cuentaPorApi(page, m.spaceId, m.anaId, { name: "Abierta hoy" });
  await abrir(page, `${FORM}?cuenta=${deHoy.id}`);
  await elegirCategoria(page, "Mercado");
  await page.getByRole("radio", { name: "Ayer" }).check();
  await page.getByLabel("Monto").fill("23.500");
  await guardar(page).click();
  await expect(
    page
      .getByRole("group", { name: "Fecha", exact: true })
      .getByText("La fecha tiene que estar entre la apertura de la cuenta y hoy."),
  ).toBeVisible();
  await expect(page.getByRole("radio", { name: "Ayer" })).toBeChecked();
  await expect(page.getByLabel("Monto")).toHaveValue("23.500");
  await page.getByRole("radio", { name: "Hoy", exact: true }).check();
  await guardar(page).click();
  await expect(aviso(page, "Guardado · Mercado")).toBeVisible();
  expect(await saldoPorApi(page, m.spaceId, deHoy.id)).toBe("-23500.00");
  await contexto.close();
});

test("39 y 40 (R) · sin respuesta, busy agotado o 5xx: pantalla de duda; «Reintentar» manda lo mismo", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { contexto, page } = await como(browser);
  const fallas: [string, Falsa | "abortar", number][] = [
    ["sin respuesta", "abortar", 1],
    ["busy", { ...problema(503, "busy"), cabeceras: { "Retry-After": "0" } }, 3],
    ["internal", problema(500, "internal"), 1],
    ["unavailable", problema(503, "unavailable"), 1],
    ["502 de la plataforma", { status: 502 }, 1],
  ];
  for (const [nombre, falla, intentos] of fallas) {
    const envios = await simularE29(page, (n, e) =>
      n <= intentos ? falla : creado(e, { status: 200 }),
    );
    await abrir(page, FORM);
    await llenarGasto(page);
    await page.getByLabel("Nota").fill("pan");
    await guardar(page).click();
    await expect(principal(page).getByText(DUDA), nombre).toBeVisible();
    expect(envios, nombre).toHaveLength(intentos);
    // Solo lectura: los datos enviados y dos botones.
    await expect(principal(page)).toContainText(conMonto("$ 23.500"));
    await expect(principal(page)).toContainText(
      `Mercado · Nequi (Ana) · Hoy, ${fechaCorta(hoyBogota())}`,
    );
    await expect(principal(page)).toContainText("pan");
    await expect(principal(page).getByRole("button")).toHaveText(["Reintentar", "Descartar"]);
    await expect(principal(page).locator("input, textarea, select, a")).toHaveCount(0);
    await page.getByRole("button", { name: "Reintentar" }).click();
    await expect(page).toHaveURL(`${BASE}/plan`);
    await expect(aviso(page, "Guardado · Mercado: quedan $ 86.500")).toBeVisible();
    expect(envios).toHaveLength(intentos + 1);
    expect(new Set(envios.map((e) => e.crudo)).size, "el mismo cuerpo").toBe(1);
    expect(new Set(envios.map((e) => e.clave)).size, "la misma clave").toBe(1);
    expect(envios[0]?.clave).toMatch(/^[0-9a-f-]{36}$/);
    await page.unroute("**/api/v1/spaces/*/movements");
  }
  await contexto.close();
});

test("41 · el servidor guarda y la respuesta se pierde: «Reintentar» no lo registra dos veces", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  const c = await cuentaPorApi(page, m.spaceId, m.anaId, {
    name: "Una sola vez",
    openingBalance: "100000.00",
  });
  const envios = await simularE29(page, (n) => (n === 1 ? "perder" : "pasar"));
  await abrir(page, `${FORM}?cuenta=${c.id}`);
  await elegirCategoria(page, "Mercado");
  await page.getByLabel("Monto").fill("23.500");
  await guardar(page).click();
  await expect(principal(page).getByText(DUDA)).toBeVisible();
  expect(await saldoPorApi(page, m.spaceId, c.id), "el servidor sí lo guardó").toBe("76500.00");
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(aviso(page, "Guardado · Mercado")).toBeVisible();
  expect(envios).toHaveLength(2);
  expect(await saldoPorApi(page, m.spaceId, c.id)).toBe("76500.00");
  await contexto.close();
});

test("42 (R) · tras una duda, un 404 la deja en duda con su texto y un 422 de campo desbloquea", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const envios = await simularE29(page, (n) =>
    n === 1
      ? problema(500, "internal")
      : n === 2
        ? problema(404, "not_found")
        : problema(422, "invalid_reference", { field: "accountId" }),
  );
  await abrir(page, FORM);
  await llenarGasto(page);
  await guardar(page).click();
  await expect(principal(page).getByText(DUDA)).toBeVisible();
  await expect(principal(page).getByRole("alert")).toBeFocused();
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(principal(page).getByText(/No encontramos lo que buscas/)).toBeVisible();
  await expect(principal(page).getByRole("alert")).toBeFocused();
  await expect(principal(page).getByText(DUDA)).toBeVisible();
  await expect(guardar(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(
    principal(page).getByText("Esa cuenta ya no está disponible. Elige otra."),
  ).toBeVisible();
  await expect(principal(page).getByText(DUDA)).toHaveCount(0);
  await expect(page.getByLabel("Monto")).toHaveValue("23.500");
  await expect(page.getByLabel("Monto")).toBeEnabled();
  expect(new Set(envios.map((e) => e.clave)).size).toBe(1);
  await contexto.close();
});

test("43 (R) · descartar o salir con el atrás en la duda o durante el envío deja el aviso, que no se cierra solo", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  await page.clock.install();
  let soltar = () => {};
  let espera = Promise.resolve();
  let responder: (e: Envio) => Respuesta = () => problema(500, "internal");
  await simularE29(page, async (_, e) => {
    await espera;
    return responder(e);
  });
  const desdeCuentas = async () => {
    await abrir(page, "/cuentas");
    await page.getByRole("link", { name: "Nuevo movimiento" }).filter({ visible: true }).click();
    await llenarGasto(page);
    await guardar(page).click();
  };
  const cerrarAviso = () => page.getByRole("button", { name: "Cerrar aviso" }).click();

  // «Descartar»
  await desdeCuentas();
  await page.getByRole("button", { name: "Descartar" }).click();
  await expect(page).toHaveURL(`${BASE}/cuentas`);
  await expect(aviso(page, AVISO_DUDA)).toBeInViewport();
  await page.clock.runFor(120_000);
  await expect(aviso(page, AVISO_DUDA)).toBeVisible();
  // F6-03b c12: el enlace lleva a la lista y seguirlo no cierra el aviso.
  await aviso(page, AVISO_DUDA).getByRole("link", { name: "Ver movimientos" }).click();
  await expect(page).toHaveURL(`${BASE}/cuentas/movimientos`);
  await expect(page.getByRole("heading", { level: 1, name: "Movimientos" })).toBeVisible();
  await expect(aviso(page, AVISO_DUDA)).toBeVisible();
  await cerrarAviso();
  await expect(aviso(page, AVISO_DUDA)).toHaveCount(0);

  // Atrás en la duda
  await desdeCuentas();
  await expect(principal(page).getByText(DUDA)).toBeVisible();
  await page.goBack();
  await expect(aviso(page, AVISO_DUDA)).toBeVisible();
  await cerrarAviso();

  // Atrás durante el envío, que luego termina bien: el aviso pasa a ser el de guardado.
  espera = new Promise<void>((r) => (soltar = r));
  responder = (e) => creado(e);
  await desdeCuentas();
  await expect(page.getByRole("button", { name: "Guardando…" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(`${BASE}/cuentas`);
  await expect(aviso(page, AVISO_DUDA)).toBeVisible();
  soltar();
  await expect(aviso(page, "Guardado · Mercado: quedan $ 86.500")).toBeVisible();
  await expect(aviso(page, "Guardado").getByRole("link")).toHaveCount(0); // F6-03b c12
  await expect(aviso(page, AVISO_DUDA)).toHaveCount(0);
  await cerrarAviso();

  // Lo mismo, pero el servidor lo rechaza (se sabe que no quedó) o no se sabe (la duda sigue).
  for (const [falla, texto] of [
    [problema(422, "date_out_of_range"), "El movimiento de $ 23.500 no se guardó."],
    ["abortar", AVISO_DUDA],
  ] as const) {
    espera = new Promise<void>((r) => (soltar = r));
    responder = () => falla;
    await desdeCuentas();
    // La recarga de volver termina antes de soltar: la que se espera después solo puede ser la del fallo.
    const alVolver = page.waitForResponse((r) => r.url().endsWith("/accounts"));
    await page.goBack();
    await (await alVolver).finished();
    await expect(aviso(page, AVISO_DUDA)).toBeVisible();
    // Lo que pasa DESPUÉS de que el cliente procesa el resultado: el aviso cambia, o (sin respuesta) se recarga todo.
    const recarga =
      falla === "abortar"
        ? page.waitForResponse((r) => r.url().endsWith("/accounts"))
        : Promise.resolve();
    soltar();
    await recarga;
    await expect(aviso(page, texto)).toBeVisible();
    await expect(page.getByRole("button", { name: "Cerrar aviso" })).toHaveCount(1);
    await cerrarAviso();
  }
  await contexto.close();
});

test("43 · si ya volvió a /cuentas y el envío termina bien, el saldo a la vista baja sin recargar", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  const c = await cuentaPorApi(page, m.spaceId, m.anaId, {
    name: "Con el envío en camino",
    openingBalance: "100000.00",
  });
  let soltar = () => {};
  const espera = new Promise<void>((r) => (soltar = r));
  await simularE29(page, async () => {
    await espera;
    return "pasar" as const;
  });
  await abrir(page, `/cuentas/${c.id}`);
  await page.getByRole("link", { name: "+ Gasto con esta cuenta" }).click();
  await elegirCategoria(page, "Mercado");
  await page.getByLabel("Monto").fill("23.500");
  await guardar(page).click();
  // La recarga al volver termina ANTES de soltar el envío: si no, ella sola podría traer el saldo nuevo.
  const alVolver = page.waitForResponse((r) => r.url().endsWith(`/accounts/${c.id}`));
  await page.goBack();
  await (await alVolver).finished();
  await expect(principal(page).getByText(conMonto("$ 100.000")).first()).toBeVisible();
  soltar();
  await expect(aviso(page, "Guardado · Mercado")).toBeVisible();
  await expect(principal(page).getByText(conMonto("$ 76.500")).first()).toBeVisible();
  await contexto.close();
});

test("36, 40 y 42 (R) · si en otra pestaña entra otra persona, la duda no pasa a sus manos y no se reintenta con su sesión", async ({
  browser,
}) => {
  for (const como2 of ["reintentar", "enfocar"] as const) {
    const { contexto, page } = await como(browser);
    const envios = await simularE29(page, () => problema(500, "internal"));
    await abrir(page, FORM);
    await llenarGasto(page);
    await guardar(page).click();
    await expect(principal(page).getByText(DUDA)).toBeVisible();
    // La otra pestaña: sale Ana y entra Leo, del mismo espacio.
    const leo = M().leo.estado;
    if (typeof leo !== "object") throw new Error("falta la sesión de Leo");
    await contexto.clearCookies();
    await contexto.addCookies(leo.cookies);
    if (como2 === "reintentar") await page.getByRole("button", { name: "Reintentar" }).click();
    else await recargarAlEnfocar(page);
    await expect(principal(page).getByText(DUDA)).toHaveCount(0);
    await expect(page.getByLabel("Monto")).toHaveValue("");
    expect(envios, "ningún envío con la sesión de Leo").toHaveLength(1);
    await page.getByRole("button", { name: "Cerrar", exact: true }).click();
    await expect(page).toHaveURL(`${BASE}/plan`);
    await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
    expect(plano(await page.locator("body").innerText())).not.toContain("23.500");
    await contexto.close();
  }
});

test("44 (R) · idempotency_key_reused: dice cuánto se guardó (E-27) y no ofrece guardar otra vez", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  const movementId = m.mercado.id;
  await simularE29(page, () => problema(422, "idempotency_key_reused", { movementId }));
  let e27: Falsa = { status: 500 };
  const pedidos: string[] = [];
  let respondidos = 0;
  let vueltas = 0;
  await page.route("**/api/v1/spaces/*/movements/*", async (route) => {
    pedidos.push(new URL(route.request().url()).pathname);
    await route.fulfill({
      status: e27.status,
      contentType: "application/json",
      body: JSON.stringify(e27.cuerpo ?? {}),
    });
    respondidos++;
  });
  const gasto: Envio = {
    clave: "",
    crudo: "",
    cuerpo: { kind: "expense", amount: "40000.00", occurredOn: hoyBogota() },
  };
  for (const [respuesta, texto] of [
    [
      { status: 200, cuerpo: (creado(gasto).cuerpo as { movement: unknown }).movement },
      "El primer intento sí se guardó con $ 40.000.",
    ],
    [problema(404, "not_found"), "El primer intento sí se guardó."],
  ] as const) {
    e27 = respuesta;
    await abrir(page, FORM);
    await llenarGasto(page);
    await guardar(page).click();
    await expect(principal(page).getByText(conMonto(texto))).toBeVisible();
    expect(plano(await principal(page).textContent())).toContain(texto);
    // También después de que E-27 responde (o falla), no solo mientras carga.
    await expect.poll(() => respondidos).toBe(++vueltas);
    await expect(principal(page).getByText(conMonto(texto))).toBeVisible();
    expect(pedidos.at(-1)).toBe(`/api/v1/spaces/${m.spaceId}/movements/${movementId}`);
    await expect(principal(page).getByRole("button")).toHaveText(["Ver el movimiento", "Volver"]);
    await page.getByRole("button", { name: "Volver" }).click();
    await expect(page).toHaveURL(`${BASE}/plan`);
  }
  await contexto.close();
});

test("F6-03b 13 (R) · «Ver el movimiento» abre el detalle en lugar del formulario; sin movementId no hay botón", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  const { id } = await movimientoPorApi(page, m.spaceId, {
    kind: "income",
    amount: "40000.00",
    accountId: m.nequiAna.id,
  });
  let extra: Record<string, unknown> = { movementId: id };
  await simularE29(page, () => problema(422, "idempotency_key_reused", extra));
  const reusar = async () => {
    await abrir(page, "/cuentas");
    await page.getByRole("link", { name: "Nuevo movimiento" }).filter({ visible: true }).click();
    await llenarGasto(page);
    await guardar(page).click();
  };
  await reusar();
  await page.getByRole("button", { name: "Ver el movimiento" }).click();
  await expect(page).toHaveURL(`${BASE}/cuentas/movimientos/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Ingreso" })).toBeVisible();
  await expect(principal(page).getByText(conMonto("$ 40.000"))).toBeVisible();
  // El formulario ya no está en el historial: «Volver» va a donde se abrió.
  await page.getByRole("button", { name: "Volver", exact: true }).click();
  await expect(page).toHaveURL(`${BASE}/cuentas`);

  extra = {};
  await reusar();
  await expect(principal(page).getByText("El primer intento sí se guardó.")).toBeVisible();
  await expect(principal(page).getByRole("button")).toHaveText(["Volver"]);
  await contexto.close();
});

test("F6-03b 49 (R) · después de una duda, si los movimientos no se pueden volver a pedir, sale el error y no lo que había antes", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page } = await como(browser);
  const m = M();
  await movimientoPorApi(page, m.spaceId, {
    kind: "income",
    amount: "1000.00",
    accountId: m.nequiAna.id,
  });
  let espera = Promise.resolve();
  await simularE29(page, async (): Promise<Respuesta> => {
    await espera;
    return "abortar";
  });
  let sinRed = false;
  await page.route(/\/api\/v1\/spaces\/[^/]+\/movements\?/, (route) =>
    sinRed ? route.abort() : route.fallback(),
  );
  const filas = page.getByTestId("fila-movimiento");
  const reintentar = principal(page).getByRole("button", { name: "Reintentar" });
  const seccion = (nombre: string) =>
    principal(page).getByRole("navigation").getByRole("link", { name: nombre, exact: true });
  const h1 = (name: string) => page.getByRole("heading", { level: 1, name, exact: true });
  // Siempre por enlaces: una carga completa vaciaría la caché, que es lo que se prueba.
  const irALaCuenta = async () => {
    await seccion("Cuentas").click();
    await expect(h1("Cuentas")).toBeVisible();
    await principal(page).getByRole("link", { name: NEQUI_ANA }).click();
    await expect(h1("Nequi")).toBeVisible();
  };
  const volverACuentas = async () => {
    await page.getByRole("link", { name: "Todas las cuentas" }).click();
    await expect(h1("Cuentas")).toBeVisible();
  };
  const gastar = async () => {
    await page.getByRole("link", { name: "Nuevo movimiento" }).filter({ visible: true }).click();
    await llenarGasto(page);
    sinRed = true;
    await guardar(page).click();
  };
  const verMovimientos = async () => {
    await aviso(page, AVISO_DUDA).getByRole("link", { name: "Ver movimientos" }).click();
    await expect(h1("Movimientos")).toBeVisible();
  };
  /** Nada de lo de antes, el error, y con la red de vuelta «Reintentar» lo trae. */
  const soloElError = async (donde: string) => {
    await expect(filas, donde).toHaveCount(0);
    await expect(
      principal(page).getByText("No pudimos cargar los movimientos."),
      donde,
    ).toBeVisible();
    await expect(filas, donde).toHaveCount(0);
    sinRed = false;
    await reintentar.click();
    await expect(filas.first(), donde).toBeVisible();
    await expect(reintentar, donde).toHaveCount(0);
  };

  // La lista y la cuenta, ya visitadas.
  await abrir(page, "/cuentas/movimientos");
  await expect(filas.first()).toBeVisible();
  await irALaCuenta();
  await expect(filas.first()).toBeVisible();
  await volverACuentas();

  // «Descartar» en la duda.
  await gastar();
  await page.getByRole("button", { name: "Descartar" }).click();
  await verMovimientos();
  await soloElError("la lista, tras descartar");
  sinRed = true;
  await irALaCuenta();
  await soloElError("la cuenta, tras descartar");
  await volverACuentas();
  await page.getByRole("button", { name: "Cerrar aviso" }).click();

  // El atrás durante el envío, que termina en duda con la lista ya a la vista.
  let soltar = () => {};
  espera = new Promise<void>((r) => (soltar = r));
  await gastar();
  await expect(page.getByRole("button", { name: "Guardando…" })).toBeVisible();
  await page.goBack();
  await verMovimientos();
  await expect(filas.first()).toBeVisible();
  soltar();
  await soloElError("la lista, tras salir con el atrás");
  sinRed = true;
  await irALaCuenta();
  await soloElError("la cuenta, tras salir con el atrás");
  await contexto.close();
});

test("45 (R) · 200 con voided: true: «Registrar de nuevo» deja los datos editables, con otra clave y sin enviar", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const envios = await simularE29(page, (n, e) =>
    n === 1 ? creado(e, { status: 200, voided: true }) : creado(e),
  );
  await abrir(page, FORM);
  await llenarGasto(page);
  await page.getByLabel("Nota").fill("pan");
  await guardar(page).click();
  await expect(
    principal(page).getByText("Este movimiento ya se había guardado y después fue anulado."),
  ).toBeVisible();
  await expect(principal(page).getByRole("button")).toHaveText(["Registrar de nuevo", "Volver"]);
  await page.getByRole("button", { name: "Registrar de nuevo" }).click();
  await expect(page.getByLabel("Monto")).toHaveValue("23.500");
  await expect(page.getByLabel("Monto")).toBeEnabled();
  await expect(page.getByLabel("Nota")).toHaveValue("pan");
  await expect(cuentaDe(page, NEQUI_ANA)).toBeChecked();
  expect(envios, "no envía solo").toHaveLength(1);
  await guardar(page).click();
  await expect(aviso(page, "Guardado · Mercado: quedan $ 86.500")).toBeVisible();
  expect(envios).toHaveLength(2);
  expect(envios[1]?.clave).not.toBe(envios[0]?.clave);
  expect(envios[1]?.crudo).toBe(envios[0]?.crudo);
  await contexto.close();
});

test("46 (R) · un 201 que no cumple el contrato es guardado, nunca duda", async ({ browser }) => {
  const { contexto, page } = await como(browser);
  const envios = await simularE29(page, () => ({ status: 201, cuerpo: { otra: "forma" } }));
  await abrir(page, FORM);
  await llenarGasto(page);
  await guardar(page).click();
  await expect(page).toHaveURL(`${BASE}/plan`);
  await expect(aviso(page, "Se guardó, pero Moneo se actualizó. Recarga la página.")).toBeVisible();
  expect(envios).toHaveLength(1);
  await contexto.close();
});

// ───────── 9. Sesión vencida ─────────
const NO_SE_GUARDO = "Tu sesión terminó. El movimiento no se guardó.";
const NO_SE_SABE = "Tu sesión terminó y no sabemos si el movimiento se guardó. Revísalo al entrar.";

test("47 y 50 (R) · 401 al guardar: /entrar dice que no se guardó, y después de entrar no queda nada", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  await simularE29(page, () => problema(401, "unauthenticated"));
  await abrir(page, FORM);
  await llenarGasto(page);
  await guardar(page).click();
  await expect(page).toHaveURL(`${BASE}/entrar`);
  await expect(principal(page).getByText(NO_SE_GUARDO)).toBeVisible();
  await expect(principal(page).getByText(NO_SE_SABE)).toHaveCount(0);
  expect(plano(await page.locator("body").innerText())).not.toMatch(/23\.500|Nequi|Mercado/);
  await entrarPorPantalla(page, M().ana);
  await expect(page).toHaveURL(`${BASE}/plan`);
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
  await expect(page.getByText(/Tu sesión terminó|No sabemos si/)).toHaveCount(0);
  await page.getByRole("link", { name: "Nuevo movimiento" }).filter({ visible: true }).click();
  await expect(cuentaDe(page, NEQUI_ANA)).toBeVisible();
  await expect(page.getByLabel("Monto")).toHaveValue("");
  await expect(principal(page).getByText("Falta: monto, categoría, cuenta")).toBeVisible();
  await contexto.close();
});

test("48 y 50 (R) · 401 después de una duda (busy previo o reintento): /entrar dice que no se sabe", async ({
  browser,
}) => {
  for (const primero of ["busy", "internal"] as const) {
    const { contexto, page } = await como(browser);
    await simularE29(page, (n) =>
      n > 1
        ? problema(401, "unauthenticated")
        : primero === "busy"
          ? { ...problema(503, "busy"), cabeceras: { "Retry-After": "0" } }
          : problema(500, "internal"),
    );
    await abrir(page, FORM);
    await llenarGasto(page);
    await guardar(page).click();
    if (primero === "internal") await page.getByRole("button", { name: "Reintentar" }).click();
    await expect(page).toHaveURL(`${BASE}/entrar`);
    await expect(principal(page).getByText(NO_SE_SABE)).toBeVisible();
    await expect(principal(page).getByText(NO_SE_GUARDO)).toHaveCount(0);
    expect(plano(await page.locator("body").innerText())).not.toMatch(/23\.500|Nequi|Mercado/);
    await entrarPorPantalla(page, M().ana);
    await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
    await expect(page.getByText(/Tu sesión terminó|No sabemos si/)).toHaveCount(0);
    await contexto.close();
  }
});

test("49 (R) · 401 de otra consulta: con algo escrito dice que no se guardó; con el formulario vacío, nada", async ({
  browser,
}) => {
  for (const escribe of [true, false]) {
    const { contexto, page } = await como(browser);
    let vencida = false;
    await page.route("**/movement-entry-context", (route) => {
      if (!vencida) return route.continue();
      const f = problema(401, "unauthenticated");
      return route.fulfill({
        status: 401,
        contentType: "application/problem+json",
        body: JSON.stringify(f.cuerpo),
      });
    });
    await abrir(page, FORM);
    await expect(cuentaDe(page, NEQUI_ANA)).toBeVisible();
    if (escribe) await page.getByLabel("Monto").fill("23.500");
    vencida = true;
    await recargarAlEnfocar(page);
    await expect(page).toHaveURL(`${BASE}/entrar`);
    await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
    await expect(principal(page).getByText(NO_SE_GUARDO)).toHaveCount(escribe ? 1 : 0);
    await expect(principal(page).getByText(/Tu sesión terminó/)).toHaveCount(escribe ? 1 : 0);
    await contexto.close();
  }
});

// ───────── 10. Teclado ─────────
test("54 · solo con el teclado se registra un gasto, y el foco se ve", async ({ browser }) => {
  const { contexto, page } = await como(browser, "ana", ESCRITORIO);
  const envios = await simularE29(page, (_, e) => creado(e));
  await abrir(page, FORM);
  await expect(page.getByLabel("Monto")).toBeFocused();
  await page.keyboard.type("23.500");
  /** Avanza con Tab hasta que el foco cumpla; en cada parada, el foco se ve. */
  const hasta = async (donde: ReturnType<Page["locator"]>) => {
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press("Tab");
      const ancho = await page.evaluate(() => {
        const a = document.activeElement;
        if (!a || a === document.body) return 99;
        const de = (e: Element | null) => {
          if (!e) return 0;
          const s = getComputedStyle(e);
          return s.outlineStyle === "none" ? 0 : parseFloat(s.outlineWidth);
        };
        return Math.max(de(a.closest("label")), a.matches("input[type=radio]") ? 0 : de(a));
      });
      expect(ancho, "foco visible").toBeGreaterThanOrEqual(2);
      if (await donde.evaluate((e) => e === document.activeElement)) return;
    }
    throw new Error("Tab no llegó");
  };
  await hasta(page.getByRole("button", { name: "Buscar o ver todas" }));
  await page.keyboard.press("Enter");
  await hasta(
    page.getByTestId("grupo-categorias").getByRole("button", { name: "Mercado", exact: true }),
  );
  await page.keyboard.press("Space");
  await hasta(page.getByRole("button", { name: "Aseo", exact: true }));
  await page.keyboard.press("Space");
  const primera = page
    .getByRole("group", { name: "Cuenta", exact: true })
    .getByRole("radio")
    .first();
  await hasta(primera);
  await page.keyboard.press("Space");
  await expect(primera).toBeChecked();
  await hasta(page.getByRole("radio", { name: "Hoy", exact: true }));
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Ayer" })).toBeChecked();
  // El tipo, con Mayús+Tab y flechas.
  const tipo = page.getByRole("radio", { name: "Gasto", exact: true });
  for (let i = 0; i < 25 && !(await tipo.evaluate((e) => e === document.activeElement)); i++) {
    await page.keyboard.press("Shift+Tab");
  }
  await expect(tipo).toBeFocused();
  await page.keyboard.press("ArrowLeft"); // de Gasto a Reembolso (da la vuelta), que conserva la categoría
  await expect(page.getByRole("radio", { name: "Reembolso" })).toBeChecked();
  await hasta(guardar(page));
  await page.keyboard.press("Enter");
  await expect(aviso(page, "Guardado · Mercado")).toBeVisible();
  expect(envios).toHaveLength(1);
  expect(envios[0]?.cuerpo).toMatchObject({
    kind: "refund",
    amount: "23500.00",
    categoryId: M().mercado.id,
    subcategoryId: M().aseo.id,
    occurredOn: ayerBogota(),
  });
  await contexto.close();
});

// ───────── 11. Recargar o cerrar durante la duda (F6-03b, D14) ─────────
/**
 * Anota los diálogos REALES del navegador y los cancela (o acepta). Chromium solo muestra el de `beforeunload` si hubo
 * interacción antes: cada prueba hace un clic de verdad.
 */
function dialogos(page: Page): string[] {
  const vistos: string[] = [];
  page.on("dialog", async (d) => {
    vistos.push(d.type());
    await d.dismiss();
  });
  return vistos;
}
/** Pide recargar, espera el diálogo (que se cancela) y comprueba que la página es la misma. */
async function recargarYCancelar(page: Page, vistos: string[]) {
  const antes = vistos.length;
  await page.evaluate(() => {
    (window as unknown as { __misma: boolean }).__misma = true;
  });
  // Al cancelarse, esta promesa no termina: no se espera.
  void page.reload().catch(() => null);
  await expect.poll(() => vistos.length).toBe(antes + 1);
  expect(vistos.at(-1)).toBe("beforeunload");
  expect(await page.evaluate(() => (window as unknown as { __misma?: boolean }).__misma)).toBe(
    true,
  );
}
/** Recarga y comprueba que el navegador no preguntó. Si pregunta, falla aquí mismo en vez de esperar una recarga cancelada. */
async function recargarSinDialogo(page: Page, vistos: string[], cuando: string) {
  const antes = vistos.length;
  const pregunta = new Promise<void>((r) => page.once("dialog", () => r()));
  const recarga = page.reload();
  recarga.catch(() => null); // si hubo diálogo termina después, sin nadie esperándola
  await Promise.race([recarga, pregunta]);
  expect(vistos.length - antes, `diálogos al recargar: ${cuando}`).toBe(0);
}

test("F6-03b 7 · con el envío en vuelo, recargar abre el diálogo; al cancelarlo todo sigue y hay una petición", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const vistos = dialogos(page);
  let soltar = () => {};
  const espera = new Promise<void>((r) => (soltar = r));
  // Solo se demora: la respuesta es la del servidor.
  const envios = await simularE29(page, async () => {
    await espera;
    return "pasar" as const;
  });
  await abrir(page, FORM);
  await llenarGasto(page);
  await guardar(page).click();
  await expect(page.getByRole("button", { name: "Guardando…" })).toBeVisible();
  await recargarYCancelar(page, vistos);
  await expect(page.getByRole("button", { name: "Guardando…" })).toBeDisabled();
  await expect(page.getByLabel("Monto")).toHaveValue("23.500");
  // «Quitar» solo sale con una categoría elegida; «Mercado» también puede ser un reciente.
  await expect(page.getByRole("button", { name: "Quitar" })).toBeVisible();
  await expect(principal(page).getByText("Mercado", { exact: true })).toBeVisible();
  await expect(cuentaDe(page, NEQUI_ANA)).toBeChecked();
  await expect(page.getByRole("radio", { name: "Hoy", exact: true })).toBeChecked();
  expect(envios).toHaveLength(1);
  // Y ese envío termina como siempre.
  soltar();
  await expect(page).toHaveURL(`${BASE}/plan`);
  await expect(aviso(page, "Guardado · Mercado")).toBeVisible();
  expect(envios).toHaveLength(1);
  await contexto.close();
});

test("F6-03b 8 · en la duda, recargar abre el diálogo; al cancelarlo, «Reintentar» manda la misma clave; descartada, ya no lo abre", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const vistos = dialogos(page);
  // El servidor guarda y la respuesta se pierde; los reintentos llegan al servidor.
  const envios = await simularE29(page, (n) => (n === 1 ? "perder" : "pasar"));
  const hastaLaDuda = async () => {
    await abrir(page, FORM);
    await llenarGasto(page);
    await guardar(page).click();
    await expect(principal(page).getByText(DUDA)).toBeVisible();
  };
  await hastaLaDuda();
  await recargarYCancelar(page, vistos);
  await expect(principal(page).getByText(DUDA)).toBeVisible();
  expect(envios).toHaveLength(1);
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(aviso(page, "Guardado · Mercado")).toBeVisible();
  expect(envios).toHaveLength(2);
  expect(envios[0]?.clave).toMatch(/^[0-9a-f-]{36}$/);
  expect(envios[1]?.clave).toBe(envios[0]?.clave);
  expect(envios[1]?.crudo).toBe(envios[0]?.crudo);

  // Descartada la duda, fuera de la pantalla no queda nada escuchando.
  await page.unroute("**/api/v1/spaces/*/movements");
  await simularE29(page, () => "abortar");
  await hastaLaDuda();
  await page.getByRole("button", { name: "Descartar" }).click();
  await expect(page).toHaveURL(`${BASE}/plan`);
  await recargarSinDialogo(page, vistos, "descartada");
  await contexto.close();
});

test("F6-03b 9 · vacío, con el monto escrito o después de guardar, recargar no abre el diálogo", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const vistos = dialogos(page);
  await abrir(page, FORM);
  await page.getByLabel("Monto").click();
  await recargarSinDialogo(page, vistos, "vacío");

  await expect(cuentaDe(page, NEQUI_ANA)).toBeVisible();
  await page.getByLabel("Monto").click();
  await page.getByLabel("Monto").fill("23.500");
  await expect(principal(page).getByText("Falta: categoría, cuenta")).toBeVisible();
  await recargarSinDialogo(page, vistos, "con el monto escrito");

  await expect(cuentaDe(page, NEQUI_ANA)).toBeVisible();
  await llenarGasto(page);
  await guardar(page).click();
  await expect(aviso(page, "Guardado · Mercado")).toBeVisible();
  await expect(page).toHaveURL(`${BASE}/plan`);
  await recargarSinDialogo(page, vistos, "después de guardar");
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
  await contexto.close();
});

test("F6-03b 10 · un 401 con el envío en vuelo, también al reintentar una duda, lleva a /entrar sin diálogo", async ({
  browser,
}) => {
  for (const antes of ["primer envío", "reintento"] as const) {
    const { contexto, page } = await como(browser);
    const vistos = dialogos(page);
    let soltar = () => {};
    const espera = new Promise<void>((r) => (soltar = r));
    const estados: number[] = [];
    let n = 0;
    await page.route("**/api/v1/spaces/*/movements", async (route) => {
      n++;
      if (antes === "reintento" && n === 1) return route.abort();
      await espera;
      // La sesión se acaba con la petición en camino: el 401 es el del servidor.
      await contexto.clearCookies();
      const cabeceras = { ...route.request().headers() };
      delete cabeceras.cookie;
      const response = await route.fetch({ headers: cabeceras });
      estados.push(response.status());
      return route.fulfill({ response });
    });
    await abrir(page, FORM);
    await llenarGasto(page);
    await guardar(page).click();
    if (antes === "reintento") {
      await page.getByRole("button", { name: "Reintentar" }).click();
      await expect.poll(() => n).toBe(2);
    } else {
      await expect(page.getByRole("button", { name: "Guardando…" })).toBeVisible();
    }
    soltar();
    await expect(page, antes).toHaveURL(`${BASE}/entrar`);
    await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
    expect(estados).toEqual([401]);
    expect(vistos, antes).toEqual([]);
    await recargarSinDialogo(page, vistos, antes);
    await contexto.close();
  }
});

test("F6-03b 11 · la página no se recarga al deslizar en el formulario; al salir, el valor anterior vuelve", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const valor = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY);
  const mas = page.getByRole("link", { name: "Nuevo movimiento" }).filter({ visible: true });
  await abrir(page, "/cuentas");
  expect(await valor()).toBe("auto");
  // El segundo valor distingue «restaurar el anterior» de «borrarlo».
  for (const anterior of ["auto", "none"]) {
    if (anterior !== "auto") {
      await page.evaluate((v) => {
        document.documentElement.style.overscrollBehaviorY = v;
      }, anterior);
    }
    await mas.click();
    await expect(page.getByLabel("Monto")).toBeVisible();
    expect(await valor()).toBe("contain");
    await page.getByRole("button", { name: "Cerrar", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Cuentas" })).toBeVisible();
    expect(await valor()).toBe(anterior);
  }
  await contexto.close();
});
