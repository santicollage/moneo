/**
 * Servicio de movimientos (F5-04a, UC-11, UC-12, UC-13, A-4, A-10, A-13, RN-06, RN-15, M-4, M-11, EN-6, EN-27,
 * EN-28, CT-04, CT-07).
 *
 * Recibe `actor` (nunca la petición ni la sesión). «Hoy» y el periodo actual salen del reloj de la app ANTES
 * de abrir la transacción (EN-6, EN-27). La escritura va con `withSpaceLock` y, bajo el bloqueo y en este
 * orden: clave de idempotencia → referencias (A-10) → subcategoría de esa categoría → fechas (RN-06, M-20)
 * → insertar con su auditoría → `categoryAfter` (D y `status` de `leerCifrasDelPlan`) dentro de la MISMA transacción,
 * después de insertar (A-13). Las reglas viven en `src/domain/movimientos`; aquí solo se traducen a códigos
 * del catálogo. Nada de esto registra montos ni nombres: los errores llevan código y, a lo sumo, un campo.
 *
 * F5-04b agrega E-27 (leer, `withSpaceRead`), E-30 (editar) y E-31 (anular), las dos con `withSpaceLock`. Orden de
 * E-30 bajo el bloqueo (EN-28.5): 404 → ajuste (`not_editable`, A-15) → esquema del `kind` guardado y origen ≠
 * destino (400) → `version_conflict` (A-3) → `already_voided` → «sin cambio» (200, sin escribir) → referencia
 * GUARDADA archivada (409, RN-21) → referencias NUEVAS y subcategoría de la categoría resultante (422, A-10, RN-08)
 * → fecha resultante (422, RN-20, M-20) → escribir con su auditoría → `categoryAfter` después de escribir (A-13).
 */
import {
  camposCambiados,
  esAjuste,
  fechaEnRango,
  fusionar,
  mismoCuerpo,
  origenIgualDestino,
  periodoDe,
  primeraReferenciaInvalida,
  primeraReferenciaInvalidaEnEdicion,
  referenciaGuardadaArchivada,
  sentidoDe,
  titularDeCuenta,
  type CambiosMovimiento,
  type CampoEditable,
  type CampoReferencia,
  type CuerpoMovimiento,
} from "@/domain/movimientos";
import { soloLectura } from "@/domain/cuentas";
import {
  EditarMovimiento,
  esquemaEdicionDe,
  type EdicionDeTipo,
  type EntradaNuevoMovimiento,
  type SalidaCategoryAfter,
  type SalidaEntryContext,
  type SalidaListaMovimientos,
  type SalidaMovimiento,
  type SalidaMovimientoAnulado,
  type SalidaMovimientoCreado,
  type SalidaMovimientoEditado,
  type TipoEditable,
} from "@/contracts/movements";
import type { EntradaSoloVersion } from "@/contracts/accounts";
import { formatCents } from "@/contracts/shared/money";
import { estadoDeCifras } from "@/domain/plan/plan";
import { leerCifrasDelPlan } from "../plan/plan.repo";
import type { Actor } from "../shared/auth/politica";
import { withSpaceLock, withSpaceRead, type Tx } from "../shared/db/locks";
import { codificarCursor } from "../shared/http/cursor";
import { ErrorApi } from "../shared/http/errores";
import { validar } from "../shared/http/validar";
import { ahora as relojApp, fechaBogota } from "../shared/reloj";
import * as repo from "./movements.repo";

export type Dependencias = {
  ahora: () => Date;
  withSpaceLock: typeof withSpaceLock;
  withSpaceRead: typeof withSpaceRead;
};
const porDefecto: Dependencias = { ahora: relojApp, withSpaceLock, withSpaceRead };

function espacioDe(actor: Actor): string {
  if (actor.spaceId === null) throw new Error("ruta de movimientos sin spaceId: no es `member`");
  return actor.spaceId;
}

/** `Movement` desde la fila: `editable` y `readOnlyReason` salen SOLO de `soloLectura` (M-20, RN-21). */
function aSalida(f: repo.FilaMovimiento): SalidaMovimiento {
  const cuentas = new Map<string, { archived: boolean }>([[f.account.id, f.account]]);
  if (f.counterAccount) cuentas.set(f.counterAccount.id, f.counterAccount);
  const motivo = soloLectura(
    {
      voided: f.voided,
      accountId: f.account.id,
      counterAccountId: f.counterAccount?.id ?? null,
    },
    cuentas,
    f.category,
  );
  return {
    id: f.id,
    kind: f.kind as SalidaMovimiento["kind"],
    // El sentido solo sale en los ajustes: en los demás tipos lo da `kind`.
    ...(f.kind === "balance_adjustment" || f.kind === "closing_adjustment"
      ? { direction: f.direction ?? undefined }
      : {}),
    amount: formatCents(f.amountCents),
    account: { id: f.account.id, name: f.account.name },
    ...(f.counterAccount
      ? { toAccount: { id: f.counterAccount.id, name: f.counterAccount.name } }
      : {}),
    ...(f.category
      ? { category: { id: f.category.id, name: f.category.name, group: f.category.group } }
      : {}),
    ...(f.subcategory ? { subcategory: f.subcategory } : {}),
    occurredOn: f.occurredOn,
    note: f.note,
    holder: titularDeCuenta(f.account),
    createdBy: { profileId: f.createdById, displayName: f.createdByName },
    voided: f.voided,
    editable: motivo === null,
    ...(motivo ? { readOnlyReason: motivo } : {}),
    version: f.version,
  };
}

/** El cuerpo normalizado de la fila guardada, para compararlo con el de la petición (A-4). */
function cuerpoDeFila(f: repo.FilaMovimiento): CuerpoMovimiento {
  return {
    kind: f.kind,
    amountCents: f.amountCents,
    accountId: f.account.id,
    counterAccountId: f.counterAccount?.id ?? null,
    categoryId: f.category?.id ?? null,
    subcategoryId: f.subcategory?.id ?? null,
    occurredOn: f.occurredOn,
    note: f.note,
  };
}

type Normalizada = CuerpoMovimiento & { readonly kind: EntradaNuevoMovimiento["kind"] };

/** La entrada del contrato como el cuerpo normalizado: ids en minúscula, ausente = `null`, nota ya recortada. */
function normalizar(e: EntradaNuevoMovimiento): Normalizada {
  const id = (v: string | undefined): string | null => (v === undefined ? null : v.toLowerCase());
  const comun = { amountCents: e.amount, occurredOn: e.occurredOn, note: e.note ?? null };
  if (e.kind === "transfer") {
    return {
      ...comun,
      kind: e.kind,
      accountId: e.fromAccountId.toLowerCase(),
      counterAccountId: e.toAccountId.toLowerCase(),
      categoryId: null,
      subcategoryId: null,
    };
  }
  return {
    ...comun,
    kind: e.kind,
    accountId: e.accountId.toLowerCase(),
    counterAccountId: null,
    categoryId: e.kind === "income" ? null : e.categoryId.toLowerCase(),
    subcategoryId: e.kind === "income" ? null : id(e.subcategoryId),
  };
}

/** A-13: solo en gasto y reembolso, dentro de la misma transacción y DESPUÉS de insertar. */
async function categoryAfter(
  tx: Tx,
  spaceId: string,
  f: repo.FilaMovimiento,
  periodoActual: { mes: string; primerDia: string },
): Promise<SalidaCategoryAfter | undefined> {
  if ((f.kind !== "expense" && f.kind !== "refund") || f.category === null) return undefined;
  return categoryAfterDe(tx, spaceId, f.category.id, periodoActual);
}

/**
 * `categoryAfter` de una categoría en el periodo ACTUAL: D y `status` salen de las MISMAS cifras que E-41
 * (`leerCifrasDelPlan` filtrada por la categoría, en esta transacción) y del mismo `estadoDeCifras` del dominio (RN-19).
 */
async function categoryAfterDe(
  tx: Tx,
  spaceId: string,
  categoryId: string,
  periodoActual: { mes: string; primerDia: string },
): Promise<SalidaCategoryAfter> {
  const [cifras] = await leerCifrasDelPlan(tx, spaceId, periodoActual.primerDia, categoryId);
  if (!cifras) throw new Error("categoryAfter de una categoría sin cifras");
  return {
    categoryId,
    period: periodoActual.mes,
    available: formatCents(cifras.available),
    status: estadoDeCifras(cifras),
  };
}

async function respuesta(
  tx: Tx,
  spaceId: string,
  fila: repo.FilaMovimiento,
  periodoActual: { mes: string; primerDia: string },
): Promise<SalidaMovimientoCreado> {
  const despues = await categoryAfter(tx, spaceId, fila, periodoActual);
  return { movement: aSalida(fila), ...(despues ? { categoryAfter: despues } : {}) };
}

/**
 * E-29 (UC-11, UC-12, UC-13). `creado` distingue el 201 del 200 repetido (`Idempotent-Replayed: true`). Con la
 * clave ya usada por esta persona en este espacio: mismo cuerpo que la fila ACTUAL → 200 con el movimiento y
 * `categoryAfter` leídos ahora (aunque esté anulado o su cuenta archivada); otro cuerpo → 422
 * `idempotency_key_reused` con `movementId`. El choque con el UNIQUE de la clave NO se traduce: bajo el
 * bloqueo solo se llega a él con la búsqueda rota, y eso es un 500 (D3).
 */
export async function crearMovimiento(
  actor: Actor,
  clave: string,
  entrada: EntradaNuevoMovimiento,
  d: Dependencias = porDefecto,
): Promise<{ creado: boolean; cuerpo: SalidaMovimientoCreado }> {
  const hoy = fechaBogota(d.ahora());
  const periodoActual = periodoDe(hoy);
  const spaceId = espacioDe(actor);
  const cuerpo = normalizar(entrada);
  const claveNormal = clave.toLowerCase();
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const previo = await repo.buscarPorClave(tx, spaceId, actor.profileId, claveNormal);
    if (previo !== null) {
      const fila = await repo.leerMovimiento(tx, spaceId, previo);
      if (!fila) throw new Error("movimiento con clave sin fila legible");
      if (!mismoCuerpo(cuerpoDeFila(fila), cuerpo)) {
        throw new ErrorApi("idempotency_key_reused", { movementId: fila.id });
      }
      return { creado: false, cuerpo: await respuesta(tx, spaceId, fila, periodoActual) };
    }

    const foto = await repo.cargarReferencias(
      tx,
      spaceId,
      [cuerpo.accountId, ...(cuerpo.counterAccountId ? [cuerpo.counterAccountId] : [])],
      cuerpo.categoryId,
    );
    const invalida: CampoReferencia | null = primeraReferenciaInvalida(
      {
        kind: cuerpo.kind,
        accountId: cuerpo.accountId,
        counterAccountId: cuerpo.counterAccountId,
        categoryId: cuerpo.categoryId,
        subcategoryId: cuerpo.subcategoryId,
      },
      foto,
    );
    if (invalida) throw new ErrorApi("invalid_reference", { field: invalida });

    const aperturas = [cuerpo.accountId, cuerpo.counterAccountId]
      .filter((id): id is string => id !== null)
      .map((id) => foto.cuentas.get(id)!.openedOn);
    if (!fechaEnRango(cuerpo.occurredOn, hoy, aperturas)) {
      throw new ErrorApi("date_out_of_range", { field: "occurredOn" });
    }

    const id = await repo.insertarMovimiento(tx, spaceId, {
      kind: cuerpo.kind,
      direction: sentidoDe(cuerpo.kind),
      amountCents: cuerpo.amountCents,
      accountId: cuerpo.accountId,
      counterAccountId: cuerpo.counterAccountId,
      categoryId: cuerpo.categoryId,
      subcategoryId: cuerpo.subcategoryId,
      occurredOn: cuerpo.occurredOn,
      note: cuerpo.note,
      clientRequestId: claveNormal,
      actorId: actor.profileId,
    });
    const fila = await repo.leerMovimiento(tx, spaceId, id);
    if (!fila) throw new Error("movimiento recién insertado sin fila legible");
    return { creado: true, cuerpo: await respuesta(tx, spaceId, fila, periodoActual) };
  });
}

/** E-28: lo que el formulario de registro necesita en una sola lectura (una foto, `withSpaceRead`). */
export async function contextoRegistro(
  actor: Actor,
  d: Dependencias = porDefecto,
): Promise<SalidaEntryContext> {
  const hoy = fechaBogota(d.ahora());
  const { cuentas, categorias, recientes } = await d.withSpaceRead(
    espacioDe(actor),
    async (tx, spaceId) => ({
      cuentas: await repo.cuentasParaRegistro(tx, spaceId, actor.profileId),
      categorias: await repo.categoriasParaRegistro(tx, spaceId),
      recientes: await repo.recientesDelActor(tx, spaceId, actor.profileId),
    }),
  );
  return {
    today: hoy,
    accounts: cuentas.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      holder: titularDeCuenta(c),
      isMine: c.holderProfileId === actor.profileId,
    })),
    categories: categorias.map((c) => ({
      id: c.id,
      name: c.name,
      group: c.group,
      subcategories: c.subcategories.map((s) => ({ id: s.id, name: s.name })),
    })),
    recents: recientes.map((r) => ({ categoryId: r.categoryId, subcategoryId: r.subcategoryId })),
  };
}

// ───────────────────────────── F5-04b: E-27, E-30, E-31 ─────────────────────────────

/** E-27: un movimiento del espacio (anulados incluidos). Uno que no está en este espacio es el 404 canónico (CT-01). */
export async function obtenerMovimiento(
  actor: Actor,
  movementId: string,
  d: Dependencias = porDefecto,
): Promise<SalidaMovimiento> {
  const fila = await d.withSpaceRead(espacioDe(actor), (tx, spaceId) =>
    repo.leerMovimiento(tx, spaceId, movementId),
  );
  if (!fila) throw new ErrorApi("not_found");
  return aSalida(fila);
}

/** Los cambios del cuerpo ya validado por tipo, con los nombres internos (en una transferencia: origen y destino). */
function cambiosDe(kind: TipoEditable, e: EdicionDeTipo): CambiosMovimiento {
  const c = e as Record<string, unknown>;
  const definidos = <T extends object>(o: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
  return definidos({
    amountCents: c.amount,
    occurredOn: c.occurredOn,
    note: c.note,
    ...(kind === "transfer"
      ? { accountId: c.fromAccountId, counterAccountId: c.toAccountId }
      : { accountId: c.accountId }),
    ...(kind === "expense" || kind === "refund"
      ? { categoryId: c.categoryId, subcategoryId: c.subcategoryId }
      : {}),
  });
}

/** Lo que de verdad se escribe: solo los campos que cambiaron, con el valor del resultado. */
function escrituraDe(
  resultado: CuerpoMovimiento,
  cambiados: readonly CampoEditable[],
): repo.CambiosEscritura {
  const e: { -readonly [K in keyof repo.CambiosEscritura]: repo.CambiosEscritura[K] } = {};
  for (const campo of cambiados) {
    switch (campo) {
      case "amountCents":
        e.amountCents = resultado.amountCents;
        break;
      case "accountId":
        e.accountId = resultado.accountId;
        break;
      case "counterAccountId":
        e.counterAccountId = resultado.counterAccountId!;
        break;
      case "categoryId":
        e.categoryId = resultado.categoryId!;
        break;
      case "subcategoryId":
        e.subcategoryId = resultado.subcategoryId;
        break;
      case "occurredOn":
        e.occurredOn = resultado.occurredOn;
        break;
      case "note":
        e.note = resultado.note;
        break;
    }
  }
  return e;
}

/** RN-21: el 409 con el `field` de la primera referencia GUARDADA archivada, o nada. */
function exigirGuardadasActivas(f: repo.FilaMovimiento): void {
  const archivada = referenciaGuardadaArchivada({
    kind: f.kind,
    accountArchived: f.account.archived,
    counterArchived: f.counterAccount?.archived === true,
    categoryArchived: f.category?.archived === true,
  });
  if (archivada) throw new ErrorApi("resource_archived", { field: archivada });
}

/**
 * E-30 (UC-15). `crudo` es el cuerpo JSON: el esquema permisivo lo valida ANTES del bloqueo y el del `kind`
 * guardado, bajo el bloqueo, con la misma forma de 400 (`errors: [{ field, rule }]`).
 */
export async function editarMovimiento(
  actor: Actor,
  movementId: string,
  crudo: unknown,
  d: Dependencias = porDefecto,
): Promise<SalidaMovimientoEditado> {
  const hoy = fechaBogota(d.ahora());
  const periodoActual = periodoDe(hoy);
  const spaceId = espacioDe(actor);
  validar(EditarMovimiento, crudo);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const fila = await repo.leerMovimiento(tx, spaceId, movementId);
    if (!fila) throw new ErrorApi("not_found");
    // A-15: un ajuste no se edita, antes de mirar los campos.
    if (esAjuste(fila.kind)) throw new ErrorApi("not_editable");
    const kind = fila.kind as TipoEditable;
    const entrada = validar(esquemaEdicionDe(kind), crudo);
    const cambios = cambiosDe(kind, entrada);
    const guardado = cuerpoDeFila(fila);
    const resultado = fusionar(guardado, cambios);
    // c38: origen = destino sobre el RESULTADO fusionado, aunque solo venga uno de los dos campos.
    if (origenIgualDestino(resultado)) {
      throw new ErrorApi("invalid_request", {
        errors: [{ field: "toAccountId", rule: "same_account" }],
      });
    }
    if (entrada.version !== fila.version) throw new ErrorApi("version_conflict");
    if (fila.voided) throw new ErrorApi("already_voided");
    const cambiados = camposCambiados(guardado, cambios);
    // A-3: nada cambia → 200 con lo actual, sin escribir (ni versión ni auditoría).
    if (cambiados.length === 0)
      return respuestaEditada(tx, spaceId, fila, undefined, periodoActual);
    exigirGuardadasActivas(fila);

    const cuentas = [
      resultado.accountId,
      ...(resultado.counterAccountId ? [resultado.counterAccountId] : []),
    ];
    const foto = await repo.cargarReferencias(tx, spaceId, cuentas, resultado.categoryId);
    const invalida = primeraReferenciaInvalidaEnEdicion(resultado, cambiados, foto);
    if (invalida) throw new ErrorApi("invalid_reference", { field: invalida });
    const aperturas = cuentas.map((id) => foto.cuentas.get(id)!.openedOn);
    if (!fechaEnRango(resultado.occurredOn, hoy, aperturas)) {
      throw new ErrorApi("date_out_of_range", { field: "occurredOn" });
    }

    if (
      !(await repo.actualizarMovimiento(
        tx,
        spaceId,
        fila,
        escrituraDe(resultado, cambiados),
        actor.profileId,
      ))
    ) {
      throw new ErrorApi("version_conflict");
    }
    const nueva = await repo.leerMovimiento(tx, spaceId, movementId);
    if (!nueva) throw new Error("movimiento recién editado sin fila legible");
    const anterior = cambiados.includes("categoryId") ? fila.category : null;
    return respuestaEditada(tx, spaceId, nueva, anterior?.id, periodoActual);
  });
}

/** `categoryAfter` de la categoría resultante y, si cambió, `previousCategoryAfter` de la anterior: los dos DESPUÉS de escribir. */
async function respuestaEditada(
  tx: Tx,
  spaceId: string,
  fila: repo.FilaMovimiento,
  categoriaAnteriorId: string | undefined,
  periodoActual: { mes: string; primerDia: string },
): Promise<SalidaMovimientoEditado> {
  const despues = await categoryAfter(tx, spaceId, fila, periodoActual);
  const previa =
    categoriaAnteriorId === undefined
      ? undefined
      : await categoryAfterDe(tx, spaceId, categoriaAnteriorId, periodoActual);
  return {
    movement: aSalida(fila),
    ...(despues ? { categoryAfter: despues } : {}),
    ...(previa ? { previousCategoryAfter: previa } : {}),
  };
}

/** E-31 (UC-15 anular). Los ajustes también se anulan; el movimiento no se borra. */
export async function anularMovimiento(
  actor: Actor,
  movementId: string,
  entrada: EntradaSoloVersion,
  d: Dependencias = porDefecto,
): Promise<SalidaMovimientoAnulado> {
  const ahora = d.ahora();
  const periodoActual = periodoDe(fechaBogota(ahora));
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const fila = await repo.leerMovimiento(tx, spaceId, movementId);
    if (!fila) throw new ErrorApi("not_found");
    if (entrada.version !== fila.version) throw new ErrorApi("version_conflict");
    if (fila.voided) throw new ErrorApi("already_voided");
    exigirGuardadasActivas(fila);
    if (!(await repo.anularMovimiento(tx, spaceId, fila, actor.profileId, ahora))) {
      throw new ErrorApi("version_conflict");
    }
    const nueva = await repo.leerMovimiento(tx, spaceId, movementId);
    if (!nueva) throw new Error("movimiento recién anulado sin fila legible");
    return respuesta(tx, spaceId, nueva, periodoActual);
  });
}

// ───────────────────────────── F5-04c: E-26 ─────────────────────────────

/** La consulta de E-26 ya validada y normalizada (la arma `leerConsultaMovimientos`). */
export type ConsultaListaMovimientos = {
  readonly cursor?: { occurredOn: string; createdAt: string; id: string };
  readonly limit: number;
  /** Primer día del mes de `from` (`YYYY-MM-01`): `occurred_on ≥`. */
  readonly desde?: string;
  /** Primer día del mes SIGUIENTE a `to` (`YYYY-MM-01`): `occurred_on <`. */
  readonly hasta?: string;
  readonly accountId?: string;
  readonly categoryId?: string;
  readonly subcategoryId?: string;
  /** `shared` o el `profileId` de un titular. */
  readonly holder?: string;
  readonly kinds?: readonly string[];
  readonly includeVoided: boolean;
};

/**
 * E-26 (A-6, EN-28.6): UNA consulta por página con `withSpaceRead`. Se lee `limit + 1` para saber si hay página siguiente:
 * con exactamente `limit` filas no hay `nextCursor`. El cursor es la posición `[occurred_on, created_at, id]` del último
 * ítem devuelto. Cada ítem es el `Movement` de E-27 (`editable` y `readOnlyReason` salen de `soloLectura`). Un id ajeno
 * en un filtro no es un error: no encuentra nada (S-5).
 */
export async function listarMovimientos(
  actor: Actor,
  consulta: ConsultaListaMovimientos,
  d: Dependencias = porDefecto,
): Promise<SalidaListaMovimientos> {
  const filas = await d.withSpaceRead(espacioDe(actor), (tx, spaceId) =>
    repo.listarMovimientos(tx, spaceId, consulta, consulta.limit + 1),
  );
  const hayMas = filas.length > consulta.limit;
  const pagina = hayMas ? filas.slice(0, consulta.limit) : filas;
  const ultimo = pagina[pagina.length - 1];
  return {
    items: pagina.map(aSalida),
    nextCursor:
      hayMas && ultimo
        ? codificarCursor({
            occurredOn: ultimo.occurredOn,
            createdAt: ultimo.createdAt,
            id: ultimo.id,
          })
        : null,
  };
}
