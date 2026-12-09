/**
 * Aplicación de operaciones sobre el estado de un espacio (F5-04c, T-7, D-c, D-d). TypeScript puro.
 *
 * Es LA MISMA composición de reglas que hacen los servicios de `src/server/{accounts,categories,movements}`, sin base
 * de datos, y se arma SOLO con funciones que ya existían (nada de reglas ni sumas nuevas):
 *   cuentas/estado (`aplicar`), cuentas/reglas, cuentas/saldo, cuentas/solo-lectura no hace falta aquí,
 *   movimientos/{referencias, reglas, edicion, titular} y categorias/reglas (`decidirArchivoCategoria`,
 *   `transicionArchivo`), más `plan/disponible` (por `derivados`).
 *
 * Una operación se acepta o se rechaza con el código del catálogo que daría el servicio; el orden de las reglas solo
 * importa para el motivo, no para la decisión. Un rechazo devuelve el MISMO estado (P-13). Editar reemplaza los campos
 * del mismo movimiento (mismo id, `version` + 1): NO es «anular + crear», para que P-7 no sea una tautología (D-d).
 */
import { decidirArchivoCategoria, transicionArchivo } from "../categorias/reglas";
import { aplicar as aplicarCuenta, type EstadoCuenta, type Operacion } from "../cuentas/estado";
import { aperturaEnRango } from "../cuentas/reglas";
import {
  camposCambiados,
  esAjuste,
  fechaEnRango,
  fusionar,
  origenIgualDestino,
  primeraReferenciaInvalida,
  primeraReferenciaInvalidaEnEdicion,
  referenciaGuardadaArchivada,
  sentidoDe,
  type CuerpoMovimiento,
  type FotoReferencias,
} from "../movimientos";
import {
  decidirFijar,
  decidirMover,
  periodoEnRango,
  periodoRepetible,
  type LadoMover,
} from "../plan/asignacion";
import { decidirRepetir } from "../plan/repetir";
import { disponibleDe, periodoActual, porAsignarDe, saldoDe, vistaRepetirDe } from "./derivados";
import {
  MONTO_MAXIMO_CENTS,
  type AsignacionEspacio,
  type CuentaEspacio,
  type EstadoEspacio,
  type MovimientoEspacio,
  type OperacionEspacio,
  type ResultadoEspacio,
} from "./estado";

const rechazo = (estado: EstadoEspacio, motivo: string): ResultadoEspacio => ({
  ok: false,
  motivo,
  estado,
});
const acepta = (estado: EstadoEspacio): ResultadoEspacio => ({ ok: true, estado });

/** La «foto» de referencias que lee el repositorio bajo el bloqueo: las cuentas NO borradas pedidas y la categoría. */
function fotoDe(
  estado: EstadoEspacio,
  cuentaIds: readonly string[],
  categoryId: string | null,
): FotoReferencias {
  const cuentas = new Map<string, { archived: boolean; openedOn: string }>();
  for (const c of estado.cuentas) {
    if (!c.deleted && cuentaIds.includes(c.id)) {
      cuentas.set(c.id, { archived: c.archived, openedOn: c.openedOn });
    }
  }
  const categoria =
    categoryId === null ? undefined : estado.categorias.find((c) => c.id === categoryId);
  return {
    cuentas,
    categoria: categoria
      ? {
          archived: categoria.archived,
          subcategorias: new Map(
            categoria.subcategorias.map((s) => [s.id, { archived: s.archived }]),
          ),
        }
      : null,
  };
}

function cuerpoDe(m: MovimientoEspacio): CuerpoMovimiento {
  return {
    kind: m.kind,
    amountCents: m.amountCents,
    accountId: m.accountId,
    counterAccountId: m.counterAccountId,
    categoryId: m.categoryId,
    subcategoryId: m.subcategoryId,
    occurredOn: m.occurredOn,
    note: null,
  };
}

function conMovimiento(estado: EstadoEspacio, nuevo: MovimientoEspacio): EstadoEspacio {
  return { ...estado, movimientos: estado.movimientos.map((m) => (m.id === nuevo.id ? nuevo : m)) };
}
function conCuenta(estado: EstadoEspacio, nueva: CuentaEspacio): EstadoEspacio {
  return { ...estado, cuentas: estado.cuentas.map((c) => (c.id === nueva.id ? nueva : c)) };
}

/** La cuenta como la ve `cuentas/estado`: saldo, cuántos movimientos la tocan (anulados incluidos, M-20) y titular. */
function estadoDeCuenta(estado: EstadoEspacio, c: CuentaEspacio): EstadoCuenta {
  return {
    archived: c.archived,
    deleted: c.deleted,
    balanceCents: saldoDe(estado, c.id),
    movimientos: estado.movimientos.filter(
      (m) => m.accountId === c.id || m.counterAccountId === c.id,
    ).length,
    holder: c.holder,
  };
}

// ───────────────────────────── cuentas ─────────────────────────────

function crearCuenta(
  estado: EstadoEspacio,
  op: Extract<OperacionEspacio, { tipo: "crear_cuenta" }>,
): ResultadoEspacio {
  if (!aperturaEnRango(op.openedOn, estado.hoy)) return rechazo(estado, "date_out_of_range");
  if (op.holder.kind === "member" && !estado.miembros.includes(op.holder.profileId)) {
    return rechazo(estado, "invalid_reference");
  }
  return acepta({
    ...estado,
    cuentas: [
      ...estado.cuentas,
      {
        id: op.id,
        holder: op.holder,
        openedOn: op.openedOn,
        openingBalanceCents: op.openingBalanceCents,
        archived: false,
        deleted: false,
      },
    ],
  });
}

function ajustarSaldo(
  estado: EstadoEspacio,
  op: Extract<OperacionEspacio, { tipo: "ajustar_saldo" }>,
): ResultadoEspacio {
  const cuenta = estado.cuentas.find((c) => c.id === op.accountId);
  if (!cuenta) return rechazo(estado, "not_found");
  const antes = estadoDeCuenta(estado, cuenta);
  const r = aplicarCuenta(antes, {
    tipo: "ajustar",
    objetivoCents: op.objetivoCents,
    esperadoCents: op.esperadoCents,
    maximoCents: MONTO_MAXIMO_CENTS,
  });
  if (!r.ok) return rechazo(estado, r.motivo);
  // «Sin cambio» (objetivo = saldo): se acepta sin escribir ningún movimiento.
  if (r.estado.balanceCents === antes.balanceCents) return acepta(estado);
  const diferencia = r.estado.balanceCents - antes.balanceCents;
  return acepta({
    ...estado,
    movimientos: [
      ...estado.movimientos,
      {
        id: op.id,
        kind: "balance_adjustment",
        direction: diferencia > 0n ? "inflow" : "outflow",
        amountCents: diferencia > 0n ? diferencia : -diferencia,
        accountId: cuenta.id,
        counterAccountId: null,
        categoryId: null,
        subcategoryId: null,
        occurredOn: estado.hoy,
        voided: false,
        version: 1,
      },
    ],
  });
}

function operarCuenta(
  estado: EstadoEspacio,
  op: Extract<
    OperacionEspacio,
    { tipo: "archivar_cuenta" | "desarchivar_cuenta" | "borrar_cuenta" }
  >,
): ResultadoEspacio {
  const cuenta = estado.cuentas.find((c) => c.id === op.accountId);
  if (!cuenta) return rechazo(estado, "not_found");
  const operacion: Operacion =
    op.tipo === "archivar_cuenta"
      ? { tipo: "archivar" }
      : op.tipo === "desarchivar_cuenta"
        ? { tipo: "desarchivar", miembrosActivos: new Set(estado.miembros) }
        : { tipo: "borrar" };
  const r = aplicarCuenta(estadoDeCuenta(estado, cuenta), operacion);
  if (!r.ok) return rechazo(estado, r.motivo);
  return acepta(
    conCuenta(estado, { ...cuenta, archived: r.estado.archived, deleted: r.estado.deleted }),
  );
}

// ───────────────────────────── movimientos ─────────────────────────────

function crearMovimiento(
  estado: EstadoEspacio,
  op: Extract<OperacionEspacio, { tipo: "crear_movimiento" }>,
): ResultadoEspacio {
  const cuerpo: CuerpoMovimiento = {
    kind: op.kind,
    amountCents: op.amountCents,
    accountId: op.accountId,
    counterAccountId: op.counterAccountId,
    categoryId: op.categoryId,
    subcategoryId: op.subcategoryId,
    occurredOn: op.occurredOn,
    note: null,
  };
  // Es una regla entre campos del cuerpo (400 en el contrato): no necesita la base.
  if (origenIgualDestino(cuerpo)) return rechazo(estado, "same_account");
  const cuentaIds = [op.accountId, ...(op.counterAccountId ? [op.counterAccountId] : [])];
  const foto = fotoDe(estado, cuentaIds, op.categoryId);
  if (primeraReferenciaInvalida(op, foto)) return rechazo(estado, "invalid_reference");
  const aperturas = cuentaIds.map((id) => foto.cuentas.get(id)!.openedOn);
  if (!fechaEnRango(op.occurredOn, estado.hoy, aperturas)) {
    return rechazo(estado, "date_out_of_range");
  }
  return acepta({
    ...estado,
    movimientos: [
      ...estado.movimientos,
      {
        id: op.id,
        kind: op.kind,
        direction: sentidoDe(op.kind),
        amountCents: op.amountCents,
        accountId: op.accountId,
        counterAccountId: op.counterAccountId,
        categoryId: op.categoryId,
        subcategoryId: op.subcategoryId,
        occurredOn: op.occurredOn,
        voided: false,
        version: 1,
      },
    ],
  });
}

/** RN-21: la primera referencia GUARDADA archivada (cuenta de origen, de destino o categoría), o nada. */
function guardadaArchivada(estado: EstadoEspacio, m: MovimientoEspacio) {
  const cuenta = (id: string | null) => estado.cuentas.find((c) => c.id === id);
  return referenciaGuardadaArchivada({
    kind: m.kind,
    accountArchived: cuenta(m.accountId)?.archived === true,
    counterArchived: cuenta(m.counterAccountId)?.archived === true,
    categoryArchived: estado.categorias.find((c) => c.id === m.categoryId)?.archived === true,
  });
}

function editarMovimiento(
  estado: EstadoEspacio,
  op: Extract<OperacionEspacio, { tipo: "editar_movimiento" }>,
): ResultadoEspacio {
  const m = estado.movimientos.find((x) => x.id === op.movementId);
  if (!m) return rechazo(estado, "not_found");
  if (esAjuste(m.kind)) return rechazo(estado, "not_editable");
  const guardado = cuerpoDe(m);
  const resultado = fusionar(guardado, op.cambios);
  if (origenIgualDestino(resultado)) return rechazo(estado, "same_account");
  if (m.voided) return rechazo(estado, "already_voided");
  const cambiados = camposCambiados(guardado, op.cambios);
  // A-3: nada cambia → se acepta sin escribir (ni versión ni auditoría).
  if (cambiados.length === 0) return acepta(estado);
  if (guardadaArchivada(estado, m)) return rechazo(estado, "resource_archived");
  const cuentaIds = [
    resultado.accountId,
    ...(resultado.counterAccountId ? [resultado.counterAccountId] : []),
  ];
  const foto = fotoDe(estado, cuentaIds, resultado.categoryId);
  if (primeraReferenciaInvalidaEnEdicion(resultado, cambiados, foto)) {
    return rechazo(estado, "invalid_reference");
  }
  const aperturas = cuentaIds.map((id) => foto.cuentas.get(id)!.openedOn);
  if (!fechaEnRango(resultado.occurredOn, estado.hoy, aperturas)) {
    return rechazo(estado, "date_out_of_range");
  }
  // En el lugar (D-d): el mismo movimiento con los campos del resultado y `version` + 1.
  return acepta(
    conMovimiento(estado, {
      ...m,
      amountCents: resultado.amountCents,
      accountId: resultado.accountId,
      counterAccountId: resultado.counterAccountId,
      categoryId: resultado.categoryId,
      subcategoryId: resultado.subcategoryId,
      occurredOn: resultado.occurredOn,
      version: m.version + 1,
    }),
  );
}

function anularMovimiento(
  estado: EstadoEspacio,
  op: Extract<OperacionEspacio, { tipo: "anular_movimiento" }>,
): ResultadoEspacio {
  const m = estado.movimientos.find((x) => x.id === op.movementId);
  if (!m) return rechazo(estado, "not_found");
  if (m.voided) return rechazo(estado, "already_voided");
  if (guardadaArchivada(estado, m)) return rechazo(estado, "resource_archived");
  return acepta(conMovimiento(estado, { ...m, voided: true, version: m.version + 1 }));
}

// ───────────────────────────── categorías ─────────────────────────────

const celdaDe = (estado: EstadoEspacio, categoryId: string, periodo: string) =>
  estado.asignaciones.find((a) => a.categoryId === categoryId && a.periodo === periodo);

/** Pone la celda (categoría, periodo) en `centavos`: si existe, `version + 1`; si no, la crea con `version` 1 (EN-8, M-10). */
function ponerCelda(
  asignaciones: readonly AsignacionEspacio[],
  categoryId: string,
  periodo: string,
  centavos: bigint,
): AsignacionEspacio[] {
  const i = asignaciones.findIndex((a) => a.categoryId === categoryId && a.periodo === periodo);
  if (i < 0) return [...asignaciones, { categoryId, periodo, centavos, version: 1 }];
  return asignaciones.map((a, k) => (k === i ? { ...a, centavos, version: a.version + 1 } : a));
}

/** Suma `delta` a la celda (categoría, periodo) si existe; si no, la crea (EN-8). */
function sumarACelda(
  asignaciones: readonly AsignacionEspacio[],
  categoryId: string,
  periodo: string,
  delta: bigint,
): AsignacionEspacio[] {
  const actual =
    asignaciones.find((a) => a.categoryId === categoryId && a.periodo === periodo)?.centavos ?? 0n;
  return ponerCelda(asignaciones, categoryId, periodo, actual + delta);
}

function operarCategoria(
  estado: EstadoEspacio,
  op: Extract<OperacionEspacio, { tipo: "archivar_categoria" | "desarchivar_categoria" }>,
): ResultadoEspacio {
  const categoria = estado.categorias.find((c) => c.id === op.categoryId);
  if (!categoria) return rechazo(estado, "not_found");
  const archivando = op.tipo === "archivar_categoria";
  if (
    transicionArchivo(categoria.archived, archivando ? "archivar" : "desarchivar") === "sin_cambio"
  ) {
    return acepta(estado);
  }
  let asignaciones = estado.asignaciones;
  if (archivando) {
    const periodo = periodoActual(estado);
    const celda = asignaciones.find((a) => a.categoryId === categoria.id && a.periodo === periodo);
    const decision = decidirArchivoCategoria(
      disponibleDe(estado, categoria.id),
      celda?.centavos ?? 0n,
      MONTO_MAXIMO_CENTS,
    );
    if (decision.tipo === "negativo") return rechazo(estado, "negative_available");
    if (decision.tipo === "fuera_de_rango") return rechazo(estado, "amount_out_of_range");
    if (decision.tipo === "devolver") {
      asignaciones = sumarACelda(asignaciones, categoria.id, periodo, -decision.centavos);
    }
  }
  return acepta({
    ...estado,
    asignaciones,
    categorias: estado.categorias.map((c) =>
      c.id === categoria.id ? { ...c, archived: archivando } : c,
    ),
  });
}

// ───────────────────────────── asignaciones (F5-05b) ─────────────────────────────

function crearCategoria(
  estado: EstadoEspacio,
  op: Extract<OperacionEspacio, { tipo: "crear_categoria" }>,
): ResultadoEspacio {
  return acepta({
    ...estado,
    categorias: [...estado.categorias, { id: op.id, archived: false, subcategorias: [] }],
  });
}

/** E-42: el mismo orden que el servicio (periodo → categoría → versión → sin cambio → archivada → PA → escribir). */
function fijarCelda(
  estado: EstadoEspacio,
  op: Extract<OperacionEspacio, { tipo: "fijar_celda" }>,
): ResultadoEspacio {
  if (!periodoEnRango(op.periodo.slice(0, 7), estado.hoy)) {
    return rechazo(estado, "period_out_of_range");
  }
  const categoria = estado.categorias.find((c) => c.id === op.categoryId);
  if (!categoria) return rechazo(estado, "not_found");
  const celda = celdaDe(estado, op.categoryId, op.periodo);
  const decision = decidirFijar({
    celda: celda ? { centavos: celda.centavos, version: celda.version } : null,
    versionEsperada: op.version,
    nuevo: op.centavos,
    porAsignar: porAsignarDe(estado),
    archivada: categoria.archived,
  });
  switch (decision.tipo) {
    case "conflicto_version":
      return rechazo(estado, "version_conflict");
    case "archivada":
      return rechazo(estado, "resource_archived");
    case "sin_por_asignar":
      return rechazo(estado, "insufficient_unassigned");
    case "sin_cambio":
      return acepta(estado);
    case "escribir":
      return acepta({
        ...estado,
        asignaciones: ponerCelda(estado.asignaciones, op.categoryId, op.periodo, decision.despues),
      });
  }
}

/** E-43: mismo orden que el servicio. Origen = destino es una regla del cuerpo (400), antes de todo. */
function moverAsignacion(
  estado: EstadoEspacio,
  op: Extract<OperacionEspacio, { tipo: "mover_asignacion" }>,
): ResultadoEspacio {
  if (op.fromCategoryId === op.toCategoryId) return rechazo(estado, "same_category");
  if (!periodoEnRango(op.periodo.slice(0, 7), estado.hoy)) {
    return rechazo(estado, "period_out_of_range");
  }
  const lado = (categoryId: string, versionEsperada: number | null): LadoMover => {
    const categoria = estado.categorias.find((c) => c.id === categoryId);
    const celda = celdaDe(estado, categoryId, op.periodo);
    return {
      existe: categoria !== undefined,
      archivada: categoria?.archived === true,
      celda: celda ? { centavos: celda.centavos, version: celda.version } : null,
      versionEsperada,
    };
  };
  const decision = decidirMover({
    origen: lado(op.fromCategoryId, op.fromVersion),
    destino: lado(op.toCategoryId, op.toVersion),
    monto: op.centavos,
    maximo: MONTO_MAXIMO_CENTS,
  });
  switch (decision.tipo) {
    case "referencia_invalida":
      return rechazo(estado, "invalid_reference");
    case "archivada":
      return rechazo(estado, "resource_archived");
    case "conflicto_version":
      return rechazo(estado, "version_conflict");
    case "fuera_de_rango":
      return rechazo(estado, "amount_out_of_range");
    case "escribir":
      return acepta({
        ...estado,
        asignaciones: ponerCelda(
          ponerCelda(estado.asignaciones, op.fromCategoryId, op.periodo, decision.origen.despues),
          op.toCategoryId,
          op.periodo,
          decision.destino.despues,
        ),
      });
  }
}

/**
 * E-45 (UC-23): el mismo orden que el servicio (periodo → vacío → huella → PA → escribir). El dominio no tiene cliente: la huella
 * que «recibe» es la de su propia vista (siempre coincide), así que `preview_stale` no se da aquí.
 */
function repetirMes(
  estado: EstadoEspacio,
  op: Extract<OperacionEspacio, { tipo: "repetir_mes" }>,
): ResultadoEspacio {
  if (!periodoRepetible(op.periodo.slice(0, 7), estado.hoy)) {
    return rechazo(estado, "period_out_of_range");
  }
  const vista = vistaRepetirDe(estado, op.periodo);
  const decision = decidirRepetir(vista, vista.fingerprint);
  switch (decision.tipo) {
    case "vacio":
      return acepta(estado);
    case "preview_stale":
      return rechazo(estado, "preview_stale");
    case "sin_por_asignar":
      return rechazo(estado, "insufficient_unassigned");
    case "escribir":
      return acepta({
        ...estado,
        asignaciones: decision.items.reduce(
          (asignaciones, i) => ponerCelda(asignaciones, i.categoryId, op.periodo, i.amountCents),
          estado.asignaciones,
        ),
      });
  }
}

/** Aplica UNA operación. No muta `estado`: devuelve el nuevo (o el mismo, si se rechaza). */
export function aplicarOperacion(estado: EstadoEspacio, op: OperacionEspacio): ResultadoEspacio {
  switch (op.tipo) {
    case "crear_cuenta":
      return crearCuenta(estado, op);
    case "crear_movimiento":
      return crearMovimiento(estado, op);
    case "ajustar_saldo":
      return ajustarSaldo(estado, op);
    case "editar_movimiento":
      return editarMovimiento(estado, op);
    case "anular_movimiento":
      return anularMovimiento(estado, op);
    case "archivar_cuenta":
    case "desarchivar_cuenta":
    case "borrar_cuenta":
      return operarCuenta(estado, op);
    case "archivar_categoria":
    case "desarchivar_categoria":
      return operarCategoria(estado, op);
    case "crear_categoria":
      return crearCategoria(estado, op);
    case "fijar_celda":
      return fijarCelda(estado, op);
    case "mover_asignacion":
      return moverAsignacion(estado, op);
    case "repetir_mes":
      return repetirMes(estado, op);
  }
}
