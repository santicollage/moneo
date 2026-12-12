/**
 * El mundo persistente de staging (F5-07a, D4). Idempotente: lo encuentra por E-10 y por nombre, y solo crea lo que falta.
 *
 *   X «Matriz F5-07 · X»: Pr dueño y Co colaborador (entra con una invitación de Pr: E-14 y E-17). Cuenta, categoría con una
 *      subcategoría y un gasto de 1.00 con fecha de hoy.
 *   Y «Matriz F5-07 · Y»: Ot dueño, solo. Lo mismo, y una invitación abierta que se RENUEVA en cada corrida (E-14 por Ot).
 *   SE: sin espacio; nunca acepta un token real.
 *
 * Si el mundo existe con otra forma (SE con espacio, un tercero en X, otro nombre…), PARA y lo dice: no lo arregla.
 * Todo se hace por la API; nada imprime datos (los errores llevan solo la etiqueta, el estado, el `code` y el `requestId`).
 */
import { CABECERA_IDEMPOTENCIA } from "../../src/contracts/movements";
import {
  describir,
  idInventado,
  SUJETOS_REALES,
  type ClienteStaging,
  type Respuesta,
  type SesionStaging,
  type SujetoReal,
} from "./_cliente";

export const NOMBRE_X = "Matriz F5-07 · X";
export const NOMBRE_Y = "Matriz F5-07 · Y";
const NOMBRE_CUENTA = "Matriz cuenta";
const NOMBRE_CATEGORIA = "Matriz categoría";
const NOMBRE_SUB = "Matriz sub";

export type IdsEspacio = {
  readonly spaceId: string;
  readonly accountId: string;
  readonly categoryId: string;
  readonly subcategoryId: string;
  readonly movementId: string;
  /** La invitación abierta del espacio; en X (lleno) es un id que no existe, y lo pone la ruta E-15 con su 400. */
  readonly invitationId: string;
};

export type Mundo = {
  readonly sesiones: Readonly<Partial<Record<SujetoReal, SesionStaging>>>;
  readonly perfiles: Readonly<Partial<Record<SujetoReal, string>>>;
  readonly X: IdsEspacio;
  readonly Y: IdsEspacio;
  /** Mes actual (`AAAA-MM`) en Bogotá, el de los planes y las estadísticas. */
  readonly periodo: string;
  /** Fecha de hoy en Bogotá (`AAAA-MM-DD`). */
  readonly hoy: string;
  /** El token abierto de Y (el de esta corrida) y, si se pidieron dos renovaciones, el anterior, ya revocado. */
  readonly tokenY: string | null;
  readonly tokenYAnterior: string | null;
};

export type OpcionesMundo = {
  readonly sujetos: readonly SujetoReal[];
  /** Cuántas veces renueva Ot la invitación de Y (E-14): 0 la deja como está si ya hay una abierta; 2 deja un token revocado. */
  readonly renovacionesY: 0 | 1 | 2;
};

function fechaBogota(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
}

function exito(res: Respuesta, etiqueta: string, estados: readonly number[] = [200]): unknown {
  if (!estados.includes(res.status)) {
    throw new Error(`Mundo: ${etiqueta} dio ${describir(res)} (esperado ${estados.join(" o ")}).`);
  }
  return res.json();
}

function forma<T>(valor: unknown, etiqueta: string, ok: (v: unknown) => v is T): T {
  if (!ok(valor)) throw new Error(`Mundo: la respuesta de ${etiqueta} no tiene la forma esperada.`);
  return valor;
}

const esObjeto = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const esTexto = (v: unknown): v is string => typeof v === "string" && v.length > 0;

type Membresia = { spaceId: string; spaceName: string; role: string };

async function leerMe(cliente: ClienteStaging, sesion: SesionStaging) {
  const res = await cliente.llamar("/api/v1/me", { sesion, etiqueta: "E-10" });
  const cuerpo = exito(res, `E-10 de ${sesion.sujeto}`);
  const o = forma(cuerpo, "E-10", esObjeto);
  const perfil = forma(o.profile, "E-10", esObjeto);
  const memberships = forma(o.memberships, "E-10", Array.isArray) as unknown[];
  return {
    profileId: forma(perfil.id, "E-10", esTexto),
    memberships: memberships.map((m) => {
      const x = forma(m, "E-10", esObjeto);
      return {
        spaceId: forma(x.spaceId, "E-10", esTexto),
        spaceName: forma(x.spaceName, "E-10", esTexto),
        role: forma(x.role, "E-10", esTexto),
      } satisfies Membresia;
    }),
  };
}

async function crearEspacio(cliente: ClienteStaging, sesion: SesionStaging, nombre: string) {
  // La semilla vacía si E-11 la permite (lo permite: `[]` crea un espacio sin categorías); si no, la mínima.
  let res = await cliente.llamar("/api/v1/spaces", {
    metodo: "POST",
    sesion,
    cuerpo: { name: nombre, seedCategories: [] },
    etiqueta: "E-11",
  });
  if (res.status === 400) {
    res = await cliente.llamar("/api/v1/spaces", {
      metodo: "POST",
      sesion,
      cuerpo: { name: nombre, seedCategories: ["food"] },
      etiqueta: "E-11",
    });
  }
  const o = forma(exito(res, "E-11", [201]), "E-11", esObjeto);
  return forma(o.spaceId, "E-11", esTexto);
}

async function miembros(cliente: ClienteStaging, sesion: SesionStaging, spaceId: string) {
  const res = await cliente.llamar(`/api/v1/spaces/${spaceId}`, { sesion, etiqueta: "E-12" });
  const o = forma(exito(res, "E-12"), "E-12", esObjeto);
  const lista = forma(o.members, "E-12", Array.isArray) as unknown[];
  return lista.map((m) => {
    const x = forma(m, "E-12", esObjeto);
    return { profileId: forma(x.profileId, "E-12", esTexto), role: forma(x.role, "E-12", esTexto) };
  });
}

/** E-14 por el dueño: devuelve el id y el token (que sale solo en esta respuesta). */
export async function crearInvitacion(
  cliente: ClienteStaging,
  duenio: SesionStaging,
  spaceId: string,
) {
  const res = await cliente.llamar(`/api/v1/spaces/${spaceId}/invitations`, {
    metodo: "POST",
    sesion: duenio,
    cuerpo: {},
    etiqueta: "E-14",
  });
  const o = forma(exito(res, "E-14", [201]), "E-14", esObjeto);
  return { id: forma(o.id, "E-14", esTexto), token: forma(o.token, "E-14", esTexto) };
}

async function asegurarRecursos(
  cliente: ClienteStaging,
  sesion: SesionStaging,
  spaceId: string,
  hoy: string,
) {
  const base = `/api/v1/spaces/${spaceId}`;

  // Cuenta.
  const cuentas = forma(
    exito(await cliente.llamar(`${base}/accounts`, { sesion, etiqueta: "E-18" }), "E-18"),
    "E-18",
    esObjeto,
  );
  const listaCuentas = forma(cuentas.accounts, "E-18", Array.isArray) as unknown[];
  let cuenta = listaCuentas.find(
    (c) => esObjeto(c) && c.name === NOMBRE_CUENTA && c.archived === false,
  );
  if (cuenta === undefined) {
    const res = await cliente.llamar(`${base}/accounts`, {
      metodo: "POST",
      sesion,
      cuerpo: {
        name: NOMBRE_CUENTA,
        type: "wallet",
        holder: { kind: "shared" },
        openedOn: hoy,
        openingBalance: "0.00",
      },
      etiqueta: "E-20",
    });
    cuenta = exito(res, "E-20", [201]);
  }
  const accountId = forma(forma(cuenta, "cuenta", esObjeto).id, "cuenta", esTexto);

  // Categoría con su subcategoría.
  const categorias = forma(
    exito(await cliente.llamar(`${base}/categories`, { sesion, etiqueta: "E-32" }), "E-32"),
    "E-32",
    esObjeto,
  );
  const listaCategorias = forma(categorias.categories, "E-32", Array.isArray) as unknown[];
  let categoria = listaCategorias.find(
    (c) => esObjeto(c) && c.name === NOMBRE_CATEGORIA && c.archived === false,
  );
  if (categoria === undefined) {
    const res = await cliente.llamar(`${base}/categories`, {
      metodo: "POST",
      sesion,
      cuerpo: { name: NOMBRE_CATEGORIA, group: "needs" },
      etiqueta: "E-33",
    });
    categoria = exito(res, "E-33", [201]);
  }
  const categoryId = forma(forma(categoria, "categoría", esObjeto).id, "categoría", esTexto);
  const subs = forma(
    forma(categoria, "categoría", esObjeto).subcategories,
    "categoría",
    Array.isArray,
  ) as unknown[];
  let sub = subs.find((s) => esObjeto(s) && s.name === NOMBRE_SUB && s.archived === false);
  if (sub === undefined) {
    const res = await cliente.llamar(`${base}/categories/${categoryId}/subcategories`, {
      metodo: "POST",
      sesion,
      cuerpo: { name: NOMBRE_SUB },
      etiqueta: "E-37",
    });
    sub = exito(res, "E-37", [201]);
  }
  const subcategoryId = forma(forma(sub, "subcategoría", esObjeto).id, "subcategoría", esTexto);

  // Gasto de 1.00 con fecha de hoy (solo si el espacio no tiene movimientos).
  const listar = async () =>
    forma(
      exito(await cliente.llamar(`${base}/movements`, { sesion, etiqueta: "E-26" }), "E-26"),
      "E-26",
      esObjeto,
    );
  let lista = await listar();
  let items = forma(lista.items, "E-26", Array.isArray) as unknown[];
  if (items.length === 0) {
    const res = await cliente.llamar(`${base}/movements`, {
      metodo: "POST",
      sesion,
      cabeceras: { [CABECERA_IDEMPOTENCIA]: crypto.randomUUID() },
      cuerpo: {
        kind: "expense",
        amount: "1.00",
        accountId,
        categoryId,
        subcategoryId,
        occurredOn: hoy,
      },
      etiqueta: "E-29",
    });
    exito(res, "E-29", [201]);
    lista = await listar();
    items = forma(lista.items, "E-26", Array.isArray) as unknown[];
  }
  const primero = forma(items[0], "E-26", esObjeto);
  return { accountId, categoryId, subcategoryId, movementId: forma(primero.id, "E-26", esTexto) };
}

export async function abrirMundo(cliente: ClienteStaging, op: OpcionesMundo): Promise<Mundo> {
  const sesiones: Partial<Record<SujetoReal, SesionStaging>> = {};
  const perfiles: Partial<Record<SujetoReal, string>> = {};
  const hoy = fechaBogota();
  const periodo = hoy.slice(0, 7);

  for (const s of op.sujetos) sesiones[s] = await cliente.iniciarSesion(s);
  const pr = sesiones.Pr;
  const ot = sesiones.Ot;
  if (!pr || !ot) throw new Error("Mundo: hacen falta las sesiones de Pr y de Ot.");

  const me: Partial<Record<SujetoReal, Awaited<ReturnType<typeof leerMe>>>> = {};
  for (const s of SUJETOS_REALES) {
    const sesion = sesiones[s];
    if (!sesion) continue;
    const m = await leerMe(cliente, sesion);
    me[s] = m;
    perfiles[s] = m.profileId;
  }
  const mePr = me.Pr;
  const meOt = me.Ot;
  if (!mePr || !meOt) throw new Error("Mundo: falta E-10 de Pr o de Ot.");
  if (me.SE && me.SE.memberships.length !== 0) {
    throw new Error(
      "Mundo con otra forma: SE tiene un espacio (debe quedar sin espacio). No se arregla.",
    );
  }

  // Espacios. Pr y Ot: uno solo, con su nombre y como dueños; si no tienen, se crean.
  const asegurar = async (
    sesion: SesionStaging,
    actual: Membresia[],
    nombre: string,
    quien: string,
  ) => {
    if (actual.length === 0) return crearEspacio(cliente, sesion, nombre);
    const unico = actual[0];
    if (actual.length !== 1 || !unico || unico.spaceName !== nombre || unico.role !== "owner") {
      throw new Error(
        `Mundo con otra forma: el espacio de ${quien} no es «${nombre}» como dueño. No se arregla.`,
      );
    }
    return unico.spaceId;
  };
  const spaceX = await asegurar(pr, mePr.memberships, NOMBRE_X, "Pr");
  const spaceY = await asegurar(ot, meOt.memberships, NOMBRE_Y, "Ot");

  // Co en X: si no está, Pr crea una invitación (E-14) y Co la acepta (E-17).
  let miembrosX = await miembros(cliente, pr, spaceX);
  if (miembrosX.length === 1) {
    const co = sesiones.Co ?? (sesiones.Co = await cliente.iniciarSesion("Co"));
    const meCo = me.Co ?? (me.Co = await leerMe(cliente, co));
    perfiles.Co = meCo.profileId;
    if (meCo.memberships.length !== 0) {
      throw new Error("Mundo con otra forma: Co tiene un espacio y no está en X. No se arregla.");
    }
    const inv = await crearInvitacion(cliente, pr, spaceX);
    const res = await cliente.llamar("/api/v1/invitations/accept", {
      metodo: "POST",
      sesion: co,
      cuerpo: { token: inv.token },
      etiqueta: "E-17",
    });
    exito(res, "E-17");
    miembrosX = await miembros(cliente, pr, spaceX);
  }
  const roles = miembrosX.map((m) => m.role).sort();
  if (miembrosX.length !== 2 || roles[0] !== "collaborator" || roles[1] !== "owner") {
    throw new Error(
      "Mundo con otra forma: X no tiene exactamente a Pr (dueño) y a Co (colaborador). No se arregla.",
    );
  }
  if (perfiles.Pr && !miembrosX.some((m) => m.profileId === perfiles.Pr && m.role === "owner")) {
    throw new Error("Mundo con otra forma: el dueño de X no es Pr. No se arregla.");
  }
  if (sesiones.Co && perfiles.Co && !miembrosX.some((m) => m.profileId === perfiles.Co)) {
    throw new Error("Mundo con otra forma: Co no está en X. No se arregla.");
  }
  const miembrosY = await miembros(cliente, ot, spaceY);
  if (miembrosY.length !== 1 || miembrosY[0]?.role !== "owner") {
    throw new Error("Mundo con otra forma: Y no tiene a Ot como único miembro. No se arregla.");
  }

  // Recursos de X (los crea Pr) y de Y (los crea Ot).
  const recursosX = await asegurarRecursos(cliente, pr, spaceX, hoy);
  const recursosY = await asegurarRecursos(cliente, ot, spaceY, hoy);

  // La invitación de X (el espacio está lleno: normalmente no hay ninguna abierta) y la de Y (renovada en cada corrida).
  const abiertaDe = async (sesion: SesionStaging, spaceId: string) => {
    const res = await cliente.llamar(`/api/v1/spaces/${spaceId}/invitation`, {
      sesion,
      etiqueta: "E-13",
    });
    const o = forma(exito(res, "E-13"), "E-13", esObjeto);
    return esObjeto(o.invitation) ? forma(o.invitation.id, "E-13", esTexto) : null;
  };
  const invitacionX = (await abiertaDe(pr, spaceX)) ?? idInventado();

  let tokenY: string | null = null;
  let tokenYAnterior: string | null = null;
  let invitacionY: string | null = null;
  const veces = op.renovacionesY === 0 ? 0 : op.renovacionesY;
  for (let i = 0; i < veces; i++) {
    const inv = await crearInvitacion(cliente, ot, spaceY);
    tokenYAnterior = tokenY;
    tokenY = inv.token;
    invitacionY = inv.id;
  }
  if (invitacionY === null) {
    invitacionY = await abiertaDe(ot, spaceY);
    if (invitacionY === null) {
      const inv = await crearInvitacion(cliente, ot, spaceY);
      tokenY = inv.token;
      invitacionY = inv.id;
    }
  }

  const X: IdsEspacio = { spaceId: spaceX, ...recursosX, invitationId: invitacionX };
  const Y: IdsEspacio = { spaceId: spaceY, ...recursosY, invitationId: invitacionY };
  // c16: el mundo tiene todos los ids de X y de Y.
  for (const [nombre, ids] of [
    ["X", X],
    ["Y", Y],
  ] as const) {
    for (const [campo, valor] of Object.entries(ids)) {
      if (!valor) throw new Error(`Mundo incompleto: a ${nombre} le falta ${campo}.`);
    }
  }
  if (X.spaceId === Y.spaceId) throw new Error("Mundo con otra forma: X y Y son el mismo espacio.");

  return { sesiones, perfiles, X, Y, periodo, hoy, tokenY, tokenYAnterior };
}

/**
 * Lo que Ot ve de Y: cuentas (con su saldo: lo toca E-25), categorías con subcategorías, movimientos, invitación y el plan del
 * mes actual (lo toca E-42), todo con sus `version`. Se compara ENTERO antes y después («nada cambia en Y»); el resultado nunca
 * se imprime.
 */
export async function instantaneaY(
  cliente: ClienteStaging,
  ot: SesionStaging,
  spaceId: string,
  periodo: string,
) {
  const base = `/api/v1/spaces/${spaceId}`;
  const partes: Record<string, string> = {};
  for (const [clave, ruta] of [
    ["cuentas", `${base}/accounts`],
    ["categorias", `${base}/categories`],
    ["movimientos", `${base}/movements`],
    ["invitacion", `${base}/invitation`],
    ["plan", `${base}/plan/${periodo}`],
  ] as const) {
    const res = await cliente.llamar(ruta, { sesion: ot, etiqueta: "instantánea de Y" });
    if (res.status !== 200) {
      throw new Error(`Instantánea de Y (${clave}): ${describir(res)}.`);
    }
    partes[clave] = res.texto;
  }
  return partes;
}

/** Los valores REALES de los recursos de Y (leídos por Ot): con ellos una escritura sobre Y tendría un cuerpo válido de verdad. */
export type EstadoRecursosY = {
  readonly versionCuenta: number;
  readonly saldoCuenta: string;
  readonly versionMovimiento: number;
  readonly versionCategoria: number;
  readonly versionSubcategoria: number;
  /** La versión de la celda de asignación de la categoría de Y en el mes actual (`null` si no existe). */
  readonly versionCelda: number | null;
};

export async function leerRecursosY(
  cliente: ClienteStaging,
  ot: SesionStaging,
  y: IdsEspacio,
  periodo: string,
): Promise<EstadoRecursosY> {
  const base = `/api/v1/spaces/${y.spaceId}`;
  const leer = async (ruta: string, etiqueta: string) =>
    forma(
      exito(await cliente.llamar(ruta, { sesion: ot, etiqueta }), etiqueta),
      etiqueta,
      esObjeto,
    );
  const lista = (v: unknown, etiqueta: string) => forma(v, etiqueta, Array.isArray) as unknown[];
  const entero = (v: unknown, etiqueta: string) => {
    if (typeof v !== "number" || !Number.isInteger(v)) {
      throw new Error(`Recursos de Y: ${etiqueta} no trae una versión entera.`);
    }
    return v;
  };
  const porId = (items: unknown[], id: string, etiqueta: string) => {
    const f = items.find((i) => esObjeto(i) && i.id === id);
    return forma(f, etiqueta, esObjeto);
  };

  const cuentas = await leer(`${base}/accounts`, "E-18 (Y)");
  const cuenta = porId(lista(cuentas.accounts, "E-18"), y.accountId, "cuenta de Y");
  const categorias = await leer(`${base}/categories`, "E-32 (Y)");
  const categoria = porId(lista(categorias.categories, "E-32"), y.categoryId, "categoría de Y");
  const sub = porId(lista(categoria.subcategories, "E-32"), y.subcategoryId, "subcategoría de Y");
  const movimientos = await leer(`${base}/movements`, "E-26 (Y)");
  const movimiento = porId(lista(movimientos.items, "E-26"), y.movementId, "movimiento de Y");
  const plan = await leer(`${base}/plan/${periodo}`, "E-41 (Y)");
  let versionCelda: number | null | undefined;
  for (const g of lista(plan.groups, "E-41")) {
    for (const c of lista(forma(g, "E-41", esObjeto).categories, "E-41")) {
      const fila = forma(c, "E-41", esObjeto);
      if (fila.id === y.categoryId) versionCelda = fila.allocationVersion as number | null;
    }
  }
  if (versionCelda === undefined)
    throw new Error("Recursos de Y: la categoría de Y no está en su plan.");
  return {
    versionCuenta: entero(cuenta.version, "cuenta"),
    saldoCuenta: forma(cuenta.balance, "cuenta", esTexto),
    versionMovimiento: entero(movimiento.version, "movimiento"),
    versionCategoria: entero(categoria.version, "categoría"),
    versionSubcategoria: entero(sub.version, "subcategoría"),
    versionCelda: versionCelda === null ? null : entero(versionCelda, "celda"),
  };
}
