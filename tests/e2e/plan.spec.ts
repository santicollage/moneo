/**
 * E2E · Ver el Plan (F6-04a; casos 1 a 3, 5, 6, 9 a 28 y 30 a 33). El 29 está fuera de F6-04a por decisión del autor.
 *
 * Contra la app y el Supabase LOCAL con Mailpit, con personas propias. Todo se arma por la API en UN `beforeAll` y ninguna
 * prueba lo cambia. Ana tiene cifras en los cinco estados; Leo, un espacio sin plata con muchas categorías. El descuadre no se
 * puede provocar por la API: esos casos cambian solo `consistency` en la respuesta de E-41.
 * El pool `dueno` NO se cierra aquí. Sin `describe.serial` ni pausas fijas. Los meses salen de la fecha de hoy.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { mostrarPeriodo, periodoAnterior, periodoSiguiente } from "../../src/app/_cliente/fechas";
import { abrir, BASE, reiniciarContadorIp } from "./_ayudantes";
import {
  archivarCategoriaPorApi,
  categoriaPorApi,
  conSesion,
  cuentaPorApi,
  hoyBogota,
  movimientoPorApi,
  personaConEspacio,
  quitarPersonas,
  type CategoriaApi,
  type Persona,
} from "./_personas";

const HOY = hoyBogota();
const MES = HOY.slice(0, 7);
const PASADO = periodoAnterior(MES);
const nombreDe = (mes: string) => {
  const t = mostrarPeriodo(mes);
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const RUTA_PLAN = /\/api\/v1\/spaces\/[^/]+\/plan\/\d{4}-\d{2}$/;
const LARGA = "Mantenimiento de la casa de los abuelos"; // 39 caracteres
const ESCRITORIO = { width: 1280, height: 800 };
const AVISO = { fondo: "rgb(244, 221, 169)", letra: "rgb(115, 66, 15)" };
const PELIGRO = { fondo: "rgb(242, 210, 194)", letra: "rgb(122, 40, 18)" };

type Mundo = {
  ana: Persona;
  leo: Persona;
  mercado: CategoriaApi;
  transporte: CategoriaApi;
  arriendo: CategoriaApi;
  salidas: CategoriaApi;
  viajes: CategoriaApi;
  cdt: CategoriaApi;
  mascota: CategoriaApi;
  antigua: CategoriaApi;
};
let mundo: Mundo | undefined;
const M = (): Mundo => {
  if (!mundo) throw new Error("falta el mundo");
  return mundo;
};

async function asignar(page: Page, spaceId: string, categoryId: string, amount: string) {
  const r = await page.request.put(
    `/api/v1/spaces/${spaceId}/plan/${MES}/allocations/${categoryId}`,
    { headers: { Origin: BASE }, data: { amount, version: null } },
  );
  expect(r.status()).toBe(200);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const a = await personaConEspacio(browser, "plan-ana", "Ana");
  const { page, spaceId, profileId } = a;
  const cuenta = await cuentaPorApi(page, spaceId, profileId, {
    name: "Nequi",
    openedOn: `${PASADO}-01`,
  });
  const nueva = (name: string, grupo: CategoriaApi["group"]) =>
    categoriaPorApi(page, spaceId, name, grupo);
  const mercado = await nueva("Mercado", "needs");
  const transporte = await nueva("Transporte", "needs");
  const arriendo = await nueva("Arriendo", "needs");
  const salidas = await nueva("Salidas", "wants");
  const viajes = await nueva("Viajes", "savings");
  const cdt = await nueva("CDT", "investment");
  const mascota = await nueva("Mascota", "wants");
  const antigua = await nueva("Antigua", "wants");

  const mover = (cuerpo: Record<string, unknown>) =>
    movimientoPorApi(page, spaceId, { accountId: cuenta.id, ...cuerpo });
  await mover({ kind: "income", amount: "1000000.00" });
  for (const c of [mercado, transporte, arriendo, salidas]) {
    await asignar(page, spaceId, c.id, "100000.00");
  }
  await asignar(page, spaceId, mascota.id, "5000.00");
  for (const [c, amount] of [
    [mercado, "10000.00"],
    [transporte, "90000.00"],
    [arriendo, "100000.00"],
    [salidas, "120000.00"],
    [mascota, "5000.00"],
  ] as const) {
    await mover({ kind: "expense", amount, categoryId: c.id });
  }
  await archivarCategoriaPorApi(page, spaceId, mascota); // con cifras: se sigue viendo
  await archivarCategoriaPorApi(page, spaceId, antigua); // en cero: no sale
  await a.contexto.close();

  const l = await personaConEspacio(browser, "plan-leo", "Leo");
  await categoriaPorApi(l.page, l.spaceId, LARGA, "needs");
  for (let i = 1; i <= 19; i++) {
    await categoriaPorApi(l.page, l.spaceId, `Categoría ${String(i).padStart(2, "0")}`, "needs");
  }
  await l.contexto.close();

  mundo = {
    ana: a.persona,
    leo: l.persona,
    mercado,
    transporte,
    arriendo,
    salidas,
    viajes,
    cdt,
    mascota,
    antigua,
  };
});

test.beforeEach(async () => {
  await reiniciarContadorIp();
});
test.afterAll(async () => {
  await quitarPersonas();
});

async function como(
  browser: Browser,
  p: Persona,
  hacer: (page: Page) => Promise<void>,
  tamano?: { width: number; height: number },
) {
  const s = await conSesion(browser, p, tamano);
  try {
    await hacer(s.page);
  } finally {
    // Una respuesta alterada que siga en vuelo al cerrar no debe caerle a la prueba siguiente.
    await s.page.unrouteAll({ behavior: "ignoreErrors" });
    await s.contexto.close();
  }
}
const comoAna = (browser: Browser, hacer: (page: Page) => Promise<void>) =>
  como(browser, M().ana, hacer);

const texto = async (l: ReturnType<Page["locator"]>) =>
  (await l.innerText()).replaceAll("\u00a0", " ");
const franja = (page: Page) => page.getByTestId("franja");
const mesVisible = (page: Page) => page.getByTestId("mes");
const fila = (page: Page, nombre: string) =>
  page.getByTestId("fila").filter({ has: page.getByText(nombre, { exact: true }) });
const hoja = (page: Page) => page.getByTestId("hoja-categoria");
const sinCifras = async (page: Page) => expect(page.locator("main")).not.toContainText("$");
const pintado = async (page: Page) => expect(franja(page)).toBeVisible();

/** Cambia la respuesta de E-41 (solo para lo que la API no puede provocar). */
async function alterarPlan(page: Page, cambio: (plan: Record<string, unknown>) => void) {
  await page.route(RUTA_PLAN, async (route) => {
    const r = await route.fetch();
    const plan = (await r.json()) as Record<string, unknown>;
    cambio(plan);
    await route.fulfill({ response: r, json: plan });
  });
}
/** Deja pendiente un obligatorio (la asignación) para que Ana siga viendo «Primeros pasos». */
const sinAsignacion = (page: Page) =>
  alterarPlan(page, (p) => {
    if (p.setup) (p.setup as { hasAllocations: boolean }).hasAllocations = false;
  });
/** TanStack Query vuelve a pedir al recuperar el foco. */
const volverALaPestana = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));

test("c1 sin ?mes= sale el mes del servidor aunque el reloj del teléfono vaya en el siguiente", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    await page.clock.setFixedTime(new Date(`${periodoSiguiente(MES)}-15T12:00:00Z`));
    await abrir(page, "/plan");
    await expect(mesVisible(page)).toHaveText(nombreDe(MES));
    await pintado(page);
  });
});

test("c2 c3 ?mes= manda, la flecha siguiente no sale en el mes actual y desde uno pasado llega a él", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan?mes=2026-11");
    await expect(mesVisible(page)).toHaveText("Noviembre 2026");
    await abrir(page, `/plan?mes=${PASADO}`);
    await page.getByRole("link", { name: "Mes siguiente" }).click();
    await expect(mesVisible(page)).toHaveText(nombreDe(MES));
    await expect(page.getByRole("link", { name: "Mes siguiente" })).toHaveCount(0);
    await page.getByRole("link", { name: "Mes anterior" }).click();
    await expect(page).toHaveURL(`${BASE}/plan?mes=${PASADO}`);
    await expect(mesVisible(page)).toHaveText(nombreDe(PASADO));
  });
});

const RUTA_CONTEXTO = /\/api\/v1\/spaces\/[^/]+\/movement-entry-context$/;
const FUERA = "Ese mes está fuera del rango permitido. Elige otro.";

test("c2 un mes fuera de rango dice que se elija otro y enlaza al actual según el servidor", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    // El teléfono va un mes adelantado: el mes del enlace lo pone E-28.
    await page.clock.setFixedTime(new Date(`${periodoSiguiente(MES)}-15T12:00:00Z`));
    // 2000-01 es el primer mes permitido: se ve como cualquier otro.
    await abrir(page, "/plan?mes=2000-01");
    await expect(mesVisible(page)).toHaveText("Enero 2000");
    await pintado(page); // la franja solo existe con la respuesta de E-41
    await expect(page.getByText(FUERA)).toHaveCount(0);
    for (const mes of ["1999-12", periodoSiguiente(MES)]) {
      await abrir(page, `/plan?mes=${mes}`);
      await expect(page.getByText(FUERA)).toBeVisible();
      await sinCifras(page);
      await expect(page.getByRole("link", { name: `Ir a ${mostrarPeriodo(MES)}` })).toHaveAttribute(
        "href",
        `/plan?mes=${MES}`,
      );
    }
    await page.getByRole("link", { name: `Ir a ${mostrarPeriodo(MES)}` }).click();
    await expect(page).toHaveURL(`${BASE}/plan?mes=${MES}`);
    await pintado(page);
  });
});

test("c2 fuera de rango y sin poder leer el mes actual: «Reintentar» y ningún enlace", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    await page.route(RUTA_CONTEXTO, (route) => route.abort());
    await abrir(page, `/plan?mes=${periodoSiguiente(MES)}`);
    await expect(page.getByText(FUERA)).toBeVisible();
    await expect(page.getByRole("button", { name: "Reintentar" })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Ir a / })).toHaveCount(0);
    await page.unroute(RUTA_CONTEXTO);
    await page.getByRole("button", { name: "Reintentar" }).click();
    await expect(page.getByRole("link", { name: `Ir a ${mostrarPeriodo(MES)}` })).toBeVisible();
  });
});

test("c5 con E-41 caído sale el error sin ninguna cifra anterior, y «Reintentar» recupera", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    await pintado(page);
    await page.route(RUTA_PLAN, (route) => route.abort());
    // La misma pantalla vuelve a pedir: lo que ya se veía no se queda.
    await volverALaPestana(page);
    await expect(page.getByText("No pudimos cargar el plan.")).toBeVisible();
    await expect(page.getByText("Revisa tu conexión e intenta de nuevo.")).toBeVisible();
    await sinCifras(page);
    await page.unroute(RUTA_PLAN);
    await page.getByRole("button", { name: "Reintentar" }).click();
    await pintado(page);
    // Y al cambiar de mes y volver, tampoco.
    await page.route(RUTA_PLAN, (route) => route.abort());
    await page.getByRole("link", { name: "Mes anterior" }).click();
    await expect(page.getByText("No pudimos cargar el plan.")).toBeVisible();
    await sinCifras(page);
    await page.unroute(RUTA_PLAN);
    await page.getByRole("button", { name: "Reintentar" }).click();
    await pintado(page);
    // Con E-41 sin responder, el mes al que se vuelve no enseña lo que tenía antes.
    let soltar = () => {};
    const retenida = new Promise<void>((r) => (soltar = r));
    await page.route(RUTA_PLAN, async (route) => {
      await retenida;
      await route.abort();
    });
    await page.goBack();
    await expect(mesVisible(page)).toHaveText(nombreDe(MES));
    await expect(page.getByRole("status", { name: "Cargando el plan" })).toBeVisible();
    await sinCifras(page);
    // Las flechas siguen mientras carga y si falla.
    await expect(page.getByRole("link", { name: "Mes anterior" })).toBeVisible();
    soltar();
    await expect(page.getByText("No pudimos cargar el plan.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Mes anterior" })).toBeVisible();
  });
});

test("c6 sin conexión sale la misma pantalla y el navegador no guarda ninguna cifra", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    await pintado(page);
    const guardado = await page.evaluate(async () => {
      const pedido = <T>(r: IDBRequest<T>) =>
        new Promise<T>((ok, mal) => {
          r.onsuccess = () => ok(r.result);
          r.onerror = () => mal(r.error);
        });
      const contenido: unknown[] = [{ ...localStorage }, { ...sessionStorage }];
      for (const { name } of await indexedDB.databases()) {
        const base = await pedido(indexedDB.open(name ?? ""));
        for (const almacen of Array.from(base.objectStoreNames)) {
          contenido.push(await pedido(base.transaction(almacen).objectStore(almacen).getAll()));
        }
        base.close();
      }
      for (const nombre of await caches.keys()) {
        const cache = await caches.open(nombre);
        for (const peticion of await cache.keys()) {
          contenido.push(peticion.url, await (await cache.match(peticion))?.text());
        }
      }
      return JSON.stringify(contenido);
    });
    expect(guardado).not.toMatch(/595\.?000|unassigned|Mercado/);
    await page.context().setOffline(true);
    await volverALaPestana(page);
    await expect(page.getByText("No pudimos cargar el plan.")).toBeVisible();
    await sinCifras(page);
  });
});

test("c8 c11 c16 sin plata y sin sobregiros: «✓ Todo asignado», sin banner y solo el grupo con categorías", async ({
  browser,
}) => {
  await como(browser, M().leo, async (page) => {
    await abrir(page, "/plan");
    await expect(franja(page)).toHaveText("✓ Todo asignado");
    await expect(page.getByTestId("banner-sobregiro")).toHaveCount(0);
    await expect(page.getByTestId("grupo")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 2, name: "Necesidades" })).toBeVisible();
    await expect(page.getByText("Deseos", { exact: true })).toHaveCount(0);
  });
});

test("c7 c9 la franja con plata sin asignar no enlaza, y en negativo dice que se asignó de más", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    await expect(franja(page)).toBeVisible();
    expect(await texto(franja(page))).toBe("$ 595.000 sin asignar · Asígnalos a una categoría");
    await expect(franja(page).getByRole("link")).toHaveCount(0);
    await expect(franja(page).getByRole("button")).toHaveCount(0);
    await alterarPlan(page, (p) => {
      p.unassigned = "-30000.00";
    });
    const banner = page.getByTestId("banner-de-mas");
    for (const ruta of ["/plan", `/plan?mes=${PASADO}`]) {
      await abrir(page, ruta);
      await expect(banner).toBeVisible();
      expect(await texto(banner)).toBe("⊘ Asignaste $ 30.000 más de lo que tienes");
      await expect(banner).toHaveCSS("background-color", PELIGRO.fondo);
      await expect(banner).toHaveCSS("color", PELIGRO.letra);
      await expect(banner.getByRole("link")).toHaveCount(0);
      await expect(banner.getByRole("button")).toHaveCount(0);
      await expect(franja(page)).toHaveCount(0);
    }
  });
});

test("c10 el banner de sobregiro nombra las categorías y cada nombre abre su hoja", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    const banner = page.getByTestId("banner-sobregiro");
    await expect(banner).toContainText("⊘ 1 en sobregiro:");
    await alterarPlan(page, (p) => {
      const grupos = p.groups as { categories: { name: string; status: string }[] }[];
      for (const c of grupos.flatMap((g) => g.categories)) {
        if (c.name === "Mercado") c.status = "overspent";
      }
      p.overspentCount = 2;
    });
    await abrir(page, "/plan");
    await expect(banner).toHaveText(/^⊘ 2 en sobregiro:\s*Mercado\s*,\s*Salidas$/);
    await banner.getByRole("button", { name: "Salidas" }).click();
    await expect(hoja(page)).toBeVisible();
    await expect(hoja(page).getByRole("heading", { name: "Salidas" })).toBeVisible();
    await expect(page).toHaveURL(`${BASE}/plan?categoria=${M().salidas.id}`);
  });
});

test("c12 c13 c14 el descuadre sale solo en el mes actual y con diferencia", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    const banner = page.getByTestId("banner-descuadre");
    let consistency: unknown = {
      totalBalance: "5000.00",
      unassignedPlusAvailable: "0.00",
      difference: "5000.00",
    };
    await alterarPlan(page, (p) => {
      p.consistency = consistency;
    });
    await abrir(page, "/plan");
    await expect(banner).toBeVisible();
    expect(await texto(banner)).toBe(
      "⊘ Las cuentas y el plan no cuadran por $ 5.000. Es un error de Moneo, no tuyo. Repórtalo.",
    );
    await expect(banner.getByRole("button")).toHaveCount(0);
    await expect(banner.getByRole("link")).toHaveCount(0);
    await abrir(page, `/plan?mes=${PASADO}`); // la diferencia sigue viniendo, pero es otro mes
    await pintado(page);
    await expect(banner).toHaveCount(0);
    for (const caso of [
      { totalBalance: "1.00", unassignedPlusAvailable: "1.00", difference: "0.00" },
      null,
    ]) {
      consistency = caso;
      await abrir(page, "/plan");
      await pintado(page);
      await expect(banner).toHaveCount(0);
    }
  });
});

test("c15 los cuatro grupos en su orden, cada uno con su color y su nombre", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    await expect(page.getByTestId("grupo").getByRole("heading", { level: 2 })).toHaveText([
      "Necesidades",
      "Deseos",
      "Ahorro",
      "Inversión",
    ]);
    const colores = await page
      .getByTestId("color-grupo")
      .evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
    expect(colores).toEqual([
      "rgb(44, 76, 99)",
      "rgb(176, 96, 46)",
      "rgb(75, 122, 116)",
      "rgb(110, 102, 80)",
    ]);
  });
});

test("c17 cada estado con su texto y su barra; sin fondos no hay barra", async ({ browser }) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    for (const [nombre, esperado, tono, ancho, color] of [
      ["Mercado", "quedan $ 90.000", "normal", 0.1, "rgb(31, 52, 73)"],
      ["Transporte", "⚠ Queda $ 10.000", "umbral", 0.9, "rgb(143, 89, 19)"],
      ["Arriendo", "✓ Usado completo", "completa", 1, "rgb(79, 91, 103)"],
      ["Salidas", "⊘ Sobregiro −$ 20.000", "sobregiro", 1, "rgb(154, 58, 26)"],
    ] as const) {
      await expect(fila(page, nombre)).toBeVisible();
      expect(await texto(fila(page, nombre)), nombre).toContain(esperado);
      await expect(fila(page, nombre).getByTestId("barra"), nombre).toHaveAttribute(
        "data-tono",
        tono,
      );
      const [parte, pintura] = await fila(page, nombre)
        .getByTestId("barra")
        .evaluate((b) => {
          const lleno = b.firstElementChild as HTMLElement;
          return [
            lleno.getBoundingClientRect().width / b.getBoundingClientRect().width,
            getComputedStyle(lleno).backgroundColor,
          ] as const;
        });
      expect(parte, nombre).toBeCloseTo(ancho, 1);
      expect(pintura, nombre).toBe(color);
    }
    for (const [nombre, fondo, letra] of [
      ["Transporte", AVISO.fondo, AVISO.letra],
      ["Salidas", PELIGRO.fondo, PELIGRO.letra],
    ] as const) {
      const estado = fila(page, nombre).getByTestId("estado");
      await expect(estado, nombre).toHaveCSS("background-color", fondo);
      await expect(estado, nombre).toHaveCSS("color", letra);
    }
    for (const nombre of ["Mercado", "Arriendo", "Viajes"]) {
      await expect(fila(page, nombre).getByTestId("estado"), nombre).toHaveCSS(
        "background-color",
        "rgba(0, 0, 0, 0)",
      );
    }
    await expect(fila(page, "Viajes")).toContainText("Sin fondos este mes");
    await expect(fila(page, "Viajes").getByTestId("barra")).toHaveCount(0);
  });
});

test("c18 la archivada con cifras sale y la archivada en cero no", async ({ browser }) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    await expect(fila(page, "Mascota")).toBeVisible();
    await expect(fila(page, "Antigua")).toHaveCount(0);
  });
});

test("c19 con 20 categorías se llega a la última y el aviso de deslizar se va al final", async ({
  browser,
}) => {
  await como(browser, M().leo, async (page) => {
    await abrir(page, "/plan");
    await expect(page.getByTestId("fila")).toHaveCount(20);
    const aviso = page.getByText("Desliza para ver más ↓");
    await expect(aviso).toBeVisible();
    const ultima = page.getByTestId("fila").last();
    await expect(ultima).not.toBeInViewport();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(ultima).toBeInViewport();
    await expect(aviso).toBeHidden();
    await ultima.click(); // no la tapan ni la píldora ni el «+»
    await expect(hoja(page)).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
  });
});

test("c20 c21 la fila abre la hoja en un Drawer con las cifras y las tres acciones", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    await fila(page, "Mercado").click();
    await expect(hoja(page)).toHaveAttribute("data-slot", "drawer-popup");
    const t = await texto(hoja(page));
    for (const parte of ["Mercado", "Necesidades", "quedan $ 90.000"]) expect(t).toContain(parte);
    await expect(hoja(page).locator("dt")).toHaveText(["Asignado", "Gastado", "Disponible"]);
    const cifras = (await hoja(page).locator("dd").allInnerTexts()).map((x) =>
      x.replaceAll("\u00a0", " "),
    );
    expect(cifras).toEqual(["$ 100.000", "$ 10.000", "$ 90.000"]);
    await expect(hoja(page).getByRole("link", { name: "Registrar gasto" })).toHaveCSS(
      "background-color",
      "rgb(63, 255, 220)",
    );
    await expect(hoja(page).getByRole("link", { name: "Ver movimientos" })).not.toHaveCSS(
      "background-color",
      "rgb(63, 255, 220)",
    );
    for (const nombre of ["Registrar gasto", "Ver movimientos", "Editar categoría"]) {
      await expect(hoja(page).getByRole("link", { name: nombre })).toBeVisible();
    }
    await expect(hoja(page).getByRole("link", { name: "Editar categoría" })).toHaveAttribute(
      "href",
      `/plan/categorias/${M().mercado.id}`,
    );
  });
});

test("c20 la hoja dice lo mismo que la fila en umbral y en sobregiro", async ({ browser }) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    for (const [nombre, esperado, colores] of [
      ["Transporte", "⚠ Queda $ 10.000", AVISO],
      ["Salidas", "⊘ Sobregiro −$ 20.000", PELIGRO],
    ] as const) {
      await fila(page, nombre).click();
      const estado = hoja(page).getByTestId("estado");
      await expect(estado).toBeVisible();
      expect(await texto(estado)).toBe(esperado);
      await expect(estado).toHaveCSS("background-color", colores.fondo);
      await expect(estado).toHaveCSS("color", colores.letra);
      await hoja(page).getByRole("button", { name: "Cerrar" }).click();
      await expect(hoja(page)).toHaveCount(0);
    }
  });
});

test("c17 a 360 px un sobregiro de siete cifras no se corta ni desplaza la página", async ({
  browser,
}) => {
  await como(
    browser,
    M().leo,
    async (page) => {
      await alterarPlan(page, (p) => {
        const grupos = p.groups as { categories: Record<string, string>[] }[];
        const c = grupos.flatMap((g) => g.categories).find((x) => x.name === LARGA);
        if (c) Object.assign(c, { status: "overspent", available: "-9999999.00" });
        p.overspentCount = 1;
        p.unassigned = "-9999999.00";
      });
      await abrir(page, "/plan");
      const cabe = async (l: ReturnType<Page["locator"]>) => {
        await expect(l).toBeVisible();
        const caja = await l.boundingBox();
        expect(caja?.x).toBeGreaterThanOrEqual(0);
        expect((caja?.x ?? 0) + (caja?.width ?? 0)).toBeLessThanOrEqual(360);
        expect(await l.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      };
      const sinDesplazar = async () =>
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          ),
        ).toBe(true);
      await cabe(fila(page, LARGA).getByTestId("estado"));
      await cabe(page.getByTestId("banner-de-mas"));
      await sinDesplazar();
      await fila(page, LARGA).click();
      await cabe(hoja(page).getByTestId("estado"));
      await sinDesplazar();
    },
    { width: 360, height: 800 },
  );
});

test("c20 en escritorio el plan es una tabla y la fila abre la misma hoja en un Dialog", async ({
  browser,
}) => {
  await como(
    browser,
    M().ana,
    async (page) => {
      await abrir(page, "/plan");
      const necesidades = page.getByTestId("grupo").first();
      for (const columna of ["Categoría", "Asignado", "Gastado", "Disponible"]) {
        await expect(necesidades.getByTestId("columnas").getByText(columna)).toBeVisible();
      }
      const celdas = fila(page, "Mercado").getByTestId("cifra");
      const cifras = (await celdas.allInnerTexts()).map((x) => x.replaceAll("\u00a0", " "));
      expect(cifras.map((x) => x.replace(/^\D*?(?=\$)/, ""))).toEqual([
        "$ 100.000",
        "$ 10.000",
        "$ 90.000",
      ]);
      // Cada cifra cae bajo su encabezado, en todas las filas del grupo.
      const borde = async (l: ReturnType<Page["locator"]>) => {
        const caja = await l.boundingBox();
        return Math.round((caja?.x ?? 0) + (caja?.width ?? 0));
      };
      for (const [i, columna] of ["Asignado", "Gastado", "Disponible"].entries()) {
        const derecha = await borde(necesidades.getByTestId("columnas").getByText(columna));
        for (const f of await necesidades.getByTestId("fila").all()) {
          expect(await borde(f.getByTestId("cifra").nth(i)), columna).toBe(derecha);
        }
      }
      await fila(page, "Mercado").click();
      await expect(hoja(page)).toHaveAttribute("data-slot", "dialog-popup");
      await expect(hoja(page).getByRole("link", { name: "Registrar gasto" })).toBeVisible();
      await expect(page.locator("main input")).toHaveCount(0); // sin edición en la celda
    },
    ESCRITORIO,
  );
});

test("c22 «Registrar gasto» abre el formulario con la categoría puesta", async ({ browser }) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    await fila(page, "Mercado").click();
    await hoja(page).getByRole("link", { name: "Registrar gasto" }).click();
    await expect(page).toHaveURL(`${BASE}/movimiento/nuevo?tipo=gasto&categoria=${M().mercado.id}`);
    await expect(page.getByRole("radio", { name: "Gasto" })).toBeChecked();
    await expect(page.getByRole("button", { name: "Quitar" })).toBeVisible();
    await expect(page.getByText("Mercado", { exact: true })).toBeVisible();
    for (const id of [M().mascota.id, "00000000-0000-4000-8000-000000000000", "hola"]) {
      await abrir(page, `/movimiento/nuevo?tipo=gasto&categoria=${id}`);
      await expect(page.getByRole("button", { name: "Buscar o ver todas" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Quitar" })).toHaveCount(0);
    }
  });
});

test("c23 en un mes pasado la hoja no ofrece «Registrar gasto»", async ({ browser }) => {
  await comoAna(browser, async (page) => {
    await abrir(page, `/plan?mes=${PASADO}`);
    await fila(page, "Mercado").click();
    await expect(hoja(page).getByRole("link", { name: "Ver movimientos" })).toBeVisible();
    await expect(hoja(page).getByRole("link", { name: "Editar categoría" })).toBeVisible();
    await expect(hoja(page).getByRole("link", { name: "Registrar gasto" })).toHaveCount(0);
  });
});

test("c24 la archivada es de solo lectura", async ({ browser }) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    await fila(page, "Mascota").click();
    await expect(hoja(page)).toBeVisible();
    await expect(hoja(page).getByRole("link", { name: "Registrar gasto" })).toHaveCount(0);
    await hoja(page).getByRole("link", { name: "Editar categoría" }).click();
    await expect(page).toHaveURL(`${BASE}/plan/categorias/${M().mascota.id}`);
  });
});

test("c25 «Ver movimientos» abre la lista con la categoría y el mes de la hoja", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    await fila(page, "Mercado").click();
    await hoja(page).getByRole("link", { name: "Ver movimientos" }).click();
    await expect(page).toHaveURL(
      `${BASE}/cuentas/movimientos?mes=${MES}&categoria=${M().mercado.id}`,
    );
    const chips = page.getByRole("list", { name: "Filtros activos" });
    await expect(chips).toContainText(nombreDe(MES));
    await expect(chips).toContainText("Mercado");
    await expect(page.getByTestId("grupo-dia").getByRole("listitem")).toHaveCount(1);
    await abrir(page, `/plan?mes=${PASADO}`);
    await fila(page, "Mercado").click();
    await expect(hoja(page).getByRole("link", { name: "Ver movimientos" })).toHaveAttribute(
      "href",
      `/cuentas/movimientos?mes=${PASADO}&categoria=${M().mercado.id}`,
    );
  });
});

test("c26 cerrar la hoja con el botón o con el atrás no cambia el mes", async ({ browser }) => {
  await comoAna(browser, async (page) => {
    const url = `${BASE}/plan?mes=${PASADO}`;
    await abrir(page, `/plan?mes=${PASADO}`);
    await fila(page, "Mercado").click();
    await hoja(page).getByRole("button", { name: "Cerrar" }).click();
    await expect(hoja(page)).toHaveCount(0);
    await expect(page).toHaveURL(url);
    await fila(page, "Mercado").click();
    await expect(hoja(page)).toBeVisible();
    await page.goBack();
    await expect(hoja(page)).toHaveCount(0);
    await expect(page).toHaveURL(url);
    // Con la hoja ya en la URL al cargar, cerrar tampoco cambia de mes.
    await abrir(page, `/plan?mes=${PASADO}&categoria=${M().mercado.id}`);
    await hoja(page).getByRole("button", { name: "Cerrar" }).click();
    await expect(page).toHaveURL(url);
    await expect(mesVisible(page)).toHaveText(nombreDe(PASADO));
  });
});

test("c27 c28 c31 el mes pasado lo dice y enlaza al siguiente; el actual no", async ({
  browser,
}) => {
  await comoAna(browser, async (page) => {
    await sinAsignacion(page);
    await abrir(page, "/plan");
    await pintado(page);
    await expect(page.getByTestId("banner-pasado")).toHaveCount(0);
    await expect(page.getByTestId("primeros-pasos")).toBeVisible();
    await abrir(page, `/plan?mes=${PASADO}`);
    const banner = page.getByTestId("banner-pasado");
    await expect(banner).toContainText(
      `Estás viendo ${mostrarPeriodo(PASADO)}. Los cambios aquí se arrastran a ${mostrarPeriodo(MES)}.`,
    );
    await expect(page.getByTestId("primeros-pasos")).toHaveCount(0);
    await banner.getByRole("link", { name: `Ir a ${mostrarPeriodo(MES)}` }).click();
    await expect(mesVisible(page)).toHaveText(nombreDe(MES));
    await pintado(page);
  });
});

test("c30 con los cuatro obligatorios y sin pareja, «Primeros pasos» no sale", async ({
  browser,
}) => {
  // Ana tiene un solo miembro, cuentas, categorías, ingreso y asignación.
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    await pintado(page);
    await expect(page.getByTestId("primeros-pasos")).toHaveCount(0);
  });
});

const PASOS = [
  "Invitar a tu pareja",
  "Crear las cuentas",
  "Revisar categorías",
  "Registrar el ingreso del mes",
  "Asignar el ingreso",
];

test("c30 c32 «Primeros pasos» marca lo hecho y no enlaza", async ({ browser }) => {
  const revisar = async (p: Persona, marcas: string[], antes?: (page: Page) => Promise<void>) =>
    como(browser, p, async (page) => {
      await antes?.(page);
      await abrir(page, "/plan");
      const lista = page.getByTestId("primeros-pasos");
      await expect(lista.getByRole("heading", { name: "Primeros pasos" })).toBeVisible();
      const items = lista.getByRole("listitem");
      await expect(items).toHaveCount(5);
      for (const [i, paso] of PASOS.entries()) {
        await expect(items.nth(i)).toContainText(paso);
        await expect(items.nth(i)).toContainText(marcas[i] ?? "");
      }
      await expect(lista.getByRole("link")).toHaveCount(0);
      if (marcas[4] === "☐") {
        await expect(items.nth(4)).toContainText("después del ingreso");
      } else {
        await expect(items.nth(4)).not.toContainText("después del ingreso");
      }
    });
  await revisar(M().ana, ["☐", "☑", "☑", "☑", "☐"], sinAsignacion);
  await revisar(M().leo, ["☐", "☐", "☑", "☐", "☐"]);
});

test("c33 todo botón y enlace tiene nombre, y el «+» mide al menos 44 px", async ({ browser }) => {
  await comoAna(browser, async (page) => {
    await abrir(page, "/plan");
    await pintado(page);
    for (const rol of ["button", "link"] as const) {
      const todos = page.locator("main").getByRole(rol);
      expect(await todos.count()).toBeGreaterThan(0);
      for (const uno of await todos.all()) await expect(uno).toHaveAccessibleName(/\S/);
    }
    const mas = await page.getByRole("link", { name: "Nuevo movimiento" }).boundingBox();
    expect(mas?.width).toBeGreaterThanOrEqual(44);
    expect(mas?.height).toBeGreaterThanOrEqual(44);
  });
});
