/**
 * E2E · Lista y detalle de movimientos (F6-03b; casos 14, 18 a 23, 27 a 32, 34 a 36, 38 a 44 y 47).
 *
 * Contra la app y el Supabase LOCAL con Mailpit, con personas propias. Todo se arma por la API en UN `beforeAll` y ninguna
 * prueba lo cambia (la que ajusta un saldo crea su cuenta). Las (R) simulan solo la respuesta que hace falta con
 * `page.route`. Los casos 12 y 13 están en `movimiento.spec.ts`, y el 46 en `textos-largos.spec.ts`.
 * El pool `dueno` NO se cierra aquí. Sin `describe.serial` ni pausas fijas. Ninguna prueba supone que ayer es del mismo mes.
 */
import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { abrir, BASE, reiniciarContadorIp } from "./_ayudantes";
import {
  anularPorApi,
  archivarCategoriaPorApi,
  archivarPorApi,
  archivarSubcategoriaPorApi,
  categoriaPorApi,
  conSesion,
  cuentaPorApi,
  hoyBogota,
  movimientoPorApi,
  perfilId,
  persona,
  personaConEspacio,
  quitarPersonas,
  subcategoriaPorApi,
  sumarColaborador,
  type CategoriaApi,
  type CuentaApi,
  type Persona,
  type SubcategoriaApi,
} from "./_personas";

const LISTA = "/cuentas/movimientos";
/** Las cuentas abren en noviembre de 2026: es también el mes más viejo de «Otro mes». */
const APERTURA = "2026-11-01";
const MES_DE_MUCHOS = "2026-11";
const CUANTOS = 51;

// ───────── Mundo compartido: Ana (dueña) y Leo (colaborador) ─────────
type Mundo = {
  ana: Persona;
  spaceId: string;
  anaId: string;
  leoId: string;
  nequiAna: CuentaApi;
  nequiLeo: CuentaApi;
  conjunta: CuentaApi;
  muchos: CuentaApi;
  vacia: CuentaApi;
  vieja: CuentaApi;
  mercado: CategoriaApi;
  aseo: SubcategoriaApi;
  salidas: CategoriaApi;
  gasto: string;
  ingreso: string;
  transferencia: string;
  ajuste: string;
  anulado: string;
};
let mundo: Mundo | undefined;
const M = (): Mundo => {
  if (!mundo) throw new Error("falta el mundo");
  return mundo;
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const a = await personaConEspacio(browser, "lis-ana", "Ana");
  const leo = await persona(browser, "lis-leo", "Leo");
  const l = await sumarColaborador(browser, a.page, a.spaceId, leo);
  const leoId = await perfilId(l.page);
  await l.contexto.close();
  const { page, spaceId, profileId: anaId } = a;
  const cuenta = (
    name: string,
    openingBalance = "0.00",
    holder: { kind: "member"; profileId: string } | { kind: "shared" } = {
      kind: "member",
      profileId: anaId,
    },
  ) => cuentaPorApi(page, spaceId, anaId, { name, openedOn: APERTURA, openingBalance, holder });
  const deLeo = { kind: "member", profileId: leoId } as const;
  const nequiAna = await cuenta("Nequi", "500000.00");
  const nequiLeo = await cuenta("Nequi", "500000.00", deLeo);
  const conjunta = await cuenta("Conjunta", "-20000.00", { kind: "shared" });
  const muchos = await cuenta("Muchos", "0.00", deLeo);
  const vacia = await cuenta("Sin uso");
  const vieja = await cuenta("Vieja");
  const mercado = await categoriaPorApi(page, spaceId, "Mercado", "needs");
  const aseo = await subcategoriaPorApi(page, spaceId, mercado.id, "Aseo");
  const jabones = await subcategoriaPorApi(page, spaceId, mercado.id, "Jabones");
  await archivarSubcategoriaPorApi(page, spaceId, jabones);
  const salidas = await categoriaPorApi(page, spaceId, "Salidas", "wants");
  const mascota = await categoriaPorApi(page, spaceId, "Mascota", "wants");
  await archivarCategoriaPorApi(page, spaceId, mascota);

  const mover = (cuerpo: Record<string, unknown>) => movimientoPorApi(page, spaceId, cuerpo);
  // Una cuenta archivada con movimientos: queda en 0 para poder archivarla.
  for (const kind of ["income", "expense"]) {
    await mover({
      kind,
      amount: "1000.00",
      accountId: vieja.id,
      occurredOn: `${MES_DE_MUCHOS}-02`,
      ...(kind === "expense" ? { categoryId: salidas.id } : {}),
    });
  }
  await archivarPorApi(page, spaceId, vieja);
  // Tres días de noviembre: el corte de la página (50) cae en medio del más viejo.
  for (let i = 1; i <= CUANTOS; i++) {
    await mover({
      kind: "income",
      amount: `${1000 + i}.00`,
      accountId: muchos.id,
      occurredOn: `${MES_DE_MUCHOS}-0${3 + Math.floor((i - 1) / 17)}`,
      note: `Número ${i}`,
    });
  }
  const gasto = await mover({
    kind: "expense",
    amount: "45000.00",
    accountId: nequiAna.id,
    categoryId: mercado.id,
    subcategoryId: aseo.id,
    note: "Jabón y papel",
  });
  const ingreso = await mover({ kind: "income", amount: "80000.00", accountId: conjunta.id });
  const transferencia = await mover({
    kind: "transfer",
    amount: "30000.00",
    fromAccountId: nequiAna.id,
    toAccountId: nequiLeo.id,
  });
  const anulado = await mover({
    kind: "expense",
    amount: "7000.00",
    accountId: nequiAna.id,
    categoryId: salidas.id,
  });
  await anularPorApi(page, spaceId, anulado);
  const e25 = await page.request.post(
    `/api/v1/spaces/${spaceId}/accounts/${conjunta.id}/balance-adjustments`,
    {
      headers: { Origin: BASE },
      data: { targetBalance: "50000.00", expectedBalance: "60000.00" },
    },
  );
  expect(e25.status()).toBe(201);
  const e26 = await page.request.get(
    `/api/v1/spaces/${spaceId}/movements?kind=balance_adjustment&accountId=${conjunta.id}`,
  );
  const ajuste = ((await e26.json()) as { items: { id: string }[] }).items[0];
  if (!ajuste) throw new Error("falta el ajuste");
  mundo = {
    ana: a.persona,
    spaceId,
    anaId,
    leoId,
    nequiAna,
    nequiLeo,
    conjunta,
    muchos,
    vacia,
    vieja,
    mercado,
    aseo,
    salidas,
    gasto: gasto.id,
    ingreso: ingreso.id,
    transferencia: transferencia.id,
    ajuste: ajuste.id,
    anulado: anulado.id,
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
const como = (browser: Browser) => conSesion(browser, M().ana);
const principal = (page: Page) => page.getByRole("main");
const filas = (page: Page) => page.getByTestId("fila-movimiento");
const fila = (page: Page, id: string) => page.locator(`a[href="${LISTA}/${id}"]`);
const chips = (page: Page) =>
  page.getByRole("list", { name: "Filtros activos" }).getByRole("listitem");
const filtrar = (page: Page) => page.getByRole("button", { name: "Filtrar", exact: true });
const hoja = (page: Page) => page.getByRole("dialog");
const campo = (page: Page, nombre: string) => hoja(page).getByLabel(nombre, { exact: true });
const h1 = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const fechaCorta = (iso: string) => iso.split("-").reverse().join("/");

type Falla = { status: number; code: string };
const cuerpoDeFalla = (f: Falla) => ({
  status: f.status,
  contentType: "application/problem+json",
  body: JSON.stringify({ ...f, requestId: "r-1" }),
});
/** Escucha E-26. `fallar` dice con qué falla cada petición (el número empieza en 1); sin eso, va al servidor. */
async function escucharE26(
  page: Page,
  fallar: (n: number) => Falla | undefined | Promise<Falla | undefined> = () => undefined,
): Promise<URLSearchParams[]> {
  const pedidos: URLSearchParams[] = [];
  await page.route(/\/api\/v1\/spaces\/[^/]+\/movements(\?|$)/, async (route) => {
    pedidos.push(new URL(route.request().url()).searchParams);
    const f = await fallar(pedidos.length);
    return f ? route.fulfill(cuerpoDeFalla(f)) : route.continue();
  });
  return pedidos;
}
const INTERNO: Falla = { status: 500, code: "internal" };

// ───────── 4 y 5. Navegación y lista ─────────
test("F6-03b 14 · «Cuentas» y «Movimientos» arriba en las dos pantallas, y la pestaña «Cuentas» activa también en el detalle", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const enlaces = principal(page).getByRole("navigation").getByRole("link");
  const pestana = page
    .locator('nav[aria-label="Principal"]:visible')
    .getByRole("link", { name: "Cuentas" });
  await abrir(page, "/cuentas");
  await expect(enlaces).toHaveText(["Cuentas", "Movimientos"]);
  await expect(enlaces.nth(0)).toHaveAttribute("aria-current", "page");
  await expect(enlaces.nth(1)).not.toHaveAttribute("aria-current");
  await expect(pestana).toHaveAttribute("aria-current", "page");

  await enlaces.nth(1).click();
  await expect(page).toHaveURL(`${BASE}${LISTA}`);
  await expect(h1(page, "Movimientos")).toBeVisible();
  await expect(enlaces).toHaveText(["Cuentas", "Movimientos"]);
  await expect(enlaces.nth(1)).toHaveAttribute("aria-current", "page");
  await expect(enlaces.nth(0)).not.toHaveAttribute("aria-current");
  await expect(pestana).toHaveAttribute("aria-current", "page");
  // El «+» sigue solo en las tres vistas.
  await expect(
    page.getByRole("link", { name: "Nuevo movimiento" }).filter({ visible: true }),
  ).toHaveCount(0);

  await fila(page, M().gasto).click();
  await expect(h1(page, "Gasto")).toBeVisible();
  await expect(pestana).toHaveAttribute("aria-current", "page");
  await contexto.close();
});

test("F6-03b 18 y 19 · un anulado sale por defecto, tachado y con la palabra; toda la fila es el enlace, con foco visible", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  await abrir(page, LISTA);
  await expect(page.getByTestId("grupo-dia").first().getByRole("heading")).toHaveText(
    `Hoy · ${fechaCorta(hoyBogota())}`,
  );
  const tachado = (id: string, parte: string) =>
    fila(page, id)
      .getByTestId(parte)
      .evaluate((e) => getComputedStyle(e).textDecorationLine);
  const anulada = fila(page, m.anulado);
  await expect(anulada).toContainText("Anulado");
  await expect(anulada.getByText("Anulado").locator("svg")).toBeVisible();
  await expect(fila(page, m.gasto)).not.toContainText("Anulado");
  for (const parte of ["fila-titulo", "fila-monto"]) {
    expect(await tachado(m.anulado, parte), parte).toBe("line-through");
    expect(await tachado(m.gasto, parte), parte).toBe("none");
  }
  await expect(fila(page, m.gasto).getByTestId("fila-titulo")).toHaveText("Mercado › Aseo");
  await expect(fila(page, m.gasto).getByTestId("fila-segunda")).toHaveText(
    "Nequi (Ana) · Jabón y papel",
  );
  await expect(fila(page, m.gasto).getByTestId("fila-monto")).toHaveText("−$ 45.000");
  await expect(fila(page, m.transferencia).getByTestId("fila-segunda")).toHaveText(
    "Nequi (Ana) → Nequi (Leo)",
  );

  // El enlace ocupa toda la fila, y se ve cuando tiene el foco.
  const anchos = await fila(page, m.gasto).evaluate((e) => ({
    enlace: e.getBoundingClientRect(),
    fila: e.closest("li")?.getBoundingClientRect(),
  }));
  expect(anchos.enlace.width).toBeCloseTo(anchos.fila?.width ?? 0, 0);
  // El <li> suma como mucho el borde que lo separa del siguiente.
  expect((anchos.fila?.height ?? 0) - anchos.enlace.height).toBeLessThanOrEqual(1);
  await filtrar(page).focus();
  await page.keyboard.press("Tab");
  await expect(filas(page).first()).toBeFocused();
  const borde = await filas(page)
    .first()
    .evaluate((e) => {
      const s = getComputedStyle(e);
      return { ancho: parseFloat(s.outlineWidth), estilo: s.outlineStyle };
    });
  expect(borde.ancho).toBeGreaterThanOrEqual(2);
  expect(borde.estilo).not.toBe("none");
  await contexto.close();
});

test("F6-03b 20 y 27 · salen 50 y «Cargar más» trae el resto sin repetidos, con el cursor y los mismos filtros", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  const pedidos = await escucharE26(page);
  await abrir(
    page,
    `${LISTA}?mes=${MES_DE_MUCHOS}&tipo=ingreso&tipo=ajuste&titular=${m.leoId}&cuenta=${m.muchos.id}&anulados=no`,
  );
  await expect(filas(page)).toHaveCount(50);
  expect(pedidos).toHaveLength(1);
  await page.getByRole("button", { name: "Cargar más" }).click();
  await expect(filas(page)).toHaveCount(CUANTOS);
  await expect(page.getByRole("button", { name: "Cargar más" })).toHaveCount(0);
  const destinos = await filas(page).evaluateAll((es) => es.map((e) => e.getAttribute("href")));
  expect(new Set(destinos).size).toBe(CUANTOS);
  // El día que quedó partido entre las dos páginas sigue siendo un solo grupo.
  await expect(page.getByTestId("grupo-dia")).toHaveCount(3);

  expect(pedidos).toHaveLength(2);
  const [primera, segunda] = pedidos;
  if (!primera || !segunda) throw new Error("faltan peticiones");
  expect(primera.has("cursor")).toBe(false);
  expect(segunda.get("cursor")).toBeTruthy();
  const sinCursor = new URLSearchParams(segunda);
  sinCursor.delete("cursor");
  expect(sinCursor.toString()).toBe(primera.toString());
  const pares = (p: [string, string][]) => p.map(([k, v]) => `${k}=${v}`).sort();
  expect(pares([...primera])).toEqual(
    pares([
      ["accountId", m.muchos.id],
      ["from", MES_DE_MUCHOS],
      ["to", MES_DE_MUCHOS],
      ["holder", m.leoId],
      ["includeVoided", "false"],
      ["kind", "income"],
      ["kind", "balance_adjustment"],
      ["kind", "closing_adjustment"],
      ["limit", "50"],
    ]),
  );
  await contexto.close();
});

test("F6-03b 21 y 22 (R) · si falla la primera, error y «Reintentar»; si falla la segunda, las 50 siguen y solo se repite esa", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  let soltar = () => {};
  const espera = new Promise<void>((r) => (soltar = r));
  const pedidos = await escucharE26(page, async (n) => {
    if (n === 1) await espera;
    return n === 1 || n === 3 ? INTERNO : undefined;
  });
  const esqueleto = page.getByTestId("esqueleto-movimientos");
  await page.goto(`${LISTA}?cuenta=${M().muchos.id}`);
  await expect(esqueleto).toHaveAttribute("role", "status");
  soltar();
  await expect(principal(page).getByText("No pudimos cargar los movimientos.")).toBeVisible();
  await expect(esqueleto).toHaveCount(0);
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(filas(page)).toHaveCount(50);

  await page.getByRole("button", { name: "Cargar más" }).click();
  const reintentar = page.getByRole("button", { name: "Reintentar" });
  await expect(reintentar).toBeVisible();
  await expect(filas(page)).toHaveCount(50);
  const error = principal(page).getByRole("alert");
  await expect(error).toBeVisible();
  const [ultima, caja] = [await filas(page).last().boundingBox(), await error.boundingBox()];
  if (!ultima || !caja) throw new Error("sin cajas");
  expect(caja.y).toBeGreaterThanOrEqual(ultima.y + ultima.height);
  expect(pedidos).toHaveLength(3);
  await reintentar.click();
  await expect(filas(page)).toHaveCount(CUANTOS);
  await expect(error).toHaveCount(0);
  expect(pedidos).toHaveLength(4);
  expect(pedidos[3]?.get("cursor")).toBeTruthy();
  expect(pedidos[3]?.toString()).toBe(pedidos[2]?.toString());
  await contexto.close();
});

test("F6-03b 23 · sin movimientos: un texto sin filtros, y otro con filtros que además los quita", async ({
  browser,
}) => {
  const { contexto, page } = await personaConEspacio(browser, "lis-sola", "Sola");
  await abrir(page, LISTA);
  await expect(principal(page).getByText("Aún no hay movimientos.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Quitar filtros" })).toHaveCount(0);
  await abrir(page, `${LISTA}?tipo=gasto&anulados=no`);
  await expect(principal(page).getByText("Ningún movimiento con estos filtros.")).toBeVisible();
  await expect(principal(page).getByText("Aún no hay movimientos.")).toHaveCount(0);
  await page.getByRole("button", { name: "Quitar filtros" }).click();
  await expect(page).toHaveURL(`${BASE}${LISTA}`);
  await expect(principal(page).getByText("Aún no hay movimientos.")).toBeVisible();
  await contexto.close();
});

// ───────── 6. Filtros ─────────
test("F6-03b 28, 29 y 30 · la hoja conserva los filtros, los aplica en una sola entrada del historial y cada uno sale como chip", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  const mes = hoyBogota().slice(0, 7);
  const antes = `${BASE}${LISTA}?tipo=gasto&anulados=no`;
  const tipo = (nombre: string) => hoja(page).getByRole("button", { name: nombre, exact: true });
  await abrir(page, antes);
  await expect(chips(page)).toHaveText(["Gasto", "Sin anulados"]);

  // 28: abrir no borra los filtros de la URL.
  await filtrar(page).click();
  await expect(hoja(page)).toBeVisible();
  await expect(page).toHaveURL(`${antes}&filtrar=1`);

  // 29: cerrar con el atrás, sin aplicar, no cambia nada; al abrirla de nuevo muestra los que están puestos.
  await tipo("Ingreso").click();
  await campo(page, "Categoría").selectOption(m.mercado.id);
  await page.goBack();
  await expect(hoja(page)).toHaveCount(0);
  await expect(page).toHaveURL(antes);
  await expect(chips(page)).toHaveText(["Gasto", "Sin anulados"]);
  await filtrar(page).click();
  await expect(tipo("Gasto")).toHaveAttribute("aria-pressed", "true");
  await expect(tipo("Sin anulados")).toHaveAttribute("aria-pressed", "true");
  await expect(tipo("Ingreso")).toHaveAttribute("aria-pressed", "false");
  await expect(campo(page, "Categoría")).toHaveValue("");
  await tipo("Ingreso").click();
  await hoja(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(hoja(page)).toHaveCount(0);
  await expect(page).toHaveURL(antes);

  // 28: aplicar cierra la hoja, y UN atrás vuelve a la lista como estaba.
  await filtrar(page).click();
  await hoja(page).getByRole("radio", { name: "Ana", exact: true }).check();
  await campo(page, "Cuenta").selectOption({ label: "Nequi (Ana)" });
  await campo(page, "Categoría").selectOption({ label: "Mercado" });
  await campo(page, "Subcategoría").selectOption({ label: "Aseo" });
  await campo(page, "Otro mes").selectOption(mes);
  await hoja(page).getByRole("button", { name: "Ver movimientos" }).click();
  await expect(hoja(page)).toHaveCount(0);
  const puestos = `${BASE}${LISTA}?mes=${mes}&tipo=gasto&titular=${m.anaId}&cuenta=${m.nequiAna.id}&categoria=${m.mercado.id}&subcategoria=${m.aseo.id}&anulados=no`;
  await expect(page).toHaveURL(puestos);
  await expect(filas(page)).toHaveCount(1);
  await expect(fila(page, m.gasto)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(antes);
  await expect(hoja(page)).toHaveCount(0);
  await expect(chips(page)).toHaveText(["Gasto", "Sin anulados"]);
  await page.goForward();
  await expect(page).toHaveURL(puestos);

  // 30: los nombres de los chips.
  const [anio, numero] = mes.split("-");
  const nombreMes =
    "Enero Febrero Marzo Abril Mayo Junio Julio Agosto Septiembre Octubre Noviembre Diciembre".split(
      " ",
    )[Number(numero) - 1];
  await expect(chips(page)).toHaveText([
    `${nombreMes} ${anio}`,
    "Gasto",
    "Ana",
    "Nequi (Ana)",
    "Mercado",
    "Aseo",
    "Sin anulados",
  ]);
  // Quitar la categoría quita la subcategoría y nada más, en una entrada nueva.
  await page.getByRole("button", { name: "Quitar filtro: Mercado", exact: true }).click();
  await expect(page).toHaveURL(
    `${BASE}${LISTA}?mes=${mes}&tipo=gasto&titular=${m.anaId}&cuenta=${m.nequiAna.id}&anulados=no`,
  );
  await expect(chips(page)).toHaveCount(5);
  await page.goBack();
  await expect(page).toHaveURL(puestos);
  await contexto.close();
});

test("F6-03b 31 y 44 · recargar conserva los filtros; abrir un movimiento y volver, también lo cargado; abierto directo, va a la lista", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page } = await como(browser);
  const m = M();
  const url = `${BASE}${LISTA}?cuenta=${m.muchos.id}`;
  const volver = page.getByRole("button", { name: "Volver", exact: true });
  await abrir(page, url);
  await page.reload();
  await expect(page).toHaveURL(url);
  await expect(chips(page)).toHaveText(["Muchos (Leo)"]);
  await page.getByRole("button", { name: "Cargar más" }).click();
  await expect(filas(page)).toHaveCount(CUANTOS);
  // Abrir y cerrar la hoja no confunde al «Volver» del detalle.
  await filtrar(page).click();
  await hoja(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(hoja(page)).toHaveCount(0);
  await expect(page).toHaveURL(url);
  await filas(page).last().click();
  await expect(h1(page, "Ingreso")).toBeVisible();
  // Al volver no se espera al servidor: lo cargado ya está ahí.
  let soltar = () => {};
  const espera = new Promise<void>((r) => (soltar = r));
  await escucharE26(page, async () => {
    await espera;
    return undefined;
  });
  await volver.click();
  await expect(page).toHaveURL(url);
  await expect(filas(page)).toHaveCount(CUANTOS);
  soltar();

  // 44: desde una cuenta, a la cuenta.
  await abrir(page, `/cuentas/${m.nequiAna.id}`);
  await fila(page, m.gasto).click();
  await expect(h1(page, "Gasto")).toBeVisible();
  await volver.click();
  await expect(page).toHaveURL(`${BASE}/cuentas/${m.nequiAna.id}`);
  // Abierto directo.
  await abrir(page, `${LISTA}/${m.gasto}`);
  await volver.click();
  await expect(page).toHaveURL(`${BASE}${LISTA}`);
  // Recargado después de llegar navegando desde una cuenta.
  await abrir(page, `/cuentas/${m.nequiAna.id}`);
  await fila(page, m.gasto).click();
  await expect(h1(page, "Gasto")).toBeVisible();
  await page.reload();
  await expect(h1(page, "Gasto")).toBeVisible();
  await volver.click();
  await expect(page).toHaveURL(`${BASE}${LISTA}`);
  await contexto.close();
});

test("F6-03b 32 · en la hoja, las cuentas con su titular, lo archivado aparte y la subcategoría solo con una categoría", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  await abrir(page, LISTA);
  await filtrar(page).click();
  const cuenta = campo(page, "Cuenta");
  const categoria = campo(page, "Categoría");
  const sub = campo(page, "Subcategoría");
  const archivadas = (lista: Locator) => lista.locator('optgroup[label="Archivadas"] > option');
  /** Las que no están en «Archivadas», sin la primera («Todas») ni la que crea la prueba del ajuste. */
  const activas = async (lista: Locator) =>
    (await lista.locator("> option").allTextContents())
      .slice(1)
      .filter((nombre) => !nombre.startsWith("Ajustada "))
      .sort();
  await expect(archivadas(cuenta)).toHaveText(["Vieja (Ana)"]);
  expect(await activas(cuenta)).toEqual([
    "Conjunta (Compartida)",
    "Muchos (Leo)",
    "Nequi (Ana)",
    "Nequi (Leo)",
    "Sin uso (Ana)",
  ]);
  await expect(archivadas(categoria)).toHaveText(["Mascota"]);
  expect(await activas(categoria)).toEqual(["Mercado", "Salidas"]);
  await expect(sub).toHaveCount(0);
  await categoria.selectOption(m.mercado.id);
  await expect(archivadas(sub)).toHaveText(["Jabones"]);
  expect(await activas(sub)).toEqual(["Aseo"]);
  await sub.selectOption(m.aseo.id);
  await categoria.selectOption(m.salidas.id);
  await categoria.selectOption(m.mercado.id);
  await expect(sub).toHaveValue("");
  await categoria.selectOption("");
  await expect(sub).toHaveCount(0);
  // 33: «Otro mes» llega hasta la apertura más antigua del espacio.
  await expect(campo(page, "Otro mes").locator("option").last()).toHaveAttribute(
    "value",
    APERTURA.slice(0, 7),
  );
  await contexto.close();
});

test("F6-03b 34 (R) · si fallan las cuentas o las categorías, la lista sigue; la hoja lo dice y los chips van sin nombre", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  let caidas = true;
  await page.route(/\/api\/v1\/spaces\/[^/]+\/(accounts|categories)$/, (route) =>
    caidas ? route.fulfill(cuerpoDeFalla(INTERNO)) : route.continue(),
  );
  const busqueda = `titular=${m.anaId}&cuenta=${m.nequiAna.id}&categoria=${m.mercado.id}`;
  await abrir(page, `${LISTA}?${busqueda}`);
  await expect(filas(page)).toHaveCount(1);
  await expect(chips(page)).toHaveText(["Titular", "Cuenta", "Categoría"]);
  await filtrar(page).click();
  await expect(hoja(page).getByRole("alert")).toHaveCount(2);
  const reintentar = hoja(page).getByRole("button", { name: "Reintentar" });
  await expect(reintentar).toHaveCount(2);
  for (const nombre of ["Cuenta", "Categoría", "Otro mes"]) {
    await expect(campo(page, nombre)).toHaveCount(0);
  }
  // Lo que no depende de ellas se puede aplicar sin perder lo que no se ve.
  await hoja(page).getByRole("button", { name: "Gasto", exact: true }).click();
  await hoja(page).getByRole("button", { name: "Ver movimientos" }).click();
  await expect(page).toHaveURL(`${BASE}${LISTA}?tipo=gasto&${busqueda}`);
  await expect(filas(page)).toHaveCount(1);

  await filtrar(page).click();
  await expect(reintentar).toHaveCount(2);
  caidas = false;
  await reintentar.first().click();
  await expect(campo(page, "Cuenta")).toHaveValue(m.nequiAna.id);
  await expect(reintentar).toHaveCount(1);
  await reintentar.click();
  await expect(campo(page, "Categoría")).toHaveValue(m.mercado.id);
  await expect(hoja(page).getByRole("alert")).toHaveCount(0);
  await page.goBack();
  await expect(chips(page)).toHaveText(["Gasto", "Ana", "Nequi (Ana)", "Mercado"]);
  await contexto.close();
});

// ───────── 7. Detalle de la cuenta ─────────
test("F6-03b 35, 36 y 38 · la cuenta dice con cuánto abrió y sus últimos movimientos, y un ajuste aparece sin recargar", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page } = await como(browser);
  const m = M();
  const bloque = page.getByRole("region", { name: "Últimos movimientos" });
  const todos = bloque.getByRole("link", { name: "Ver todos los de esta cuenta" });
  const vacio = bloque.getByText("Aún no hay movimientos en esta cuenta.");
  const parte = (id: string, cual: string) => fila(page, id).getByTestId(cual);

  await abrir(page, `/cuentas/${m.conjunta.id}`);
  await expect(page.getByTestId("subtitulo")).toHaveText(
    "Compartida · Ahorros · desde 01/11/2026 con −$ 20.000",
  );
  await abrir(page, `/cuentas/${m.nequiAna.id}`);
  await expect(page.getByTestId("subtitulo")).toHaveText(
    "Ana · Ahorros · desde 01/11/2026 con $ 500.000",
  );
  await expect(
    bloque.getByRole("heading", { level: 2, name: "Últimos movimientos" }),
  ).toBeVisible();
  await expect(parte(m.gasto, "fila-segunda")).toHaveText(
    `${fechaCorta(hoyBogota())} · Jabón y papel`,
  );
  await expect(parte(m.transferencia, "fila-titulo")).toHaveText("Transferencia a Nequi (Leo)");
  await expect(parte(m.transferencia, "fila-monto")).toHaveText("−$ 30.000");
  await abrir(page, `/cuentas/${m.nequiLeo.id}`);
  await expect(parte(m.transferencia, "fila-titulo")).toHaveText("Transferencia desde Nequi (Ana)");
  await expect(parte(m.transferencia, "fila-monto")).toHaveText("+$ 30.000");

  // 36: hasta 10, y el enlace a la lista filtrada.
  await abrir(page, `/cuentas/${m.muchos.id}`);
  await expect(filas(page)).toHaveCount(10);
  await todos.click();
  await expect(page).toHaveURL(`${BASE}${LISTA}?cuenta=${m.muchos.id}`);
  await expect(chips(page)).toHaveText(["Muchos (Leo)"]);
  // También en una archivada.
  await abrir(page, `/cuentas/${m.vieja.id}`);
  await expect(principal(page).getByText("Archivada", { exact: true })).toBeVisible();
  await expect(filas(page)).toHaveCount(2);
  await expect(todos).toBeVisible();
  // Vacío, sin enlace.
  await abrir(page, `/cuentas/${m.vacia.id}`);
  await expect(vacio).toBeVisible();
  await expect(todos).toHaveCount(0);

  // 38, en una cuenta propia de esta prueba.
  const c = await cuentaPorApi(page, m.spaceId, m.anaId, {
    name: `Ajustada ${randomUUID().slice(0, 6)}`,
    openedOn: APERTURA,
  });
  await abrir(page, `/cuentas/${c.id}`);
  await expect(vacio).toBeVisible();
  await page.getByRole("button", { name: "Ajustar al banco" }).click();
  await hoja(page).getByLabel("Saldo en el banco").fill("12.000");
  await hoja(page).getByRole("button", { name: "Ajustar", exact: true }).click();
  await expect(page.getByText("Saldo ajustado.")).toBeVisible();
  await expect(filas(page)).toHaveCount(1);
  await expect(filas(page).getByTestId("fila-titulo")).toHaveText("Ajuste de saldo");
  await expect(filas(page).getByTestId("fila-monto")).toHaveText("+$ 12.000");
  await contexto.close();
});

test("F6-03b 39 (R) · si falla el bloque de movimientos, la cuenta sigue y el error sale solo ahí", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  let caida = true;
  const pedidos = await escucharE26(page, () => (caida ? INTERNO : undefined));
  await abrir(page, `/cuentas/${m.nequiAna.id}`);
  const bloque = page.getByRole("region", { name: "Últimos movimientos" });
  await expect(bloque.getByText("No pudimos cargar los movimientos.")).toBeVisible();
  await expect(principal(page).getByRole("alert")).toHaveCount(1);
  await expect(page.getByTestId("saldo-cuenta")).toBeVisible();
  await expect(page.getByRole("button", { name: "Ajustar al banco" })).toBeEnabled();
  expect(Object.fromEntries(pedidos[0] ?? [])).toEqual({ accountId: m.nequiAna.id, limit: "10" });
  caida = false;
  await bloque.getByRole("button", { name: "Reintentar" }).click();
  await expect(fila(page, m.gasto)).toBeVisible();
  await expect(principal(page).getByRole("alert")).toHaveCount(0);
  await contexto.close();
});

// ───────── 8. Detalle del movimiento ─────────
test("F6-03b 40, 41 y 42 · el detalle de cada tipo, y uno anulado; «Anular movimiento» en los activos y «Editar» en los que se editan", async ({
  browser,
}) => {
  const { contexto, page } = await como(browser);
  const m = M();
  const hoy = fechaCorta(hoyBogota());
  const anulado = principal(page)
    .getByRole("status")
    .filter({ hasText: "Anulado. No cuenta en saldos ni en el plan." });
  const ver = async (
    id: string,
    titulo: string,
    monto: string,
    campos: [string, string][],
    anulable = true,
  ) => {
    await abrir(page, `${LISTA}/${id}`);
    await expect(h1(page, titulo)).toBeVisible();
    await expect(page.getByTestId("monto-movimiento")).toHaveText(monto);
    await expect(principal(page).locator("dt")).toHaveText(campos.map(([e]) => e));
    await expect(principal(page).locator("dd")).toHaveText(campos.map(([, v]) => v));
    // F6-03c c22: lo activo se edita, menos un ajuste.
    const editable = anulable && titulo !== "Ajuste de saldo";
    await expect(principal(page).getByRole("link", { name: "Editar", exact: true })).toHaveCount(
      editable ? 1 : 0,
    );
    // F6-03c c1: lo activo se puede anular; lo anulado, no.
    await expect(principal(page).getByRole("button", { name: "Anular movimiento" })).toHaveCount(
      anulable ? 1 : 0,
    );
  };
  await ver(m.gasto, "Gasto", "−$ 45.000", [
    ["Categoría", "Mercado › Aseo"],
    ["Cuenta", "Nequi (Ana)"],
    ["Fecha", hoy],
    ["Nota", "Jabón y papel"],
    ["Registrado por", "Ana"],
  ]);
  await expect(anulado).toHaveCount(0);
  await ver(m.transferencia, "Transferencia", "$ 30.000", [
    ["Desde", "Nequi (Ana)"],
    ["Hacia", "Nequi (Leo)"],
    ["Fecha", hoy],
    ["Registrado por", "Ana"],
  ]);
  const enConjunta: [string, string][] = [
    ["Cuenta", "Conjunta (Compartida)"],
    ["Fecha", hoy],
    ["Registrado por", "Ana"],
  ];
  await ver(m.ajuste, "Ajuste de saldo", "−$ 10.000", enConjunta);
  await ver(m.ingreso, "Ingreso", "+$ 80.000", enConjunta);
  await ver(
    m.anulado,
    "Gasto",
    "−$ 7.000",
    [
      ["Categoría", "Salidas"],
      ["Cuenta", "Nequi (Ana)"],
      ["Fecha", hoy],
      ["Registrado por", "Ana"],
    ],
    false,
  );
  await expect(anulado).toBeVisible();
  await expect(anulado.locator("svg")).toBeVisible();
  await contexto.close();
});

test("F6-03b 43 · inexistente, de otro espacio o mal formado: «Este movimiento no existe.»; el 404 gana a la caché", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page } = await como(browser);
  const m = M();
  const noExiste = principal(page).getByText("Este movimiento no existe.");
  const otra = await personaConEspacio(browser, "lis-otra", "Otra");
  const suya = await cuentaPorApi(otra.page, otra.spaceId, otra.profileId);
  const ajeno = await movimientoPorApi(otra.page, otra.spaceId, {
    kind: "income",
    amount: "1.00",
    accountId: suya.id,
  });
  await otra.contexto.close();
  for (const id of [randomUUID(), ajeno.id, "abc"]) {
    await abrir(page, `${LISTA}/${id}`);
    await expect(noExiste, id).toBeVisible();
  }
  await principal(page).getByRole("link", { name: "Ver movimientos" }).click();
  await expect(page).toHaveURL(`${BASE}${LISTA}`);

  // Con el movimiento ya en memoria: un fallo pasajero no lo tapa y un 404 sí.
  let falla: Falla | undefined;
  await page.route(`**/movements/${m.gasto}`, (route) =>
    falla ? route.fulfill(cuerpoDeFalla(falla)) : route.continue(),
  );
  const abrirDesdeLaLista = async () => {
    const respuesta = page.waitForResponse((r) => r.url().endsWith(`/movements/${m.gasto}`));
    await fila(page, m.gasto).click();
    await (await respuesta).finished();
  };
  const monto = page.getByTestId("monto-movimiento");
  await abrirDesdeLaLista();
  await expect(monto).toHaveText("−$ 45.000");
  await page.goBack();
  falla = INTERNO;
  await abrirDesdeLaLista();
  // El monto ya estaba en pantalla: se mira después de que React pudo pintar el error.
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  await expect(noExiste).toHaveCount(0);
  await expect(monto).toHaveText("−$ 45.000");
  await page.goBack();
  falla = { status: 404, code: "not_found" };
  await abrirDesdeLaLista();
  await expect(noExiste).toBeVisible();
  await expect(monto).toHaveCount(0);
  await contexto.close();
});

// ───────── 9. Teclado ─────────
test("F6-03b 47 · solo con el teclado: filtrar, quitar un chip, cargar más y abrir un movimiento", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page } = await como(browser);
  const m = M();
  /** Tab hasta llegar; falla si no se llega. */
  const irA = async (destino: Locator) => {
    for (let i = 0; i < 80; i++) {
      if (await destino.evaluate((e) => e === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    throw new Error("el teclado no llegó");
  };
  await abrir(page, LISTA);
  await expect(filas(page)).toHaveCount(50);

  // Filtrar: tipo «Ingreso» y la cuenta «Muchos».
  await irA(filtrar(page));
  await page.keyboard.press("Enter");
  await expect(campo(page, "Cuenta")).toBeVisible();
  await irA(hoja(page).getByRole("button", { name: "Ingreso", exact: true }));
  await page.keyboard.press("Space");
  await irA(campo(page, "Cuenta"));
  await page.keyboard.type("Muchos");
  await expect(campo(page, "Cuenta")).toHaveValue(m.muchos.id);
  await irA(hoja(page).getByRole("button", { name: "Ver movimientos" }));
  await page.keyboard.press("Enter");
  await expect(hoja(page)).toHaveCount(0);
  await expect(chips(page)).toHaveText(["Ingreso", "Muchos (Leo)"]);

  // Quitar un chip: el foco no se pierde, queda en «Filtrar».
  await irA(page.getByRole("button", { name: "Quitar filtro: Ingreso", exact: true }));
  await page.keyboard.press("Enter");
  await expect(chips(page)).toHaveText(["Muchos (Leo)"]);
  await expect(filtrar(page)).toBeFocused();

  // Cargar más: el foco pasa a la primera fila nueva.
  await expect(filas(page)).toHaveCount(50);
  await irA(page.getByRole("button", { name: "Cargar más" }));
  await page.keyboard.press("Enter");
  await expect(filas(page)).toHaveCount(CUANTOS);
  await expect(filas(page).nth(50)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(h1(page, "Ingreso")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${LISTA}/[0-9a-f-]{36}$`));
  await contexto.close();
});
