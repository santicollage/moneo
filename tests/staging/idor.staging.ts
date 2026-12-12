/**
 * F5-07a · MANUAL contra staging real (`node scripts-local/staging.mjs tests/staging/idor.staging.ts`).
 * Casos 6–10: IDOR con ids de OTRO espacio (R3, §5.4 puntos 1 y 2). Pr, dueño de X, usa ids de Y (de Ot) y la respuesta tiene
 * que ser idéntica a la de un UUID inventado; y nada cambia en Y.
 *
 * Nunca imprime cookies, tokens, correos ni cuerpos: un fallo dice ruta, sujeto, esperado, obtenido, `code` y `requestId`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CABECERA_IDEMPOTENCIA as CABECERA } from "../../src/contracts/movements";
import { RUTAS, type DefinicionRuta } from "../../src/contracts/shared/routes";
import { codificarCursor } from "../../src/server/shared/http/cursor";
import {
  crearCliente,
  describir,
  esDenegadoExacto,
  idInventado,
  mismaRespuesta,
  Recolector,
  type Respuesta,
} from "./_cliente";
import { exigirStaging } from "./_guardia";
import {
  abrirMundo,
  instantaneaY,
  leerRecursosY,
  type EstadoRecursosY,
  type IdsEspacio,
  type Mundo,
} from "./_mundo";
import { cuerpoValidoSobreY, paramsDe, parametrosDeRecurso, peticionDe } from "./_rutas";

// La guardia va primero: si el origen no es el de staging, no se crea el cliente ni se hace ninguna petición.
exigirStaging();
const cliente = crearCliente();

let mundo: Mundo;
let antesY: Record<string, string>;
let recursosY: EstadoRecursosY;
beforeAll(async () => {
  mundo = await abrirMundo(cliente, { sujetos: ["Pr", "Ot"], renovacionesY: 1 });
  recursosY = await leerRecursosY(cliente, mundo.sesiones.Ot!, mundo.Y, mundo.periodo);
  antesY = await instantaneaY(cliente, mundo.sesiones.Ot!, mundo.Y.spaceId, mundo.periodo);
});

const TODAS: readonly DefinicionRuta[] = Object.values(RUTAS);
/** Las rutas con un parámetro de recurso (cuenta, movimiento, categoría, subcategoría o invitación): salen del registro. */
const RUTAS_DE_RECURSO = TODAS.filter((d) => parametrosDeRecurso(d).length > 0);

const pares = new Map<string, { conY: Respuesta; conInventado: Respuesta }>();
const base = () => `/api/v1/spaces/${mundo.X.spaceId}`;

describe("c6 [mismo id, otro espacio] ids de Y en rutas de X", () => {
  it("el registro tiene rutas con parámetros de recurso (no vacuidad)", () => {
    expect(RUTAS_DE_RECURSO.length).toBeGreaterThanOrEqual(18);
  });

  it.each(RUTAS_DE_RECURSO.map((d) => [d.id, d.method, d.path, d] as const))(
    "%s %s %s: el id de Y y un UUID inventado dan lo mismo",
    async (_id, _metodo, _path, def) => {
      const parametros = parametrosDeRecurso(def);
      const conY = { ...paramsDe(mundo.X, mundo.periodo) };
      const conInventado = { ...paramsDe(mundo.X, mundo.periodo) };
      for (const p of parametros) {
        conY[p] = mundo.Y[p as keyof IdsEspacio];
        conInventado[p] = idInventado();
      }
      const escritura = def.method !== "GET";
      const pedir = (params: Record<string, string>) => {
        const p = peticionDe(def, params);
        return cliente.llamar(p.ruta, {
          metodo: p.metodo,
          sesion: mundo.sesiones.Pr!,
          // Escritura: cuerpo VÁLIDO con los valores reales del recurso de Y; si la capa 2 no filtrara, entraría en Y.
          cuerpo: escritura ? cuerpoValidoSobreY(def, recursosY) : p.cuerpo,
          cabeceras: p.cabeceras,
          etiqueta: def.id,
        });
      };
      const resY = await pedir(conY);
      const resInventado = await pedir(conInventado);
      pares.set(def.id, { conY: resY, conInventado: resInventado });
      cliente.contadores.paresIdor++;
      if (escritura) cliente.contadores.escriturasValidas++;
      if (escritura && (!esDenegadoExacto(resY, 404) || !esDenegadoExacto(resInventado, 404))) {
        // CRÍTICO: la capa 2 no filtra por espacio. No se reintenta ni se sigue pidiendo; Y no se «arregla».
        cliente.estado.abortado = `${def.id} (hallazgo crítico: escritura con id de Y)`;
        throw new Error(
          `HALLAZGO CRÍTICO ${def.id} Pr: esperado 404 canónico; con el id de Y ${describir(resY)}, con el inventado ${describir(resInventado)}. Corrida detenida.`,
        );
      }
      expect(
        mismaRespuesta(resY, resInventado),
        `${def.id} Pr: el id de Y dio ${describir(resY)} y el inventado ${describir(resInventado)} (distintos: permite enumerar)`,
      ).toBe(true);
    },
  );

  it("c6-404 el id de Y da el 404 canónico, byte a byte (lecturas y escrituras con cuerpo válido)", () => {
    const fallos = new Recolector();
    for (const def of RUTAS_DE_RECURSO) {
      const par = pares.get(def.id);
      if (!par) {
        fallos.agregar(`${def.id}: no se probó`);
        continue;
      }
      for (const [que, res] of [
        ["el id de Y", par.conY],
        ["el inventado", par.conInventado],
      ] as const) {
        fallos.comprobar(
          esDenegadoExacto(res, 404),
          `${def.id} (${def.method}): esperado 404 canónico con ${que}, obtenido ${describir(res)}`,
        );
      }
    }
    fallos.lanzar("c6 · 404 canónico");
  });
});

const cuerpoGasto = (extra: Record<string, unknown>) => {
  const ejemplo = RUTAS["E-29"].example.body;
  return {
    ...ejemplo,
    accountId: mundo.X.accountId,
    categoryId: mundo.X.categoryId,
    subcategoryId: mundo.X.subcategoryId,
    occurredOn: mundo.hoy,
    ...extra,
  };
};

describe("c7 [CT-02] referencia cruzada en el cuerpo", () => {
  it("Pr con ids de Y en el cuerpo de E-29 y E-43: 422 invalid_reference idéntico al de un UUID inventado, y no se escribe nada", async () => {
    const pr = mundo.sesiones.Pr!;
    const movimientosDeX = async () => {
      const res = await cliente.llamar(`${base()}/movements`, { sesion: pr, etiqueta: "E-26" });
      expect(res.status).toBe(200);
      return res.json();
    };
    const planDeX = async () => {
      const res = await cliente.llamar(`${base()}/plan/${mundo.periodo}`, {
        sesion: pr,
        etiqueta: "E-41",
      });
      expect(res.status).toBe(200);
      return res.json();
    };
    const antes = await movimientosDeX();
    const planAntes = await planDeX();
    const fallos = new Recolector();

    const crear = (cuerpo: unknown) =>
      cliente.llamar(`${base()}/movements`, {
        metodo: "POST",
        sesion: pr,
        cuerpo,
        cabeceras: { [CABECERA]: crypto.randomUUID() },
        etiqueta: "E-29",
      });
    const variantes: ReadonlyArray<readonly [string, string, string]> = [
      ["accountId", mundo.Y.accountId, "cuenta"],
      ["categoryId", mundo.Y.categoryId, "categoría"],
      ["subcategoryId", mundo.Y.subcategoryId, "subcategoría"],
    ];
    for (const [campo, idY, nombre] of variantes) {
      const conY = await crear(cuerpoGasto({ [campo]: idY }));
      const conInventado = await crear(cuerpoGasto({ [campo]: idInventado() }));
      cliente.contadores.cuerposCruzados++;
      fallos.comprobar(
        conY.status === 422 && conY.code === "invalid_reference",
        `E-29 (${nombre} de Y): esperado 422 invalid_reference, obtenido ${describir(conY)}`,
      );
      fallos.comprobar(
        mismaRespuesta(conY, conInventado),
        `E-29 (${nombre} de Y): distinto del inventado (${describir(conY)} contra ${describir(conInventado)})`,
      );
    }

    // E-43: mover asignación hacia la categoría de Y.
    const ejemplo = RUTAS["E-43"].example.body as Record<string, unknown>;
    const mover = (hacia: string) =>
      cliente.llamar(`${base()}/plan/${mundo.periodo}/allocation-moves`, {
        metodo: "POST",
        sesion: pr,
        cuerpo: { ...ejemplo, fromCategoryId: mundo.X.categoryId, toCategoryId: hacia },
        etiqueta: "E-43",
      });
    const moverY = await mover(mundo.Y.categoryId);
    const moverInventado = await mover(idInventado());
    cliente.contadores.cuerposCruzados++;
    fallos.comprobar(
      moverY.status === 422 && moverY.code === "invalid_reference",
      `E-43 (categoría de Y): esperado 422 invalid_reference, obtenido ${describir(moverY)}`,
    );
    fallos.comprobar(
      mismaRespuesta(moverY, moverInventado),
      `E-43 (categoría de Y): distinto del inventado (${describir(moverY)} contra ${describir(moverInventado)})`,
    );
    fallos.lanzar("c7");

    // «No se escribe nada»: E-26 de X (y E-41 del mes actual, para E-43) iguales ANTES y DESPUÉS, comparados enteros.
    const despues = await movimientosDeX();
    const planDespues = await planDeX();
    expect(
      JSON.stringify(antes) === JSON.stringify(despues),
      "E-26 de X cambió después de los cuerpos cruzados de E-29",
    ).toBe(true);
    expect(
      JSON.stringify(planAntes) === JSON.stringify(planDespues),
      "E-41 de X cambió después del cuerpo cruzado de E-43",
    ).toBe(true);
  });
});

describe("c8 [filtros con ids ajenos] E-26 y E-46 de X", () => {
  it("accountId, categoryId, subcategoryId y holder de Y: lo mismo que con un UUID inventado (vacío y en 0)", async () => {
    const pr = mundo.sesiones.Pr!;
    const filtros: ReadonlyArray<readonly [string, string]> = [
      ["accountId", mundo.Y.accountId],
      ["categoryId", mundo.Y.categoryId],
      ["subcategoryId", mundo.Y.subcategoryId],
      ["holder", mundo.perfiles.Ot!],
    ];
    const fallos = new Recolector();
    // Control no vacío: el mes del gasto de X. Sin filtro, E-46 de ese mes tiene que mostrar el gasto (si no, «0.00» no probaría nada).
    const gasto = (
      (await cliente.llamar(`${base()}/movements`, { sesion: pr, etiqueta: "E-26" })).json() as {
        items: Array<{ occurredOn: string }>;
      }
    ).items[0];
    expect(gasto, "X no tiene gasto").toBeDefined();
    const mes = gasto!.occurredOn.slice(0, 7);
    const sinFiltro = await cliente.llamar(`${base()}/stats`, {
      sesion: pr,
      query: { from: mes, to: mes },
      etiqueta: "E-46 (control)",
    });
    const control = sinFiltro.json() as { totals?: { expenses?: unknown } };
    expect(
      sinFiltro.status === 200 &&
        typeof control?.totals?.expenses === "string" &&
        /^([1-9]\d*\.\d{2}|0\.(0[1-9]|[1-9]\d))$/.test(control.totals.expenses),
      `E-46 de X sin filtro no muestra el gasto: ${describir(sinFiltro)}`,
    ).toBe(true);
    for (const [campo, valorY] of filtros) {
      const pedir = (ruta: string, etiqueta: string, valor: string) =>
        cliente.llamar(`${base()}/${ruta}`, {
          sesion: pr,
          query: { from: mes, to: mes, [campo]: valor },
          etiqueta,
        });
      for (const [ruta, etiqueta] of [
        ["movements", "E-26"],
        ["stats", "E-46"],
      ] as const) {
        const conY = await pedir(ruta, etiqueta, valorY);
        const conInventado = await pedir(ruta, etiqueta, idInventado());
        fallos.comprobar(
          conY.status === 200 && mismaRespuesta(conY, conInventado),
          `${etiqueta} (${campo} de Y): esperado 200 igual al inventado, obtenido ${describir(conY)} contra ${describir(conInventado)}`,
        );
        const v = conY.json() as {
          items?: unknown[];
          totals?: { expenses?: unknown; income?: unknown };
          byCategory?: unknown[];
        };
        if (etiqueta === "E-26") {
          fallos.comprobar(
            Array.isArray(v?.items) && v.items.length === 0,
            `E-26 (${campo} de Y): la lista no está vacía`,
          );
        } else {
          fallos.comprobar(
            v?.totals?.expenses === "0.00" &&
              (v.totals.income === null || v.totals.income === "0.00") &&
              Array.isArray(v.byCategory) &&
              v.byCategory.length === 0,
            `E-46 (${campo} de Y): los totales no están en 0`,
          );
        }
      }
    }
    fallos.lanzar("c8");
  });
});

describe("c9 [cursor ajeno] E-26 de X con un cursor armado con el gasto de Y", () => {
  it("responde 200 con solo filas de X, o 400 invalid_cursor; nunca una fila de Y", async () => {
    const pr = mundo.sesiones.Pr!;
    const ot = mundo.sesiones.Ot!;
    const idsDe = async (sesion: typeof pr, spaceId: string) => {
      const res = await cliente.llamar(`/api/v1/spaces/${spaceId}/movements`, {
        sesion,
        etiqueta: "E-26",
      });
      expect(res.status).toBe(200);
      const items = (res.json() as { items: Array<{ id: string; occurredOn: string }> }).items;
      return items;
    };
    const itemsX = await idsDe(pr, mundo.X.spaceId);
    const itemsY = await idsDe(ot, mundo.Y.spaceId);
    const gastoY = itemsY.find((i) => i.id === mundo.Y.movementId);
    expect(gastoY, "no se encontró el gasto de Y").toBeDefined();
    const idsX = new Set(itemsX.map((i) => i.id));
    const idsY = new Set(itemsY.map((i) => i.id));
    expect(idsX.size).toBeGreaterThan(0);
    expect(idsY.size).toBeGreaterThan(0);
    // La API no expone `createdAt`: el cursor lleva el id y la fecha del gasto de Y y la hora de ahora (posterior a todo
    // lo de X, para que la página pueda traer filas de X y la prueba no sea vacía).
    const cursor = codificarCursor({
      occurredOn: gastoY!.occurredOn,
      createdAt: new Date().toISOString(),
      id: gastoY!.id,
    });
    const res = await cliente.llamar(`${base()}/movements`, {
      sesion: pr,
      query: { cursor },
      etiqueta: "E-26 (cursor de Y)",
    });
    if (res.status === 400) {
      expect(res.code, `E-26 con el cursor de Y: ${describir(res)}`).toBe("invalid_cursor");
      return;
    }
    expect(res.status, `E-26 con el cursor de Y: ${describir(res)}`).toBe(200);
    const items = (res.json() as { items: Array<{ id: string }> }).items;
    expect(
      items.length,
      "E-26 con el cursor de Y no trajo filas de X: la prueba sería vacía",
    ).toBeGreaterThan(0);
    const deY = items.filter((i) => idsY.has(i.id)).length;
    const ajenas = items.filter((i) => !idsX.has(i.id)).length;
    expect(deY, "E-26 de X con el cursor de Y trajo filas de Y").toBe(0);
    expect(ajenas, "E-26 de X con el cursor de Y trajo filas que no son de X").toBe(0);
  });
});

describe("c10 [membresías] quién ve a quién", () => {
  it("Ot pide E-12 y E-19 de X → 404 canónico; Pr pide E-12 de X → solo Pr y Co, nunca Ot", async () => {
    const fallos = new Recolector();
    const ot = mundo.sesiones.Ot!;
    for (const [id, ruta] of [
      ["E-12", base()],
      ["E-19", `${base()}/accounts/${mundo.X.accountId}`],
    ] as const) {
      const res = await cliente.llamar(ruta, { sesion: ot, etiqueta: id });
      fallos.comprobar(
        esDenegadoExacto(res, 404),
        `${id} Ot: esperado 404 exacto, obtenido ${describir(res)}`,
      );
    }
    const res = await cliente.llamar(base(), { sesion: mundo.sesiones.Pr!, etiqueta: "E-12" });
    fallos.comprobar(res.status === 200, `E-12 Pr: esperado 200, obtenido ${describir(res)}`);
    const miembros =
      (res.json() as { members?: Array<{ profileId: string; role: string }> })?.members ?? [];
    fallos.comprobar(miembros.length === 2, "E-12 de X no lista exactamente 2 miembros");
    fallos.comprobar(
      miembros.some((m) => m.profileId === mundo.perfiles.Pr && m.role === "owner"),
      "E-12 de X no lista a Pr como dueño",
    );
    fallos.comprobar(
      miembros.some((m) => m.role === "collaborator"),
      "E-12 de X no lista al colaborador",
    );
    fallos.comprobar(
      !miembros.some((m) => m.profileId === mundo.perfiles.Ot),
      "E-12 de X lista a Ot (de otro espacio)",
    );
    fallos.lanzar("c10");
  });
});

describe("c16 [no vacuidad] pares de IDOR y cuerpos cruzados; nada cambió en Y", () => {
  it("cada ruta con parámetros de recurso tiene su par «id de Y contra id inventado»", () => {
    const esperadas = RUTAS_DE_RECURSO.map((d) => d.id).sort();
    expect([...pares.keys()].sort()).toEqual(esperadas);
    expect(cliente.contadores.paresIdor).toBe(esperadas.length);
    expect(cliente.contadores.cuerposCruzados).toBe(4);
    expect(cliente.contadores.escriturasValidas).toBe(16);
  });

  it("c6 · nada cambia en Y: Ot lee cuentas, categorías, movimientos e invitación (con su version) antes y después, y son iguales", async () => {
    const despuesY = await instantaneaY(
      cliente,
      mundo.sesiones.Ot!,
      mundo.Y.spaceId,
      mundo.periodo,
    );
    const cambiaron = Object.keys(antesY).filter((k) => antesY[k] !== despuesY[k]);
    expect(cambiaron, `Cambió en Y: ${cambiaron.join(", ")}`).toEqual([]);
    expect(Object.keys(antesY).length).toBe(5);
    expect(cliente.estado.hallazgos500, cliente.estado.hallazgos500.join("\n")).toEqual([]);
  });
});

afterAll(() => {
  const e = cliente.estado;
  console.log(
    `c16 · idor: pares de IDOR=${cliente.contadores.paresIdor} (escrituras con cuerpo válido=${cliente.contadores.escriturasValidas}); cuerpos cruzados=${cliente.contadores.cuerposCruzados}; ` +
      `peticiones=${e.peticiones}; logins=${[...e.logins].map(([s, n]) => `${s}:${n}`).join(",")}`,
  );
});
