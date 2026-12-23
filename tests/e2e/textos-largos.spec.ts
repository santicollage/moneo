/**
 * E2E · Títulos y textos largos (F6-02b correcciones; casos 50 a 53).
 *
 * Contra la app y el Supabase LOCAL con Mailpit, con personas propias. Datos largos a propósito: un espacio de 60
 * caracteres con una palabra de 30 sin espacio, dos miembros cuyo nombre es un correo de más de 35 caracteres y una cuenta
 * de 60 caracteres. El pool `dueno` NO se cierra aquí. Sin `describe.serial` ni pausas fijas.
 */
import { expect, test, type Page } from "@playwright/test";
import { abrir, BASE, reiniciarContadorIp } from "./_ayudantes";
import {
  archivarPorApi,
  categoriaPorApi,
  conSesion,
  cuentaPorApi,
  hoyBogota,
  movimientoPorApi,
  perfilId,
  persona,
  quitarPersonas,
  sinScrollHorizontal,
  subcategoriaPorApi,
  sumarColaborador,
  type CategoriaApi,
  type CuentaApi,
  type Persona,
} from "./_personas";

const ESPACIO_LARGO = `Hogar ${"x".repeat(30)} de la familia con nombre larguísimo`.slice(0, 60);
const CUENTA_LARGA = "Abcdefghij".repeat(6);
// Un segmento de 40 letras sin separadores: solo `break-words` lo parte.
const NOMBRE_ANA = `${"a".repeat(40)}@correo-largo-de-prueba.test`;
const NOMBRE_BETO = `beto.persona.larga+p1219b@correo-largo-de-prueba.test`;
const CATEGORIA_LARGA = "C".repeat(40);
const SUBCATEGORIAS_LARGAS = ["S".repeat(40), "T".repeat(40)];
const NOTA_LARGA = "n".repeat(140);
const ANCHO = { width: 360, height: 800 };

const M: {
  ana?: Persona;
  beto?: Persona;
  sola?: Persona;
  spaceId: string;
  anaId: string;
  betoId: string;
  cuenta?: CuentaApi;
  categoria?: CategoriaApi;
  subId: string;
  gastoId: string;
  transferenciaId: string;
  soloLecturaId: string;
} = {
  spaceId: "",
  anaId: "",
  betoId: "",
  subId: "",
  gastoId: "",
  transferenciaId: "",
  soloLecturaId: "",
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  M.ana = await persona(browser, "tl-ana", NOMBRE_ANA);
  const a = await conSesion(browser, M.ana, ANCHO);
  await a.page.goto("/plan");
  expect(ESPACIO_LARGO).toHaveLength(60);
  const r = await a.page.request.post("/api/v1/spaces", {
    headers: { Origin: BASE },
    data: { name: ESPACIO_LARGO, seedCategories: [] },
  });
  expect(r.status()).toBe(201);
  M.spaceId = ((await r.json()) as { spaceId: string }).spaceId;
  M.anaId = await perfilId(a.page);
  M.beto = await persona(browser, "tl-beto", NOMBRE_BETO);
  const b = await sumarColaborador(browser, a.page, M.spaceId, M.beto);
  M.betoId = await perfilId(b.page);
  M.beto.estado = await b.contexto.storageState();
  await b.contexto.close();
  M.cuenta = await cuentaPorApi(a.page, M.spaceId, M.anaId, {
    name: CUENTA_LARGA,
    openingBalance: "123456789.50",
  });
  const deBeto = await cuentaPorApi(a.page, M.spaceId, M.anaId, {
    name: "De Beto",
    holder: { kind: "member", profileId: M.betoId },
    // Con la transferencia de abajo queda en −$ 987.654.321,25; la cuenta larga gasta y recibe lo mismo.
    openingBalance: "-887654321.26",
  });
  // c38: una categoría de 40 caracteres sin espacios y dos subcategorías de 40
  M.categoria = await categoriaPorApi(a.page, M.spaceId, CATEGORIA_LARGA, "needs");
  for (const nombreSub of SUBCATEGORIAS_LARGAS) {
    M.subId = (await subcategoriaPorApi(a.page, M.spaceId, M.categoria.id, nombreSub)).id;
  }
  // F6-03b c46: un gasto y una transferencia con todo largo.
  const largo = { note: NOTA_LARGA, amount: "99999999.99" };
  M.gastoId = (
    await movimientoPorApi(a.page, M.spaceId, {
      kind: "expense",
      accountId: M.cuenta.id,
      categoryId: M.categoria.id,
      subcategoryId: M.subId,
      ...largo,
    })
  ).id;
  M.transferenciaId = (
    await movimientoPorApi(a.page, M.spaceId, {
      kind: "transfer",
      fromAccountId: deBeto.id,
      toAccountId: M.cuenta.id,
      ...largo,
    })
  ).id;
  // La única cuenta archivada (la 53 la cuenta), con nombre largo y un ingreso que queda en solo lectura (F6-03c c18). Se
  // vacía con un gasto propio: pasarle la plata a otra cuenta cambiaría los saldos exactos de la 51.
  const archivada = await cuentaPorApi(a.page, M.spaceId, M.anaId, { name: CUENTA_LARGA });
  const quinientos = { accountId: archivada.id, amount: "500.00" };
  M.soloLecturaId = (
    await movimientoPorApi(a.page, M.spaceId, { kind: "income", ...quinientos })
  ).id;
  await movimientoPorApi(a.page, M.spaceId, {
    kind: "expense",
    categoryId: M.categoria.id,
    // La misma del gasto de arriba: sin ella, «Recientes» repetiría el botón de la categoría que toca la 50.
    subcategoryId: M.subId,
    ...quinientos,
  });
  await archivarPorApi(a.page, M.spaceId, archivada);
  M.sola = await persona(browser, "tl-sola", "Persona sola con nombre propio");
  await a.contexto.close();
});
test.beforeEach(async () => {
  await reiniciarContadorIp();
});
test.afterAll(async () => {
  await quitarPersonas();
});

const ana = (browser: Parameters<typeof conSesion>[0]) => {
  if (!M.ana) throw new Error("falta Ana");
  return conSesion(browser, M.ana, ANCHO);
};
const cuadro = async (page: Page, id: string, i = 0) => {
  const caja = await page.getByTestId(id).nth(i).boundingBox();
  if (!caja) throw new Error(`sin caja: ${id}`);
  return caja;
};
const seCruzan = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width - 0.5 &&
  b.x < a.x + a.width - 0.5 &&
  a.y < b.y + b.height - 0.5 &&
  b.y < a.y + a.height - 0.5;

test("50 · sin scroll horizontal en 360 px en todas las vistas con sesión, con datos largos", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { contexto, page } = await ana(browser);
  const cuenta = M.cuenta;
  const categoria = M.categoria;
  if (!cuenta || !categoria) throw new Error("falta la cuenta o la categoría");
  for (const ruta of [
    "/plan",
    "/cuentas",
    "/cuentas/nueva",
    `/cuentas/${cuenta.id}`,
    `/cuentas/${cuenta.id}/editar`,
    "/estadisticas",
    "/ajustes",
    "/ajustes/espacio",
    "/plan/categorias",
    `/plan/categorias/${categoria.id}`,
  ]) {
    await abrir(page, ruta);
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByRole("main").getByText("Cargando…")).toHaveCount(0);
    await expect(page.getByTestId("esqueleto-cuentas")).toHaveCount(0);
    await expect(page.getByTestId("esqueleto-categorias")).toHaveCount(0);
    // c38: se mide con los datos largos ya pintados, no con la página vacía
    if (ruta.startsWith("/plan/categorias")) {
      await expect(page.getByRole("main")).toContainText(CATEGORIA_LARGA);
      for (const sub of SUBCATEGORIAS_LARGAS) {
        await expect(page.getByRole("main")).toContainText(sub);
      }
    }
    expect(await sinScrollHorizontal(page), ruta).toBe(true);
  }
  await abrir(page, `/cuentas/${cuenta.id}`);
  await page.getByRole("button", { name: "Ajustar al banco" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await sinScrollHorizontal(page), "hoja de ajustar").toBe(true);

  // F6-03b c46: la lista filtrada por todo, su hoja abierta y los dos detalles.
  const filtros = `mes=${hoyBogota().slice(0, 7)}&tipo=gasto&titular=${M.anaId}&cuenta=${cuenta.id}&categoria=${categoria.id}&subcategoria=${M.subId}&anulados=no`;
  await abrir(page, `/cuentas/movimientos?${filtros}`);
  await expect(page.getByTestId("fila-movimiento")).toHaveCount(1);
  await expect(page.getByTestId("fila-movimiento")).toContainText(NOTA_LARGA);
  await expect(page.getByRole("button", { name: /^Quitar filtro/ })).toHaveCount(7);
  await expect(page.getByRole("list", { name: "Filtros activos" })).toContainText(CUENTA_LARGA);
  expect(await sinScrollHorizontal(page), "movimientos: lista").toBe(true);
  await page.getByRole("button", { name: "Filtrar", exact: true }).click();
  const hoja = page.getByRole("dialog");
  await expect(hoja.getByLabel("Subcategoría")).toHaveValue(M.subId);
  expect(await sinScrollHorizontal(page), "movimientos: hoja").toBe(true);
  // La hoja tampoco se desborda por dentro.
  expect(
    await hoja.evaluate((e) =>
      [e, ...e.querySelectorAll("*")].every(
        (x) => x.getBoundingClientRect().right <= 360 && x.getBoundingClientRect().left >= 0,
      ),
    ),
    "movimientos: dentro de la hoja",
  ).toBe(true);
  for (const id of [M.gastoId, M.transferenciaId]) {
    await abrir(page, `/cuentas/movimientos/${id}`);
    await expect(page.getByRole("main")).toContainText(NOTA_LARGA);
    await expect(page.getByRole("main")).toContainText(CUENTA_LARGA);
    expect(await sinScrollHorizontal(page), "movimientos: detalle").toBe(true);
  }
  // F6-03c c18: el diálogo de anular abierto, y el detalle en solo lectura.
  await abrir(page, `/cuentas/movimientos/${M.gastoId}`);
  await page.getByRole("button", { name: "Anular movimiento" }).click();
  const dialogo = page.getByRole("alertdialog");
  await expect(dialogo).toBeVisible();
  await expect(dialogo).toContainText(CATEGORIA_LARGA);
  expect(await sinScrollHorizontal(page), "movimientos: diálogo de anular").toBe(true);
  // Sin la animación de entrada (escala y opacidad): se mide la caja ya asentada.
  await expect(dialogo).toHaveCSS("opacity", "1");
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== "running"),
  );
  expect(
    await dialogo.evaluate((e) =>
      [e, ...e.querySelectorAll("*")]
        .filter((x) => x.getBoundingClientRect().right > 360 || x.getBoundingClientRect().left < 0)
        .map((x) => `${x.tagName} ${JSON.stringify(x.getBoundingClientRect())}`),
    ),
    "movimientos: dentro del diálogo",
  ).toEqual([]);
  await abrir(page, `/cuentas/movimientos/${M.soloLecturaId}`);
  await expect(page.getByRole("main")).toContainText("Solo lectura");
  await expect(page.getByRole("main")).toContainText(CUENTA_LARGA);
  await expect(page.getByRole("button", { name: "Anular movimiento" })).toHaveCount(0);
  expect(await sinScrollHorizontal(page), "movimientos: detalle en solo lectura").toBe(true);

  // F6-03c c44: editar, en gasto y en transferencia, con todo lo guardado ya puesto.
  for (const id of [M.gastoId, M.transferenciaId]) {
    await abrir(page, `/cuentas/movimientos/${id}/editar`);
    await expect(page.getByLabel("Monto")).toHaveValue("99.999.999,99");
    await expect(page.getByLabel("Nota")).toHaveValue(NOTA_LARGA);
    await expect(page.getByRole("main").getByText(CUENTA_LARGA).first()).toBeVisible();
    await expect(page.getByTestId("resumen")).toHaveText("No hay cambios para guardar.");
    expect(await sinScrollHorizontal(page), "movimientos: editar").toBe(true);
    // Con un cambio, el resumen lleva todos los nombres largos. No se guarda.
    await page.getByLabel("Monto").fill("1");
    await expect(page.getByTestId("resumen")).toContainText(CUENTA_LARGA);
    expect(await sinScrollHorizontal(page), "movimientos: editar con resumen").toBe(true);
  }

  // F6-03a c52: /movimiento/nuevo con todo elegido, en Gasto y en Transferir.
  const principal = page.getByRole("main");
  await abrir(page, `/movimiento/nuevo?cuenta=${cuenta.id}`);
  await expect(principal.getByText(CUENTA_LARGA).first()).toBeVisible();
  await page.getByLabel("Monto").fill("999.999.999,99");
  await page.getByLabel("Nota").fill("n".repeat(140));
  await page.getByRole("button", { name: "Buscar o ver todas" }).click();
  expect(await sinScrollHorizontal(page), "movimiento: lista de categorías").toBe(true);
  await page.getByRole("button", { name: CATEGORIA_LARGA, exact: true }).click();
  await page.getByRole("button", { name: SUBCATEGORIAS_LARGAS[0], exact: true }).click();
  // El servidor recorta el nombre visible a 60.
  await expect(page.getByTestId("resumen")).toContainText(
    `${CATEGORIA_LARGA} › ${SUBCATEGORIAS_LARGAS[0]} · ${CUENTA_LARGA} (${NOMBRE_ANA.slice(0, 60)})`,
  );
  await expect(page.getByRole("button", { name: "Guardar" })).toBeEnabled();
  expect(await sinScrollHorizontal(page), "movimiento: gasto").toBe(true);
  // Los cuatro tipos caben en una línea y ninguno se corta.
  const tipos = await page.getByTestId("tipo").evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      const texto = document.createRange();
      texto.selectNodeContents(e);
      const t = texto.getBoundingClientRect();
      return { arriba: r.top, dentro: r.left >= 0 && r.right <= 360, cabe: t.right <= r.right };
    }),
  );
  expect(tipos).toHaveLength(4);
  expect(new Set(tipos.map((t) => t.arriba)).size, "una línea").toBe(1);
  expect(
    tipos.every((t) => t.dentro && t.cabe),
    JSON.stringify(tipos),
  ).toBe(true);
  await page.getByRole("radio", { name: "Transferir" }).check();
  await page
    .getByRole("group", { name: "Hacia" })
    .getByRole("radio", { name: /De Beto/ })
    .check();
  await expect(page.getByTestId("resumen")).toContainText(`→ De Beto (${NOMBRE_BETO})`);
  expect(await sinScrollHorizontal(page), "movimiento: transferir").toBe(true);
  await contexto.close();

  // /empezar e /invitacion, con sesión pero sin espacio; la invitación es de otra dueña con espacio de 60 caracteres.
  const otra = await persona(browser, "tl-otra", NOMBRE_BETO);
  const o = await conSesion(browser, otra, ANCHO);
  await o.page.goto("/plan");
  const r = await o.page.request.post("/api/v1/spaces", {
    headers: { Origin: BASE },
    data: { name: ESPACIO_LARGO, seedCategories: [] },
  });
  expect(r.status()).toBe(201);
  const { spaceId } = (await r.json()) as { spaceId: string };
  const e14 = await o.page.request.post(`/api/v1/spaces/${spaceId}/invitations`, {
    headers: { Origin: BASE },
    data: {},
  });
  expect(e14.status()).toBe(201);
  const { token } = (await e14.json()) as { token: string };
  await o.contexto.close();
  if (!M.sola) throw new Error("falta la persona sola");
  const s = await conSesion(browser, M.sola, ANCHO);
  await abrir(s.page, "/empezar");
  await expect(s.page.getByTestId("identidad")).toBeVisible();
  expect(await sinScrollHorizontal(s.page), "/empezar").toBe(true);
  await s.page.goto(`/invitacion#t=${token}`);
  await expect(s.page.getByText(/te invita a/)).toBeVisible();
  expect(await sinScrollHorizontal(s.page), "/invitacion").toBe(true);
  await s.contexto.close();
});

test("51 · en /cuentas la caja del monto no se cruza con la del nombre ni con la del titular, y el monto se lee completo", async ({
  browser,
}) => {
  const { contexto, page } = await ana(browser);
  await abrir(page, "/cuentas");
  const filas = page.getByTestId("fila-cuenta");
  await expect(filas).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    const monto = await cuadro(page, "cuenta-monto", i);
    // y queda dentro de la pantalla (360 px), no empujado hacia afuera por un nombre largo
    expect(monto.x + monto.width, `dentro ${i}`).toBeLessThanOrEqual(360);
    // el monto no se parte: ocupa una sola línea
    expect(monto.height, `una línea ${i}`).toBeLessThan(28);
    expect(seCruzan(monto, await cuadro(page, "cuenta-nombre", i)), `nombre ${i}`).toBe(false);
    expect(seCruzan(monto, await cuadro(page, "cuenta-titular", i)), `titular ${i}`).toBe(false);
  }
  await expect(page.getByTestId("cuenta-monto").first()).toHaveText("$ 123.456.789,50");
  await expect(page.getByTestId("cuenta-monto").nth(1)).toHaveText("−$ 987.654.321,25");
  // la fila de titular también
  const resumen = page.getByTestId("fila-titular");
  await expect(resumen).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    const nombre = await resumen.nth(i).locator("span").first().boundingBox();
    const monto = await resumen.nth(i).locator("span").last().boundingBox();
    if (!nombre || !monto) throw new Error("sin cajas");
    expect(seCruzan(nombre, monto), `titular ${i}`).toBe(false);
  }
  await contexto.close();
});

test("52 · en /ajustes/espacio cada miembro muestra el nombre y, en otra línea, su rol completo", async ({
  browser,
}) => {
  const { contexto, page } = await ana(browser);
  await abrir(page, "/ajustes/espacio");
  const miembros = page.getByTestId("miembro");
  await expect(miembros).toHaveCount(2);
  const roles = new Set<string>();
  for (let i = 0; i < 2; i++) {
    const nombre = miembros.nth(i).getByTestId("miembro-nombre");
    const rol = miembros.nth(i).getByTestId("miembro-rol");
    roles.add((await rol.textContent())?.trim() ?? "");
    const a = await nombre.boundingBox();
    const b = await rol.boundingBox();
    if (!a || !b) throw new Error("sin cajas");
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 1);
    expect(a.x + a.width).toBeLessThanOrEqual(360);
  }
  expect([...roles].sort()).toEqual(["Colaborador", "Propietario"]);
  await contexto.close();
});

test("53 · los títulos de las tarjetas son encabezados (h2) y los subtítulos h3", async ({
  browser,
}) => {
  const { contexto, page } = await ana(browser);
  await abrir(page, "/cuentas");
  await expect(
    page.getByRole("heading", { level: 2, name: "Saldo total", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Cuentas", exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 3, name: "Archivadas (1)", exact: true }),
  ).toBeVisible();
  await abrir(page, "/ajustes/espacio");
  await expect(
    page.getByRole("heading", { level: 2, name: ESPACIO_LARGO, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 3, name: "Miembros", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Nombre del espacio", { exact: true })).toHaveCount(0);
  await abrir(page, "/ajustes");
  await expect(
    page.getByRole("heading", { level: 2, name: "Tu cuenta", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Tu correo", { exact: true })).toHaveCount(0);
  await contexto.close();
});
