/**
 * E2E · Anular un movimiento (F6-03c PR 1; casos 1, 3, 6, 7, 9, 12 a 17 y 19; el 18 está en `textos-largos.spec.ts`).
 *
 * Contra la app y el Supabase LOCAL con Mailpit, con personas propias. Un solo `beforeAll` arma lo que solo se LEE; cada
 * prueba que anula crea su movimiento por la API. Las (R) simulan solo la respuesta que hace falta con `page.route`.
 * Sin `describe.serial`, sin pausas fijas y sin depender de otro archivo. El pool `dueno` NO se cierra aquí.
 */
import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Locator, type Page, type Route } from "@playwright/test";
import { abrir, BASE, reiniciarContadorIp } from "./_ayudantes";
import {
  anularPorApi,
  archivarCategoriaPorApi,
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
