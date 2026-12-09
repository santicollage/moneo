/**
 * Reglas de categorías y subcategorías (F5-03, RN-21, RN-22, UC-18), sin base de datos ni HTTP.
 * El servicio las compone en el orden de M-4: recurso no encontrado → versión → estado sin cambio →
 * archivado → nombre → regla propia. Cada función devuelve el código del catálogo o una decisión.
 */

export type MotivoRechazo = "resource_archived";
export type Destino = "archivar" | "desarchivar";

/** Archivar lo archivado y desarchivar lo activo no escriben nada: el servicio responde 200 tal cual (caso 18). */
export function transicionArchivo(
  archivadaAhora: boolean,
  destino: Destino,
): "sin_cambio" | "cambiar" {
  return archivadaAhora === (destino === "archivar") ? "sin_cambio" : "cambiar";
}

/** RN-21: lo archivado no se edita. Renombrar o mover de grupo una categoría archivada. */
export function puedeEditarCategoria(archivada: boolean): MotivoRechazo | null {
  return archivada ? "resource_archived" : null;
}

/** RN-21 (caso 25): crear, archivar o desarchivar una subcategoría de una categoría archivada. */
export function puedeEscribirSubcategoria(categoriaArchivada: boolean): MotivoRechazo | null {
  return categoriaArchivada ? "resource_archived" : null;
}

/** Renombrar: además, una subcategoría archivada no se renombra. */
export function puedeRenombrarSubcategoria(
  categoriaArchivada: boolean,
  subArchivada: boolean,
): MotivoRechazo | null {
  return categoriaArchivada || subArchivada ? "resource_archived" : null;
}

export type DecisionArchivo =
  | { readonly tipo: "negativo" }
  | { readonly tipo: "sin_asignacion" }
  | { readonly tipo: "fuera_de_rango" }
  | { readonly tipo: "devolver"; readonly centavos: bigint };

/**
 * RN-21 con D = D(c, periodo actual) y la celda actual de (c, periodo actual): D < 0 → no se archiva (`negative_available`);
 * D = 0 → se archiva sin asignación; D > 0 → ese monto vuelve a Por asignar con una asignación NEGATIVA en el periodo actual,
 * y si la celda nueva (celda − D) quedaría por debajo de −máximo (A-1, CHECK `allocation_amount_bounded`) → `fuera_de_rango`
 * (422 `amount_out_of_range`, sin escribir). Orden: negativo → sin asignación → fuera de rango → devolver. Una sola función
 * para el dominio (`aplicar.ts`) y el servicio (E-35).
 */
export function decidirArchivoCategoria(
  disponibleCents: bigint,
  celdaActualCents: bigint,
  maximoCents: bigint,
): DecisionArchivo {
  if (disponibleCents < 0n) return { tipo: "negativo" };
  if (disponibleCents === 0n) return { tipo: "sin_asignacion" };
  if (celdaActualCents - disponibleCents < -maximoCents) return { tipo: "fuera_de_rango" };
  return { tipo: "devolver", centavos: disponibleCents };
}
