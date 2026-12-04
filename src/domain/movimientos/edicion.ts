/**
 * Edición de un movimiento (F5-04b, E-30, UC-15, A-3, A-10, A-15, RN-08, RN-21). TypeScript puro: fusiona lo
 * guardado con los cambios pedidos, decide qué cambió realmente y qué referencias hay que validar. Lo reutiliza
 * F5-04c (P-7). Todo sobre el cuerpo NORMALIZADO (`CuerpoMovimiento`): ids en minúscula, «ausente» = `null`.
 * En una transferencia `accountId` es el origen y `counterAccountId` el destino.
 */
import type { CuerpoMovimiento } from "./idempotencia";
import {
  primeraReferenciaInvalida,
  type CampoReferencia,
  type FotoReferencias,
} from "./referencias";
import type { TipoMovimientoNuevo } from "./reglas";

export type CampoEditable =
  | "amountCents"
  | "accountId"
  | "counterAccountId"
  | "categoryId"
  | "subcategoryId"
  | "occurredOn"
  | "note";

/** Lo que pide la petición. Un campo ausente (`undefined`) no se toca; `null` solo existe en subcategoría y nota. */
export type CambiosMovimiento = {
  readonly amountCents?: bigint;
  readonly accountId?: string;
  readonly counterAccountId?: string;
  readonly categoryId?: string;
  readonly subcategoryId?: string | null;
  readonly occurredOn?: string;
  readonly note?: string | null;
};

/** El estado de archivo de lo que el movimiento guarda hoy (RN-21). */
export type ArchivadosGuardados = {
  readonly kind: string;
  readonly accountArchived: boolean;
  readonly counterArchived: boolean;
  readonly categoryArchived: boolean;
};

/** A-15: los ajustes no se editan (se anulan). */
export function esAjuste(kind: string): boolean {
  return kind === "balance_adjustment" || kind === "closing_adjustment";
}

const minuscula = (id: string | null): string | null => (id === null ? null : id.toLowerCase());

/** Lo guardado con los cambios encima. `kind` nunca cambia; los ids quedan en minúscula. */
export function fusionar(guardado: CuerpoMovimiento, cambios: CambiosMovimiento): CuerpoMovimiento {
  return {
    kind: guardado.kind,
    amountCents: cambios.amountCents ?? guardado.amountCents,
    accountId: (cambios.accountId ?? guardado.accountId).toLowerCase(),
    counterAccountId: minuscula(cambios.counterAccountId ?? guardado.counterAccountId),
    categoryId: minuscula(cambios.categoryId ?? guardado.categoryId),
    subcategoryId: minuscula(
      cambios.subcategoryId === undefined ? guardado.subcategoryId : cambios.subcategoryId,
    ),
    occurredOn: cambios.occurredOn ?? guardado.occurredOn,
    note: cambios.note === undefined ? guardado.note : cambios.note,
  };
}

/**
 * Los campos cuyo valor NORMALIZADO difiere de lo guardado, en el orden de la tabla de comportamiento (monto,
 * cuenta, contracuenta, categoría, subcategoría, fecha, nota). Vacío = «sin cambio» (A-3): no se escribe.
 */
export function camposCambiados(
  guardado: CuerpoMovimiento,
  cambios: CambiosMovimiento,
): CampoEditable[] {
  const r = fusionar(guardado, cambios);
  const mismo = (a: string | null, b: string | null) => minuscula(a) === minuscula(b);
  const cambiados: CampoEditable[] = [];
  if (r.amountCents !== guardado.amountCents) cambiados.push("amountCents");
  if (!mismo(r.accountId, guardado.accountId)) cambiados.push("accountId");
  if (!mismo(r.counterAccountId, guardado.counterAccountId)) cambiados.push("counterAccountId");
  if (!mismo(r.categoryId, guardado.categoryId)) cambiados.push("categoryId");
  if (!mismo(r.subcategoryId, guardado.subcategoryId)) cambiados.push("subcategoryId");
  if (r.occurredOn !== guardado.occurredOn) cambiados.push("occurredOn");
  if (r.note !== guardado.note) cambiados.push("note");
  return cambiados;
}

/**
 * RN-21 / A-10 / EN-28.5: la primera referencia GUARDADA que está archivada, con el nombre de campo del API
 * (cuenta de origen, cuenta de destino, categoría, en ese orden). Vale aunque la edición la cambie por otra.
 * La subcategoría guardada archivada NO bloquea (c43): no se mira aquí.
 */
export function referenciaGuardadaArchivada(g: ArchivadosGuardados): CampoReferencia | null {
  if (g.accountArchived) return g.kind === "transfer" ? "fromAccountId" : "accountId";
  if (g.counterArchived) return "toAccountId";
  if (g.categoryArchived) return "categoryId";
  return null;
}

/**
 * A-10 / RN-08 en una edición: la primera referencia del RESULTADO que no sirve, en el orden cuenta, destino,
 * categoría, subcategoría. Las referencias no cambiadas ya pasaron el 409 de lo guardado; la subcategoría solo se
 * valida como activa si es NUEVA (la guardada archivada sigue valiendo), pero en todo caso debe ser de la
 * categoría resultante: si cambia la categoría y la subcategoría guardada es de la otra, es `subcategoryId`.
 */
export function primeraReferenciaInvalidaEnEdicion(
  resultado: CuerpoMovimiento,
  cambiados: readonly CampoEditable[],
  foto: FotoReferencias,
): CampoReferencia | null {
  const subcategoriaNueva = cambiados.includes("subcategoryId");
  const invalida = primeraReferenciaInvalida(
    {
      kind: resultado.kind as TipoMovimientoNuevo,
      accountId: resultado.accountId,
      counterAccountId: resultado.counterAccountId,
      categoryId: resultado.categoryId,
      subcategoryId: subcategoriaNueva ? resultado.subcategoryId : null,
    },
    foto,
  );
  if (invalida) return invalida;
  if (resultado.subcategoryId !== null) {
    const deLaCategoria = foto.categoria?.subcategorias.has(resultado.subcategoryId) === true;
    if (!deLaCategoria) return "subcategoryId";
  }
  return null;
}

/** M-20 / c38: una transferencia (ya fusionada) con el mismo origen y destino. */
export function origenIgualDestino(resultado: CuerpoMovimiento): boolean {
  return (
    resultado.kind === "transfer" &&
    resultado.counterAccountId !== null &&
    resultado.accountId.toLowerCase() === resultado.counterAccountId.toLowerCase()
  );
}
