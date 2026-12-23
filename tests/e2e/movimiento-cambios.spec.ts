/**
 * E2E · Anular (F6-03c PR 1; casos 1, 3, 6, 7, 9, 12 a 17 y 19) y editar un movimiento (PR 2; casos 22 a 26, 28, 30, 31,
 * 33, 35 a 43 y 45). El 18 y el 44 están en `textos-largos.spec.ts`.
 *
 * Contra la app y el Supabase LOCAL con Mailpit, con personas propias. Un solo `beforeAll` arma lo que solo se LEE; cada
 * prueba que cambia uno crea su movimiento por la API. Las (R) simulan solo la respuesta que hace falta con `page.route`.
 * Sin `describe.serial`, sin pausas fijas y sin depender de otro archivo. El pool `dueno` NO se cierra aquí.
 */
import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Locator, type Page, type Route } from "@playwright/test";
import { abrir, BASE, reiniciarContadorIp } from "./_ayudantes";
import {
  anularPorApi,
  archivarCategoriaPorApi,
  archivarPorApi,
  archivarSubcategoriaPorApi,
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
} from "./_personas";

const LISTA = "/cuentas/movimientos";
const APERTURA = "2026-11-01";
const ANULADO = "Anulado. No cuenta en saldos ni en el plan.";
const SESION_TERMINO =
  "Tu sesión terminó. Revisa el movimiento: puede que el cambio no se haya guardado.";

// ───────── Mundo compartido (solo lectura): Ana (dueña) y Leo (colaborador) ─────────
type Mundo = {
  ana: Persona;
  leo: Persona;
  spaceId: string;
  anaId: string;
  leoId: string;
  nequiAna: CuentaApi;
  nequiLeo: CuentaApi;
  mercado: CategoriaApi;
  ropa: CategoriaApi;
  vieja: CuentaApi;
  activos: {
    gasto: string;
    ingreso: string;
    reembolso: string;
    transferencia: string;
    ajuste: string;
  };
  anulado: string;
  deRopa: string;
  deViejaIngreso: string;
  deViejaTransferencia: string;
};
let mundo: Mundo | undefined;
const M = (): Mundo => {
  if (!mundo) throw new Error("falta el mundo");
  return mundo;
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const a = await personaConEspacio(browser, "cam-ana", "Ana");
  const leo = await persona(browser, "cam-leo", "Leo");
  const l = await sumarColaborador(browser, a.page, a.spaceId, leo);
  const leoId = await perfilId(l.page);
  await l.contexto.close();
  const { page, spaceId, profileId: anaId } = a;
  const deLeo = { kind: "member", profileId: leoId } as const;
  const cuenta = (
    name: string,
    openingBalance = "500000.00",
    holder: { kind: "member"; profileId: string } = { kind: "member", profileId: anaId },
  ) => cuentaPorApi(page, spaceId, anaId, { name, openedOn: APERTURA, openingBalance, holder });
  const nequiAna = await cuenta("Nequi");
  const nequiLeo = await cuenta("Nequi", "500000.00", deLeo);
  const paraAjuste = await cuenta("Ajustable", "60000.00");
  const vieja = await cuenta("Vieja", "0.00");
  const mercado = await categoriaPorApi(page, spaceId, "Mercado", "needs");
  const ropa = await categoriaPorApi(page, spaceId, "Ropa", "wants");
  const mover = (cuerpo: Record<string, unknown>) => movimientoPorApi(page, spaceId, cuerpo);

  const gasto = await mover({
    kind: "expense",
    amount: "45000.00",
    accountId: nequiAna.id,
    categoryId: mercado.id,
  });
  const ingreso = await mover({ kind: "income", amount: "80000.00", accountId: nequiAna.id });
  const reembolso = await mover({
    kind: "refund",
    amount: "5000.00",
    accountId: nequiAna.id,
    categoryId: mercado.id,
  });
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
    categoryId: mercado.id,
  });
  await anularPorApi(page, spaceId, anulado);
  const e25 = await page.request.post(
    `/api/v1/spaces/${spaceId}/accounts/${paraAjuste.id}/balance-adjustments`,
    {
      headers: { Origin: BASE },
      data: { targetBalance: "50000.00", expectedBalance: "60000.00" },
    },
  );
  expect(e25.status()).toBe(201);
  const e26 = await page.request.get(
    `/api/v1/spaces/${spaceId}/movements?kind=balance_adjustment&accountId=${paraAjuste.id}`,
  );
  const ajuste = ((await e26.json()) as { items: { id: string }[] }).items[0];
  if (!ajuste) throw new Error("falta el ajuste");

  // Solo lectura por categoría archivada: un gasto de «Ropa» y después «Ropa» archivada.
  // Una categoría solo se archiva con 0 disponible: se le asigna lo mismo que se gasta.
  const e42 = await page.request.put(
    `/api/v1/spaces/${spaceId}/plan/${hoyBogota().slice(0, 7)}/allocations/${ropa.id}`,
    { headers: { Origin: BASE }, data: { amount: "20000.00", version: null } },
  );
  expect(e42.status()).toBe(200);
  const deRopa = await mover({
    kind: "expense",
    amount: "20000.00",
    accountId: nequiAna.id,
    categoryId: ropa.id,
  });
  await archivarCategoriaPorApi(page, spaceId, ropa);
  // Solo lectura por cuenta archivada: un ingreso y una transferencia que la deja en cero.
  const deViejaIngreso = await mover({ kind: "income", amount: "1000.00", accountId: vieja.id });
  const deViejaTransferencia = await mover({
    kind: "transfer",
    amount: "1000.00",
    fromAccountId: vieja.id,
    toAccountId: nequiAna.id,
  });
  await archivarPorApi(page, spaceId, vieja);

  mundo = {
    ana: a.persona,
    leo,
    spaceId,
    anaId,
    leoId,
    nequiAna,
    nequiLeo,
    mercado,
    ropa,
    vieja,
    activos: {
      gasto: gasto.id,
      ingreso: ingreso.id,
      reembolso: reembolso.id,
      transferencia: transferencia.id,
      ajuste: ajuste.id,
    },
    anulado: anulado.id,
    deRopa: deRopa.id,
    deViejaIngreso: deViejaIngreso.id,
    deViejaTransferencia: deViejaTransferencia.id,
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
const comoLeo = (browser: Browser) => conSesion(browser, M().leo);
const principal = (page: Page) => page.getByRole("main");
const h1 = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const fila = (page: Page, id: string) => page.locator(`a[href="${LISTA}/${id}"]`);
const botonAnular = (page: Page) => page.getByRole("button", { name: "Anular movimiento" });
const dialogo = (page: Page) => page.getByRole("alertdialog");
const confirmar = (page: Page) =>
  dialogo(page).getByRole("button", { name: "Anular", exact: true });
const estados = (page: Page, texto: string | RegExp) =>
  principal(page).getByRole("status").filter({ hasText: texto });
/** Los avisos viven encima de `main`, dentro de la página. */
const avisos = (page: Page, texto: string | RegExp) =>
  page.getByRole("status").filter({ hasText: texto });
const anuladoEnPantalla = (page: Page) => estados(page, ANULADO);

const E31 = /\/movements\/[^/]+\/void$/;
const E27 = (id: string) => new RegExp(`/movements/${id}$`);
type Falla = { status: number; code: string };
const cuerpoDeFalla = (f: Falla) => ({
  status: f.status,
  contentType: "application/problem+json",
  body: JSON.stringify({ ...f, requestId: "r-1" }),
});
const INTERNO: Falla = { status: 500, code: "internal" };
const NO_AUTENTICADO: Falla = { status: 401, code: "unauthenticated" };

/** Cuenta las peticiones que cumplen `patron` y el método; también las que se cortan. */
function contar(page: Page, patron: RegExp, metodo: string): { n: () => number } {
  let n = 0;
  page.on("request", (r) => {
    if (r.method() === metodo && patron.test(new URL(r.url()).pathname)) n++;
  });
  return { n: () => n };
}

/** Un gasto de 45.000 en una cuenta nueva de esta prueba, que abre con 100.000. */
async function gastoNuevo(page: Page, monto = "45000.00", abre = "100000.00") {
  const m = M();
  const cuenta = await cuentaPorApi(page, m.spaceId, m.anaId, {
    name: `C${randomUUID().slice(0, 6)}`,
    openedOn: APERTURA,
    openingBalance: abre,
  });
  const movimiento = await movimientoPorApi(page, m.spaceId, {
    kind: "expense",
    amount: monto,
    accountId: cuenta.id,
    categoryId: m.mercado.id,
  });
  return { cuenta, movimiento };
}

/**
 * Detiene E-31 hasta `liberar()`; entonces `alLiberar` decide qué pasa con esa petición. `enCamino` se cumple cuando la
 * petición ya salió del navegador.
 */
async function retenerE31(page: Page, alLiberar: (route: Route) => Promise<void>) {
  let liberar!: () => void;
  let llego!: () => void;
  const puerta = new Promise<void>((r) => (liberar = r));
  const enCamino = new Promise<void>((r) => (llego = r));
  await page.route(E31, async (route) => {
    llego();
    await puerta;
    await alLiberar(route);
  });
  return { liberar, enCamino };
}

// ───────── 1. Detalle ─────────
test("F6-03c 1 y 3 · «Anular movimiento» en lo activo (también si lo registró el otro) y no en lo anulado ni en solo lectura", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const m = M();
  const { contexto, page } = await como(browser);
  for (const id of Object.values(m.activos)) {
    await abrir(page, `${LISTA}/${id}`);
    await expect(botonAnular(page), id).toBeVisible();
    await expect(estados(page, "Solo lectura")).toHaveCount(0);
  }
  await abrir(page, `${LISTA}/${m.anulado}`);
  await expect(anuladoEnPantalla(page)).toBeVisible();
  await expect(botonAnular(page)).toHaveCount(0);

  // El otro miembro: lo registró Ana, lo ve Leo.
  const leo = await comoLeo(browser);
  await abrir(leo.page, `${LISTA}/${m.activos.gasto}`);
  await expect(botonAnular(leo.page)).toBeVisible();
  await leo.contexto.close();

  // c3: cada motivo con su texto, su icono y su enlace, sin «Anular movimiento».
  const soloLectura = async (
    id: string,
    texto: string,
    enlace: { texto: string; href: string },
  ) => {
    await abrir(page, `${LISTA}/${id}`);
    const caja = estados(page, "Solo lectura");
    await expect(caja).toHaveText(new RegExp(`^${texto}`));
    await expect(caja.locator("svg").first()).toBeVisible();
    const a = caja.getByRole("link", { name: enlace.texto, exact: true });
    await expect(a).toHaveAttribute("href", enlace.href);
    await expect(botonAnular(page)).toHaveCount(0);
  };
  await soloLectura(
    m.deRopa,
    "Solo lectura: la categoría «Ropa» está archivada. Desarchívala para editar o anular.",
    { texto: "Ver la categoría", href: `/plan/categorias/${m.ropa.id}` },
  );
  await soloLectura(
    m.deViejaIngreso,
    "Solo lectura: la cuenta «Vieja \\(Ana\\)» está archivada. Desarchívala para editar o anular.",
    { texto: "Ver la cuenta", href: `/cuentas/${m.vieja.id}` },
  );
  await soloLectura(
    m.deViejaTransferencia,
    "Solo lectura: una de las dos cuentas está archivada. Desarchívala para editar o anular.",
    { texto: "Ver las cuentas", href: "/cuentas" },
  );
  await contexto.close();
});

// ───────── 2 y 3. Diálogo y resultado ─────────
test("F6-03c 6, 7 y 9 · el diálogo, un solo envío aunque se active dos veces, y el resultado sin recargar", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const m = M();
  const { contexto, page } = await como(browser);
  const { cuenta, movimiento } = await gastoNuevo(page);
  const envios = contar(page, E31, "POST");
  const lecturas = contar(page, E27(movimiento.id), "GET");
  const { liberar, enCamino } = await retenerE31(page, (route) => route.continue());

  // Se llega navegando dentro de la app: así las listas y la cuenta quedan en memoria.
  await abrir(page, "/cuentas");
  await page.evaluate(() => ((window as unknown as { __marca: number }).__marca = 1));
  const deCuenta = page.locator(`a[href="/cuentas/${cuenta.id}"]`);
  await expect(deCuenta).toContainText("$ 55.000");
  await deCuenta.click();
  await fila(page, movimiento.id).click();
  await expect(h1(page, "Gasto")).toBeVisible();

  // c6: «Cancelar» cierra sin enviar nada.
  await botonAnular(page).click();
  await expect(dialogo(page)).toContainText("¿Anular este gasto de $ 45.000?");
  await expect(dialogo(page)).toContainText("Dejará de contar en ");
  await expect(dialogo(page)).toContainText(" y en Mercado.");
  await expect(dialogo(page)).toContainText(
    "Es definitivo: para recuperarlo tendrás que registrarlo de nuevo.",
  );
  await dialogo(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(dialogo(page)).toHaveCount(0);
  expect(envios.n()).toBe(0);

  // c6: dos activaciones en el mismo instante son UNA petición; mientras envía, todo inactivo y el diálogo no se cierra.
  await botonAnular(page).click();
  await confirmar(page).evaluate((b) => {
    (b as HTMLButtonElement).click();
    (b as HTMLButtonElement).click();
  });
  await enCamino;
  await expect(dialogo(page).getByRole("button", { name: "Anulando…" })).toBeDisabled();
  await expect(dialogo(page).getByRole("button", { name: "Cancelar" })).toBeDisabled();
  // Escape: con el envío en vuelo, el diálogo no se cierra.
  await dialogo(page).focus();
  await page.keyboard.press("Escape");
  await expect(dialogo(page)).toBeVisible();
  await expect(dialogo(page).getByText("Anulando…")).toBeVisible();
  const antes = lecturas.n();
  liberar();

  // c7: el diálogo se cierra, el detalle y el aviso lo dicen, y lo demás se actualizó sin recargar.
  await expect(dialogo(page)).toHaveCount(0);
  expect(envios.n()).toBe(1);
  await expect(anuladoEnPantalla(page)).toBeVisible();
  await expect(avisos(page, /^Anulado · Mercado/)).toBeVisible();
  await expect(botonAnular(page)).toHaveCount(0);
  // Lo que está a la vista se vuelve a pedir ya (se invalida todo el espacio).
  await expect.poll(lecturas.n).toBeGreaterThan(antes);
  await page.goBack();
  await expect(page).toHaveURL(`${BASE}/cuentas/${cuenta.id}`);
  await page.goBack();
  await expect(page).toHaveURL(`${BASE}/cuentas`);
  await expect(deCuenta).toContainText("$ 100.000");
  await principal(page).getByRole("link", { name: "Movimientos" }).click();
  await expect(fila(page, movimiento.id)).toContainText("Anulado");
  expect(await page.evaluate(() => (window as unknown as { __marca?: number }).__marca)).toBe(1);

  // c9: un ingreso que ya está asignado a una categoría se puede anular (200): el cliente no lo bloquea.
  const periodo = hoyBogota().slice(0, 7);
  const ingreso = await movimientoPorApi(page, m.spaceId, {
    kind: "income",
    amount: "80000.00",
    accountId: cuenta.id,
  });
  const e42 = await page.request.put(
    `/api/v1/spaces/${m.spaceId}/plan/${periodo}/allocations/${m.mercado.id}`,
    { headers: { Origin: BASE }, data: { amount: "80000.00", version: null } },
  );
  expect(e42.status()).toBe(200);
  await page.unroute(E31);
  await abrir(page, `${LISTA}/${ingreso.id}`);
  await botonAnular(page).click();
  await expect(dialogo(page)).toContainText("¿Anular este ingreso de $ 80.000?");
  const respuesta = page.waitForResponse((r) => E31.test(new URL(r.url()).pathname));
  await confirmar(page).click();
  expect((await respuesta).status()).toBe(200);
  await expect(avisos(page, "Anulado · Ingreso de $ 80.000")).toBeVisible();
  await contexto.close();
});

// ───────── Lo que pasa cuando otra persona o la red se meten ─────────
test("F6-03c 12, 13 y 14 · respuesta perdida, el otro lo editó o el otro ya lo anuló", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const m = M();
  const { contexto, page } = await como(browser);
  const leo = await comoLeo(browser);

  // c12: el servidor anula pero la respuesta se pierde: termina como anulado, sin pedir nada a la persona.
  {
    const { movimiento } = await gastoNuevo(page);
    const envios = contar(page, E31, "POST");
    await page.route(E31, async (route) => {
      await route.fetch();
      await route.abort();
    });
    await abrir(page, `${LISTA}/${movimiento.id}`);
    await botonAnular(page).click();
    await confirmar(page).click();
    await expect(anuladoEnPantalla(page)).toBeVisible();
    await expect(avisos(page, "Anulado · Gasto de $ 45.000")).toBeVisible();
    await expect(dialogo(page)).toHaveCount(0);
    await expect(principal(page).getByText("No sabemos si se anuló.")).toHaveCount(0);
    expect(envios.n()).toBe(1);
    await page.unroute(E31);
  }

  // c13: el otro miembro lo editó antes de confirmar: se muestran los datos de ahora y NO se reenvía solo.
  {
    const { movimiento } = await gastoNuevo(page);
    const envios = contar(page, E31, "POST");
    await abrir(page, `${LISTA}/${movimiento.id}`);
    await botonAnular(page).click();
    await expect(dialogo(page)).toContainText("$ 45.000");
    const e30 = await leo.page.request.patch(
      `/api/v1/spaces/${m.spaceId}/movements/${movimiento.id}`,
      { headers: { Origin: BASE }, data: { version: movimiento.version, amount: "50000.00" } },
    );
    expect(e30.status()).toBe(200);
    await confirmar(page).click();
    await expect(dialogo(page)).toHaveCount(0);
    await expect(
      principal(page).getByText(
        "Este movimiento cambió. Revisa los datos de ahora y vuelve a intentarlo.",
      ),
    ).toBeVisible();
    await expect(page.getByTestId("monto-movimiento")).toHaveText("−$ 50.000");
    expect(envios.n()).toBe(1);
    // Volver a anular funciona, con la versión de ahora.
    await botonAnular(page).click();
    await expect(dialogo(page)).toContainText("¿Anular este gasto de $ 50.000?");
    await confirmar(page).click();
    await expect(anuladoEnPantalla(page)).toBeVisible();
    expect(envios.n()).toBe(2);
  }

  // c14: el otro miembro ya lo anuló: termina como anulado.
  {
    const { movimiento } = await gastoNuevo(page);
    const envios = contar(page, E31, "POST");
    await abrir(page, `${LISTA}/${movimiento.id}`);
    await botonAnular(page).click();
    await anularPorApi(leo.page, m.spaceId, movimiento);
    await confirmar(page).click();
    await expect(dialogo(page)).toHaveCount(0);
    await expect(anuladoEnPantalla(page)).toBeVisible();
    await expect(avisos(page, "Anulado · Gasto de $ 45.000")).toBeVisible();
    expect(envios.n()).toBe(1);
  }
  await leo.contexto.close();
  await contexto.close();
});

test("F6-03c 15 (R) · sin respuesta y sin poder releer: «Comprobar» solo pide E-27, y al salir no quedan los datos de antes", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { contexto, page } = await como(browser);
  const { movimiento } = await gastoNuevo(page);
  const envios = contar(page, E31, "POST");
  const lecturas = contar(page, E27(movimiento.id), "GET");
  let caido27 = false;
  let caido26 = false;
  await page.route(E27(movimiento.id), (route) =>
    caido27 && route.request().method() === "GET"
      ? route.fulfill(cuerpoDeFalla(INTERNO))
      : route.continue(),
  );
  await page.route(/\/api\/v1\/spaces\/[^/]+\/movements(\?|$)/, (route) =>
    caido26 ? route.fulfill(cuerpoDeFalla(INTERNO)) : route.continue(),
  );
  await page.route(E31, (route) => route.abort());

  await abrir(page, LISTA);
  await fila(page, movimiento.id).click();
  await expect(h1(page, "Gasto")).toBeVisible();
  await botonAnular(page).click();
  caido27 = true;
  await confirmar(page).click();
  const aviso = principal(page).getByText("No sabemos si se anuló.");
  await expect(aviso).toBeVisible();
  await expect(dialogo(page)).toHaveCount(0);
  const comprobar = principal(page).getByRole("button", { name: "Comprobar", exact: true });
  await expect(comprobar).toBeVisible();
  await expect(botonAnular(page)).toHaveCount(0);

  // «Comprobar» solo pide E-27: sigue sin saberse y no se envió otro E-31.
  const antes = lecturas.n();
  await comprobar.click();
  await expect.poll(lecturas.n).toBeGreaterThan(antes);
  await expect(aviso).toBeVisible();
  await expect(comprobar).toBeVisible();
  expect(envios.n()).toBe(1);

  // Al salir y volver con E-27 caída, sale el error y no los datos de antes; las listas tampoco (F6-03b 49).
  caido26 = true;
  await page.getByRole("button", { name: "Volver" }).click();
  await expect(page).toHaveURL(`${BASE}${LISTA}`);
  await expect(principal(page).getByText("No pudimos cargar los movimientos.")).toBeVisible();
  await expect(fila(page, movimiento.id)).toHaveCount(0);
  caido26 = false;
  await principal(page).getByRole("button", { name: "Reintentar" }).click();
  await fila(page, movimiento.id).click();
  await expect(principal(page).getByRole("button", { name: "Reintentar" })).toBeVisible();
  await expect(page.getByTestId("monto-movimiento")).toHaveCount(0);
  await expect(botonAnular(page)).toHaveCount(0);
  await contexto.close();
});

test("F6-03c 16 · salir con el atrás mientras envía: se anuló, no se sabe o no se anuló", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { contexto, page } = await como(browser);
  let caido27 = false;
  const aLaLista = async (id: string) => {
    await abrir(page, LISTA);
    await fila(page, id).click();
    await expect(h1(page, "Gasto")).toBeVisible();
  };
  const enviarYSalir = async (liberar: () => void, enCamino: Promise<void>) => {
    await botonAnular(page).click();
    await confirmar(page).click();
    await enCamino;
    await page.goBack();
    await expect(page).toHaveURL(`${BASE}${LISTA}`);
    liberar();
  };
  const uno = await gastoNuevo(page);
  const dos = await gastoNuevo(page);
  const tres = await gastoNuevo(page);
  await page.route(E27(dos.movimiento.id), (route) =>
    caido27 && route.request().method() === "GET"
      ? route.fulfill(cuerpoDeFalla(INTERNO))
      : route.continue(),
  );

  // Se anula: sale el aviso del caso 8.
  let puerta = await retenerE31(page, (route) => route.continue());
  await aLaLista(uno.movimiento.id);
  await enviarYSalir(puerta.liberar, puerta.enCamino);
  await expect(avisos(page, /^Anulado · Mercado/)).toBeVisible();
  await page.unroute(E31);

  // No se sabe: aviso fijo con el monto y el enlace al detalle.
  puerta = await retenerE31(page, (route) => route.abort());
  await aLaLista(dos.movimiento.id);
  caido27 = true;
  await enviarYSalir(puerta.liberar, puerta.enCamino);
  const duda = avisos(page, "No sabemos si se anuló el movimiento de $ 45.000.");
  await expect(duda).toBeVisible();
  await expect(duda.getByRole("link", { name: "Ver el movimiento" })).toHaveAttribute(
    "href",
    `${LISTA}/${dos.movimiento.id}`,
  );
  await page.unroute(E31);
  caido27 = false;

  // No se anuló: se dice.
  puerta = await retenerE31(page, (route) =>
    route.fulfill(cuerpoDeFalla({ status: 403, code: "forbidden" })),
  );
  await aLaLista(tres.movimiento.id);
  await enviarYSalir(puerta.liberar, puerta.enCamino);
  await expect(avisos(page, "El movimiento de $ 45.000 no se anuló.")).toBeVisible();
  await contexto.close();
});

test("F6-03c 17 (R) · 401 al anular o al comprobar: /entrar lo dice sin montos y al entrar desaparece", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  for (const donde of ["anular", "comprobar"] as const) {
    const { contexto, page } = await como(browser);
    const { movimiento } = await gastoNuevo(page);
    await abrir(page, `${LISTA}/${movimiento.id}`);
    await expect(h1(page, "Gasto")).toBeVisible();
    await page.route("**/api/v1/me", (route) => route.fulfill(cuerpoDeFalla(NO_AUTENTICADO)));
    if (donde === "anular") {
      await page.route(E31, (route) => route.fulfill(cuerpoDeFalla(NO_AUTENTICADO)));
    } else {
      await page.route(E31, (route) => route.abort());
      await page.route(E27(movimiento.id), (route) => route.fulfill(cuerpoDeFalla(NO_AUTENTICADO)));
    }
    await botonAnular(page).click();
    await confirmar(page).click();
    await expect(page).toHaveURL(`${BASE}/entrar`);
    await expect(principal(page).getByText(SESION_TERMINO)).toBeVisible();
    expect(await page.locator("body").innerText()).not.toMatch(/45\.000|Mercado|Nequi/);
    await page.unroute("**/api/v1/me");
    await entrarPorPantalla(page, M().ana);
    await expect(page).toHaveURL(`${BASE}/plan`);
    await expect(page.getByText(/Tu sesión terminó|No sabemos si/)).toHaveCount(0);
    await contexto.close();
  }
});

// ───────── 4. Revisión ─────────
test("F6-03c 19 · solo con el teclado: abrir el diálogo, cancelar (el foco vuelve) y anular", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page } = await como(browser);
  const { movimiento } = await gastoNuevo(page);
  await abrir(page, `${LISTA}/${movimiento.id}`);
  const irA = async (destino: Locator) => {
    for (let i = 0; i < 40; i++) {
      if (await destino.evaluate((e) => e === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    throw new Error("el teclado no llegó");
  };
  await irA(botonAnular(page));
  await page.keyboard.press("Enter");
  await expect(dialogo(page)).toBeVisible();
  await irA(dialogo(page).getByRole("button", { name: "Cancelar" }));
  await page.keyboard.press("Enter");
  await expect(dialogo(page)).toHaveCount(0);
  await expect(botonAnular(page)).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(dialogo(page)).toBeVisible();
  await irA(confirmar(page));
  await page.keyboard.press("Enter");
  await expect(anuladoEnPantalla(page)).toBeVisible();
  await expect(dialogo(page)).toHaveCount(0);
  await contexto.close();
});

// ═════════ PR 2 · Editar ═════════
const NO_HAY_CAMBIOS = "No hay cambios para guardar.";
const CONFLICTO =
  "Este movimiento cambió mientras lo editabas. Estos son los datos de ahora; tus cambios no se guardaron.";
const NO_SABEMOS = "No sabemos si se guardaron los cambios. Comprobarlo no cambia nada.";
const rutaEditar = (id: string) => `${LISTA}/${id}/editar`;
const enlaceEditar = (page: Page) =>
  principal(page).getByRole("link", { name: "Editar", exact: true });
const guardarCambios = (page: Page) =>
  page.getByRole("button", { name: "Guardar cambios", exact: true });
const cerrar = (page: Page) => page.getByRole("button", { name: "Cerrar", exact: true });
const monto = (page: Page) => page.getByLabel("Monto");
const nota = (page: Page) => page.getByLabel("Nota");
const resumenDe = (page: Page) => page.getByTestId("resumen");
const enDetalle = (page: Page) => page.getByTestId("monto-movimiento");
const cuentaDe = (page: Page, nombre: string, grupo = "Cuenta") =>
  page
    .getByRole("group", { name: grupo, exact: true })
    .getByRole("radio", { name: new RegExp(nombre) });

/** Los cuerpos de E-30 que salieron de la pantalla, también los que se cortan. */
function enviosE30(page: Page, id: string): Record<string, unknown>[] {
  const cuerpos: Record<string, unknown>[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" && E27(id).test(new URL(r.url()).pathname)) {
      cuerpos.push(r.postDataJSON() as Record<string, unknown>);
    }
  });
  return cuerpos;
}
/** Decide solo sobre E-30: E-27 tiene la misma ruta y sigue de largo. */
const alEditar = (page: Page, id: string, hacer: (route: Route) => Promise<void>) =>
  page.route(E27(id), (route) =>
    route.request().method() === "PATCH" ? hacer(route) : route.fallback(),
  );
/** Como `retenerE31`, para E-30. */
async function retenerE30(page: Page, id: string, alLiberar: (route: Route) => Promise<void>) {
  let liberar!: () => void;
  let llego!: () => void;
  const puerta = new Promise<void>((r) => (liberar = r));
  const enCamino = new Promise<void>((r) => (llego = r));
  await alEditar(page, id, async (route) => {
    llego();
    await puerta;
    await alLiberar(route);
  });
  return { liberar, enCamino };
}
type Leido = { amount: string; note: string | null; version: number };
async function leerPorApi(page: Page, id: string): Promise<Leido> {
  const r = await page.request.get(`/api/v1/spaces/${M().spaceId}/movements/${id}`);
  expect(r.status()).toBe(200);
  return (await r.json()) as Leido;
}
async function editarPorApi(page: Page, id: string, cuerpo: Record<string, unknown>) {
  const r = await page.request.patch(`/api/v1/spaces/${M().spaceId}/movements/${id}`, {
    headers: { Origin: BASE },
    data: cuerpo,
  });
  expect(r.status()).toBe(200);
}
/** Abre el formulario y espera a que traiga lo guardado. */
async function abrirEditar(page: Page, id: string, montoGuardado = "45.000") {
  await abrir(page, rutaEditar(id));
  await expect(monto(page)).toHaveValue(montoGuardado);
  await expect(resumenDe(page)).toHaveText(NO_HAY_CAMBIOS);
}

// ───────── 5. Entrada ─────────
test("F6-03c 22, 23 y 24 · dónde sale «Editar», a dónde lleva lo que no se edita, y la pantalla de cada tipo", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const m = M();
  const { contexto, page } = await como(browser);
  const { ajuste, ...editables } = m.activos;
  const titulos: Record<keyof typeof editables, string> = {
    gasto: "Editar gasto",
    ingreso: "Editar ingreso",
    reembolso: "Editar reembolso",
    transferencia: "Editar transferencia",
  };
  for (const tipo of Object.keys(editables) as (keyof typeof editables)[]) {
    await abrir(page, `${LISTA}/${editables[tipo]}`);
    await enlaceEditar(page).click();
    await expect(page).toHaveURL(`${BASE}${rutaEditar(editables[tipo])}`);
    // c24: pantalla completa, con su título y sin selector de tipo.
    await expect(h1(page, titulos[tipo])).toBeVisible();
    await expect(
      principal(page).getByText(
        "El tipo no se cambia. Si te equivocaste de tipo, anúlalo y regístralo de nuevo.",
      ),
    ).toBeVisible();
    await expect(cerrar(page)).toBeVisible();
    await expect(resumenDe(page)).toHaveText(NO_HAY_CAMBIOS);
    await expect(page.locator('nav[aria-label="Principal"]:visible')).toHaveCount(0);
    await expect(page.locator("header:visible")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Nuevo movimiento" }).filter({ visible: true }),
    ).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Tipo", exact: true })).toHaveCount(0);
    await expect(page.getByTestId("tipo")).toHaveCount(0);
  }

  // c22 y c23: el ajuste (que llega con `editable: true`), el anulado y el de solo lectura.
  for (const id of [ajuste, m.anulado, m.deRopa]) {
    await abrir(page, `${LISTA}/${id}`);
    await expect(enDetalle(page)).toBeVisible();
    await expect(enlaceEditar(page), id).toHaveCount(0);
    await abrir(page, "/ajustes");
    await abrir(page, rutaEditar(id));
    await expect(page).toHaveURL(`${BASE}${LISTA}/${id}`);
    await expect(enDetalle(page)).toBeVisible();
    // Con `replace`: el atrás no vuelve a la pantalla de editar.
    await page.goBack();
    await expect(page).toHaveURL(`${BASE}/ajustes`);
  }
  await abrir(page, rutaEditar(randomUUID()));
  await expect(principal(page).getByText("Este movimiento no existe.")).toBeVisible();
  await expect(guardarCambios(page)).toHaveCount(0);
  await contexto.close();
});

// ───────── 6. Formulario ─────────
test("F6-03c 25, 26 y 28 · los campos traen lo guardado sin abrir el teclado, y una subcategoría archivada no bloquea", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const m = M();
  const { contexto, page } = await como(browser);
  const hogar = await categoriaPorApi(page, m.spaceId, `Hogar ${randomUUID().slice(0, 4)}`);
  const aseo = await subcategoriaPorApi(page, m.spaceId, hogar.id, "Aseo");
  const frutas = await subcategoriaPorApi(page, m.spaceId, hogar.id, "Frutas");
  const crear = () =>
    movimientoPorApi(page, m.spaceId, {
      kind: "expense",
      amount: "12350.50",
      accountId: m.nequiAna.id,
      categoryId: hogar.id,
      subcategoryId: aseo.id,
      occurredOn: "2026-11-15",
      note: "Jabón",
    });
  const uno = await crear();
  const dos = await crear();
  await archivarSubcategoriaPorApi(page, m.spaceId, aseo);
  const sub = (nombre: string) =>
    page
      .getByRole("group", { name: "Subcategoría", exact: true })
      .getByRole("button", { name: nombre, exact: true });

  // c25 y c28
  await abrirEditar(page, uno.id, "12.350,50");
  await expect(nota(page)).toHaveValue("Jabón");
  await expect(page.locator('input[type="date"]')).toHaveValue("2026-11-15");
  await expect(cuentaDe(page, "Nequi.*Ana")).toBeChecked();
  await expect(principal(page).getByText(hogar.name, { exact: true })).toBeVisible();
  await expect(sub("Aseo (archivada)")).toHaveAttribute("aria-pressed", "true");
  await expect(sub("Frutas")).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("INPUT");
  await expect(guardarCambios(page)).toBeDisabled();
  // Volver un campo a su valor tampoco es un cambio.
  await monto(page).fill("13.000");
  await expect(guardarCambios(page)).toBeEnabled();
  await monto(page).fill("12350,5");
  await expect(resumenDe(page)).toHaveText(NO_HAY_CAMBIOS);
  await expect(guardarCambios(page)).toBeDisabled();

  // c26: se guarda otro campo y el cuerpo no lleva `subcategoryId`.
  let cuerpos = enviosE30(page, uno.id);
  await monto(page).fill("13.000");
  await expect(resumenDe(page)).toContainText("› Aseo (archivada)");
  await guardarCambios(page).click();
  await expect(enDetalle(page)).toHaveText("−$ 13.000");
  await expect(principal(page).getByText(`${hogar.name} › Aseo`)).toBeVisible();
  expect(cuerpos).toEqual([{ version: uno.version, amount: "13000.00" }]);

  // c26: cambiarla por otra…
  await abrirEditar(page, uno.id, "13.000");
  await sub("Frutas").click();
  await guardarCambios(page).click();
  await expect(enDetalle(page)).toBeVisible();
  await expect(principal(page).getByText(`${hogar.name} › Frutas`)).toBeVisible();
  expect(cuerpos[1]).toEqual({ version: uno.version + 1, subcategoryId: frutas.id });
  // …o quitarla.
  cuerpos = enviosE30(page, dos.id);
  await abrirEditar(page, dos.id, "12.350,50");
  await sub("Aseo (archivada)").click();
  await guardarCambios(page).click();
  await expect(enDetalle(page)).toBeVisible();
  await expect(principal(page).locator("dd").first()).toHaveText(hogar.name);
  expect(cuerpos).toEqual([{ version: dos.version, subcategoryId: null }]);

  // c27 y c32 en la pantalla: otra categoría sin elegir subcategoría; el aviso nombra la nueva y después la anterior.
  cuerpos = enviosE30(page, uno.id);
  await abrirEditar(page, uno.id, "13.000");
  await principal(page).getByRole("button", { name: "Quitar", exact: true }).click();
  await principal(page).getByRole("button", { name: "Buscar o ver todas" }).click();
  await page
    .getByTestId("grupo-categorias")
    .getByRole("button", { name: "Mercado", exact: true })
    .click();
  await guardarCambios(page).click();
  await expect(
    avisos(page, new RegExp(`^Cambios guardados · Mercado.* · ${hogar.name}`)),
  ).toBeVisible();
  expect(cuerpos).toEqual([
    { version: uno.version + 2, categoryId: m.mercado.id, subcategoryId: null },
  ]);
  await contexto.close();
});

// ───────── 7. Guardar ─────────
test("F6-03c 30 y 33 · guardar una sola vez y ver todo cambiado sin recargar; abierto directo, va al detalle", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { contexto, page } = await como(browser);
  const { cuenta, movimiento } = await gastoNuevo(page);
  const cuerpos = enviosE30(page, movimiento.id);
  const { liberar, enCamino } = await retenerE30(page, movimiento.id, (r) => r.continue());
  await abrir(page, "/cuentas");
  await page.evaluate(() => ((window as unknown as { __marca: number }).__marca = 1));
  const deCuenta = page.locator(`a[href="/cuentas/${cuenta.id}"]`);
  await expect(deCuenta).toContainText("$ 55.000");
  // La lista queda en memoria con lo de antes.
  await principal(page).getByRole("link", { name: "Movimientos" }).click();
  await expect(fila(page, movimiento.id)).toContainText("45.000");
  await page.goBack();
  await deCuenta.click();
  await fila(page, movimiento.id).click();
  await enlaceEditar(page).click();
  await expect(monto(page)).toHaveValue("45.000");
  await monto(page).fill("60.000");

  // c33: dos envíos en el mismo instante son UNA petición; mientras guarda, todo bloqueado.
  await expect(guardarCambios(page)).toBeEnabled();
  await page.locator("form").evaluate((f) => {
    (f as HTMLFormElement).requestSubmit();
    (f as HTMLFormElement).requestSubmit();
  });
  await enCamino;
  await expect(page.getByRole("button", { name: "Guardando…" })).toBeDisabled();
  await expect(monto(page)).toBeDisabled();
  await expect(nota(page)).toBeDisabled();
  await expect(cerrar(page)).toBeDisabled();
  liberar();

  // c30: el detalle, el aviso, el saldo y la lista ya cambiaron.
  await expect(page).toHaveURL(`${BASE}${LISTA}/${movimiento.id}`);
  await expect(enDetalle(page)).toHaveText("−$ 60.000");
  await expect(avisos(page, /^Cambios guardados · Mercado/)).toBeVisible();
  expect(cuerpos).toEqual([{ version: movimiento.version, amount: "60000.00" }]);
  await page.goBack();
  await expect(page).toHaveURL(`${BASE}/cuentas/${cuenta.id}`);
  await page.goBack();
  await expect(page).toHaveURL(`${BASE}/cuentas`);
  await expect(deCuenta).toContainText("$ 40.000");
  await principal(page).getByRole("link", { name: "Movimientos" }).click();
  await expect(fila(page, movimiento.id)).toContainText("60.000");
  expect(await page.evaluate(() => (window as unknown as { __marca?: number }).__marca)).toBe(1);

  // c30: abierto directo no hay a dónde volver: va al detalle.
  await page.unroute(E27(movimiento.id));
  await abrirEditar(page, movimiento.id, "60.000");
  await nota(page).fill("Con nota");
  await guardarCambios(page).click();
  await expect(page).toHaveURL(`${BASE}${LISTA}/${movimiento.id}`);
  await expect(principal(page).getByText("Con nota")).toBeVisible();
  await contexto.close();
});

test("F6-03c 31 · editar lo que registró el otro, pasarlo a la cuenta del otro titular, y una transferencia: cada saldo con su sentido", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const m = M();
  const { contexto, page } = await comoLeo(browser);
  const ana = await como(browser);
  const nueva = (quien: string) =>
    cuentaPorApi(ana.page, m.spaceId, m.anaId, {
      name: `C${randomUUID().slice(0, 6)}`,
      openedOn: APERTURA,
      openingBalance: "100000.00",
      holder: { kind: "member", profileId: quien },
    });
  const { cuenta: deAna, movimiento } = await gastoNuevo(ana.page); // lo registra Ana y lo edita Leo
  const deLeo = await nueva(m.leoId);
  const otra = await nueva(m.leoId);
  const saldos = async (...cuentas: CuentaApi[]) =>
    Promise.all(cuentas.map((c) => saldoPorApi(page, m.spaceId, c.id)));

  await abrirEditar(page, movimiento.id);
  await cuentaDe(page, deLeo.name).check();
  await guardarCambios(page).click();
  // El detalle y no solo el texto: el resumen del formulario también nombra la cuenta.
  await expect(enDetalle(page)).toBeVisible();
  await expect(principal(page).getByText(`${deLeo.name} (Leo)`)).toBeVisible();
  expect(await saldos(deAna, deLeo)).toEqual(["100000.00", "55000.00"]);

  const transferencia = await movimientoPorApi(ana.page, m.spaceId, {
    kind: "transfer",
    amount: "30000.00",
    fromAccountId: deAna.id,
    toAccountId: deLeo.id,
  });
  expect(await saldos(deAna, deLeo, otra)).toEqual(["70000.00", "85000.00", "100000.00"]);
  const cuerpos = enviosE30(page, transferencia.id);
  await abrirEditar(page, transferencia.id, "30.000");
  await cuentaDe(page, otra.name, "Hacia").check();
  await monto(page).fill("40.000");
  await guardarCambios(page).click();
  await expect(avisos(page, "Cambios guardados · Transferencia de $ 40.000")).toBeVisible();
  expect(cuerpos).toEqual([
    { version: transferencia.version, amount: "40000.00", toAccountId: otra.id },
  ]);
  expect(await saldos(deAna, deLeo, otra)).toEqual(["60000.00", "55000.00", "140000.00"]);
  await ana.contexto.close();
  await contexto.close();
});

test("F6-03c 36, 37 y 39 · el otro miembro lo cambia o lo anula mientras se edita: nada se revierte ni se reenvía", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const m = M();
  const { contexto, page } = await como(browser);
  const leo = await comoLeo(browser);
  const conflicto = principal(page).getByText(CONFLICTO);

  // c36: el otro cambia el monto mientras aquí se edita la nota.
  {
    const { movimiento } = await gastoNuevo(page);
    const cuerpos = enviosE30(page, movimiento.id);
    await abrirEditar(page, movimiento.id);
    await editarPorApi(leo.page, movimiento.id, {
      version: movimiento.version,
      amount: "50000.00",
    });
    await nota(page).fill("Mía");
    await guardarCambios(page).click();
    await expect(conflicto).toBeVisible();
    await expect(monto(page)).toHaveValue("50.000");
    await expect(nota(page)).toHaveValue("");
    await expect(resumenDe(page)).toHaveText(NO_HAY_CAMBIOS);
    expect(cuerpos).toEqual([{ version: movimiento.version, note: "Mía" }]);
    // Guardar otro cambio funciona, con la versión nueva.
    await nota(page).fill("Otra");
    await guardarCambios(page).click();
    await expect(enDetalle(page)).toHaveText("−$ 50.000");
    await expect(principal(page).getByText("Otra")).toBeVisible();
    expect(cuerpos.slice(1)).toEqual([{ version: movimiento.version + 1, note: "Otra" }]);
  }

  // c37: además la app recarga de fondo (vuelve la conexión) ANTES de guardar. La base es la de cuando se abrió.
  {
    const { movimiento } = await gastoNuevo(page);
    const cuerpos = enviosE30(page, movimiento.id);
    const lecturas = contar(page, E27(movimiento.id), "GET");
    await abrirEditar(page, movimiento.id);
    await editarPorApi(leo.page, movimiento.id, {
      version: movimiento.version,
      amount: "50000.00",
    });
    // La recarga que se ve es la de E-28, que alimenta el formulario.
    const recarga = page.waitForResponse((r) =>
      new URL(r.url()).pathname.endsWith("/movement-entry-context"),
    );
    await contexto.setOffline(true);
    await contexto.setOffline(false);
    expect((await recarga).status()).toBe(200);
    // La recarga no toca lo que está en el formulario.
    await expect(monto(page)).toHaveValue("45.000");
    await nota(page).fill("Mía");
    await guardarCambios(page).click();
    await expect(conflicto).toBeVisible();
    expect(cuerpos).toEqual([{ version: movimiento.version, note: "Mía" }]);
    // E-27 solo se pide al abrir y al comprobar: ni al repintar ni con la reconexión.
    expect(lecturas.n()).toBe(2);
    await expect(monto(page)).toHaveValue("50.000");
    expect(await leerPorApi(page, movimiento.id)).toMatchObject({
      amount: "50000.00",
      note: null,
      version: movimiento.version + 1,
    });
  }

  // c37: la base se pide al abrir. Con el detalle de antes en memoria, un cambio del otro ya se ve y no hay conflicto.
  {
    const { movimiento } = await gastoNuevo(page);
    const cuerpos = enviosE30(page, movimiento.id);
    await abrir(page, `${LISTA}/${movimiento.id}`);
    await expect(enDetalle(page)).toHaveText("−$ 45.000");
    await editarPorApi(leo.page, movimiento.id, {
      version: movimiento.version,
      amount: "50000.00",
    });
    await enlaceEditar(page).click();
    await expect(monto(page)).toHaveValue("50.000");
    // Al cerrar sin guardar, el detalle tampoco vuelve a lo de antes, ni con E-27 caída.
    await page.route(E27(movimiento.id), (route) => route.fulfill(cuerpoDeFalla(INTERNO)));
    await cerrar(page).click();
    await expect(enDetalle(page)).toHaveText("−$ 50.000");
    await page.unroute(E27(movimiento.id));
    await enlaceEditar(page).click();
    await expect(monto(page)).toHaveValue("50.000");
    await nota(page).fill("Mía");
    await guardarCambios(page).click();
    await expect(enDetalle(page)).toHaveText("−$ 50.000");
    expect(cuerpos).toEqual([{ version: movimiento.version + 1, note: "Mía" }]);
  }

  // c39: el otro lo anula.
  {
    const { movimiento } = await gastoNuevo(page);
    const cuerpos = enviosE30(page, movimiento.id);
    await abrirEditar(page, movimiento.id);
    await anularPorApi(leo.page, m.spaceId, movimiento);
    await nota(page).fill("Mía");
    await guardarCambios(page).click();
    await expect(page).toHaveURL(`${BASE}${LISTA}/${movimiento.id}`);
    await expect(anuladoEnPantalla(page)).toBeVisible();
    await expect(avisos(page, "Este movimiento ya no se puede editar.")).toBeVisible();
    expect(cuerpos).toHaveLength(1);
  }
  await leo.contexto.close();
  await contexto.close();
});

test("F6-03c 35 y 38 · la respuesta se pierde: si se guardó termina como guardado; si no, lo escrito se conserva", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { contexto, page } = await como(browser);
  const { movimiento } = await gastoNuevo(page);
  const cuerpos = enviosE30(page, movimiento.id);

  // c35, la misma `version`: la petición no llegó al servidor.
  await alEditar(page, movimiento.id, (route) => route.abort());
  await abrirEditar(page, movimiento.id);
  await monto(page).fill("60.000");
  await guardarCambios(page).click();
  await expect(
    principal(page).getByText(
      "Los cambios no aparecen guardados. Puedes guardar otra vez: no se aplican dos veces.",
    ),
  ).toBeVisible();
  await expect(monto(page)).toHaveValue("60.000");
  await expect(guardarCambios(page)).toBeEnabled();
  expect(cuerpos).toHaveLength(1);
  await page.unroute(E27(movimiento.id));

  // c38: ahora el servidor guarda y la respuesta se pierde.
  await alEditar(page, movimiento.id, async (route) => {
    await route.fetch();
    await route.abort();
  });
  await guardarCambios(page).click();
  await expect(enDetalle(page)).toHaveText("−$ 60.000");
  await expect(avisos(page, "Cambios guardados · Gasto de $ 60.000")).toBeVisible();
  expect(cuerpos).toHaveLength(2);
  expect((await leerPorApi(page, movimiento.id)).version).toBe(movimiento.version + 1);
  await contexto.close();
});

test("F6-03c 40 (R) · sin respuesta y sin poder releer: «Comprobar» solo pide E-27, y al salir no quedan los datos de antes", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { contexto, page } = await como(browser);
  const { movimiento } = await gastoNuevo(page);
  const cuerpos = enviosE30(page, movimiento.id);
  const lecturas = contar(page, E27(movimiento.id), "GET");
  let caido27 = false;
  let caido26 = false;
  await page.route(E27(movimiento.id), (route) =>
    route.request().method() === "PATCH"
      ? route.abort()
      : caido27
        ? route.fulfill(cuerpoDeFalla(INTERNO))
        : route.continue(),
  );
  await page.route(/\/api\/v1\/spaces\/[^/]+\/movements(\?|$)/, (route) =>
    caido26 ? route.fulfill(cuerpoDeFalla(INTERNO)) : route.continue(),
  );
  await abrir(page, LISTA);
  await fila(page, movimiento.id).click();
  await enlaceEditar(page).click();
  await expect(monto(page)).toHaveValue("45.000");
  await monto(page).fill("60.000");
  caido27 = true;
  await guardarCambios(page).click();
  const aviso = principal(page).getByText(NO_SABEMOS);
  await expect(aviso).toBeVisible();
  await expect(guardarCambios(page)).toHaveCount(0);

  // «Comprobar» solo pide E-27: sigue sin saberse y no salió otro E-30.
  const comprobar = principal(page).getByRole("button", { name: "Comprobar", exact: true });
  await expect(comprobar).toBeEnabled();
  const antes = lecturas.n();
  await comprobar.click();
  await expect.poll(lecturas.n).toBeGreaterThan(antes);
  await expect(comprobar).toBeEnabled();
  await expect(aviso).toBeVisible();
  // Cuando E-27 vuelve, «Comprobar» lo aclara y lo escrito sigue ahí.
  caido27 = false;
  await comprobar.click();
  await expect(principal(page).getByText(/^Los cambios no aparecen guardados/)).toBeVisible();
  await expect(monto(page)).toHaveValue("60.000");
  expect(cuerpos).toHaveLength(1);

  // Otra vez sin saber, y ahora «Salir»: el detalle da el error y no los datos de antes; las listas tampoco.
  caido27 = true;
  await guardarCambios(page).click();
  await expect(aviso).toBeVisible();
  caido26 = true;
  // Ni un instante: se anota si el monto del detalle llega a estar en la página.
  await page.evaluate(() => {
    const w = window as unknown as { __visto: boolean };
    w.__visto = false;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="monto-movimiento"]')) w.__visto = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await principal(page).getByRole("button", { name: "Salir", exact: true }).click();
  await expect(page).toHaveURL(`${BASE}${LISTA}/${movimiento.id}`);
  await expect(principal(page).getByRole("button", { name: "Reintentar" })).toBeVisible();
  await expect(enDetalle(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __visto: boolean }).__visto)).toBe(
    false,
  );
  await page.getByRole("button", { name: "Volver" }).click();
  await expect(page).toHaveURL(`${BASE}${LISTA}`);
  await expect(principal(page).getByText("No pudimos cargar los movimientos.")).toBeVisible();
  await expect(fila(page, movimiento.id)).toHaveCount(0);
  expect(cuerpos).toHaveLength(2);
  await contexto.close();
});

test("F6-03c 41 · salir con el atrás mientras guarda: se guardó, no se sabe o no se guardó", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { contexto, page } = await como(browser);
  const guardarYSalir = async (id: string, alLiberar: (route: Route) => Promise<void>) => {
    const puerta = await retenerE30(page, id, alLiberar);
    await abrir(page, `${LISTA}/${id}`);
    await enlaceEditar(page).click();
    await expect(monto(page)).toHaveValue("45.000");
    await monto(page).fill("60.000");
    await guardarCambios(page).click();
    await puerta.enCamino;
    await page.goBack();
    await expect(page).toHaveURL(`${BASE}${LISTA}/${id}`);
    await expect(enDetalle(page)).toHaveText("−$ 45.000");
    return puerta.liberar;
  };
  const uno = (await gastoNuevo(page)).movimiento;
  const dos = (await gastoNuevo(page)).movimiento;
  const tres = (await gastoNuevo(page)).movimiento;

  // Se guarda: el aviso del caso 32 y el detalle, que ya está a la vista, con lo nuevo.
  (await guardarYSalir(uno.id, (route) => route.continue()))();
  await expect(avisos(page, /^Cambios guardados · Mercado/)).toBeVisible();
  await expect(enDetalle(page)).toHaveText("−$ 60.000");

  // Más atrás todavía: el saldo que ya está a la vista cambia solo cuando termina de guardar.
  {
    const { cuenta, movimiento } = await gastoNuevo(page);
    const puerta = await retenerE30(page, movimiento.id, (route) => route.continue());
    await abrir(page, `/cuentas/${cuenta.id}`);
    await fila(page, movimiento.id).click();
    await enlaceEditar(page).click();
    await expect(monto(page)).toHaveValue("45.000");
    await monto(page).fill("60.000");
    await guardarCambios(page).click();
    await puerta.enCamino;
    await page.goBack();
    await expect(enDetalle(page)).toBeVisible();
    const recargada = page.waitForResponse((x) =>
      new URL(x.url()).pathname.endsWith(`/accounts/${cuenta.id}`),
    );
    await page.goBack();
    await recargada; // la de volver a montarse, con el saldo de antes: la siguiente solo la pide el guardado
    await expect(principal(page).getByText("$ 55.000").first()).toBeVisible();
    puerta.liberar();
    await expect(principal(page).getByText("$ 40.000").first()).toBeVisible();
  }

  // No se sabe: aviso fijo, con el monto de antes de editar; el detalle no se queda con los datos de antes.
  let caido27 = false;
  await page.route(E27(dos.id), (route) =>
    caido27 && route.request().method() === "GET"
      ? route.fulfill(cuerpoDeFalla(INTERNO))
      : route.fallback(),
  );
  const liberar = await guardarYSalir(dos.id, (route) => route.abort());
  caido27 = true;
  liberar();
  const duda = avisos(page, "No sabemos si se guardaron los cambios del movimiento de $ 45.000.");
  await expect(duda).toBeVisible();
  await expect(duda.getByRole("link", { name: "Ver el movimiento" })).toHaveAttribute(
    "href",
    `${LISTA}/${dos.id}`,
  );
  await expect(enDetalle(page)).toHaveCount(0);

  // No se guardó: se dice.
  (
    await guardarYSalir(tres.id, (route) =>
      route.fulfill(cuerpoDeFalla({ status: 403, code: "forbidden" })),
    )
  )();
  await expect(
    avisos(page, "Los cambios del movimiento de $ 45.000 no se guardaron."),
  ).toBeVisible();
  await expect(enDetalle(page)).toHaveText("−$ 45.000");
  await contexto.close();
});

test("F6-03c 42 (R) · 401 al guardar o al comprobar: /entrar lo dice sin montos", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  for (const donde of ["guardar", "comprobar"] as const) {
    const { contexto, page } = await como(browser);
    const { movimiento } = await gastoNuevo(page);
    await abrirEditar(page, movimiento.id);
    await page.route("**/api/v1/me", (route) => route.fulfill(cuerpoDeFalla(NO_AUTENTICADO)));
    await page.route(E27(movimiento.id), (route) =>
      donde === "comprobar" && route.request().method() === "PATCH"
        ? route.abort()
        : route.fulfill(cuerpoDeFalla(NO_AUTENTICADO)),
    );
    await monto(page).fill("60.000");
    await guardarCambios(page).click();
    await expect(page).toHaveURL(`${BASE}/entrar`);
    await expect(principal(page).getByText(SESION_TERMINO)).toBeVisible();
    expect(await page.locator("body").innerText()).not.toMatch(/45\.000|60\.000|Mercado|Nequi/);
    await contexto.close();
  }
});

test("F6-03c 43 · una fecha anterior a la apertura de la cuenta: error junto a la fecha y lo demás se conserva", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page } = await como(browser);
  const { movimiento } = await gastoNuevo(page);
  await abrirEditar(page, movimiento.id);
  await monto(page).fill("60.000");
  await nota(page).fill("Mía");
  const fecha = page.getByRole("group", { name: "Fecha", exact: true });
  await fecha.getByRole("radio", { name: "Otra fecha" }).check();
  await fecha.locator('input[type="date"]').fill("2026-10-31");
  await guardarCambios(page).click();
  await expect(
    fecha.getByText("La fecha tiene que estar entre la apertura de la cuenta y hoy."),
  ).toBeVisible();
  await expect(monto(page)).toHaveValue("60.000");
  await expect(nota(page)).toHaveValue("Mía");
  await expect(fecha.locator('input[type="date"]')).toHaveValue("2026-10-31");
  // Se corrige y se guarda.
  await fecha.locator('input[type="date"]').fill(APERTURA);
  await guardarCambios(page).click();
  await expect(enDetalle(page)).toHaveText("−$ 60.000");
  await expect(principal(page).getByText("01/11/2026")).toBeVisible();
  await contexto.close();
});

test("F6-03c 15 y 25 · con una anulación sin resolver, «Editar» abre con lo que hay ahora", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { contexto, page } = await como(browser);
  const { movimiento } = await gastoNuevo(page);
  let caido27 = false;
  await page.route(E27(movimiento.id), (route) =>
    caido27 ? route.fulfill(cuerpoDeFalla(INTERNO)) : route.continue(),
  );
  await page.route(E31, (route) => route.abort());
  await abrir(page, `${LISTA}/${movimiento.id}`);
  await botonAnular(page).click();
  caido27 = true;
  await confirmar(page).click();
  await expect(principal(page).getByText("No sabemos si se anuló.")).toBeVisible();
  caido27 = false;
  await enlaceEditar(page).click();
  await expect(monto(page)).toHaveValue("45.000");
  await contexto.close();
});

// ───────── 8. Revisión ─────────
test("F6-03c 45 · solo con el teclado: abrir, cambiar la cuenta y guardar", async ({ browser }) => {
  test.setTimeout(90_000);
  const { contexto, page } = await como(browser);
  const { movimiento, cuenta } = await gastoNuevo(page);
  const cuerpos = enviosE30(page, movimiento.id);
  await abrir(page, `${LISTA}/${movimiento.id}`);
  await expect(enlaceEditar(page)).toBeVisible();
  const irA = async (destino: Locator) => {
    for (let i = 0; i < 40; i++) {
      if (await destino.evaluate((e) => e === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    throw new Error("el teclado no llegó");
  };
  await irA(enlaceEditar(page));
  await page.keyboard.press("Enter");
  await expect(monto(page)).toHaveValue("45.000");
  await expect(cuentaDe(page, cuenta.name)).toBeChecked();
  await irA(cuentaDe(page, cuenta.name));
  await page.keyboard.press("ArrowRight");
  await expect(cuentaDe(page, cuenta.name)).not.toBeChecked();
  await expect(guardarCambios(page)).toBeEnabled();
  await irA(guardarCambios(page));
  await page.keyboard.press("Enter");
  await expect(avisos(page, /^Cambios guardados · Mercado/)).toBeVisible();
  expect(cuerpos).toHaveLength(1);
  expect(Object.keys(cuerpos[0] ?? {}).sort()).toEqual(["accountId", "version"]);
  expect(cuerpos[0]?.accountId).not.toBe(cuenta.id);
  await contexto.close();
});
