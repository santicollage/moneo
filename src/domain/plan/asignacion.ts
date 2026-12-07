/**
 * Reglas de la celda de asignación (F5-05b, RN-16, RN-18, EN-8, EN-29, D2, D3, D6, D8, A-1). TypeScript puro.
 *
 * Las usan dos quienes: los servicios de E-42 y E-43 (con lo que leen bajo el bloqueo del espacio) y `espacio/aplicar.ts` (el
 * dominio sin base de datos que comparan las propiedades y el caso 46). Las dos mitades son la MISMA decisión: aquí solo se
 * decide, no se lee ni se escribe. El orden de las comprobaciones es el de la tabla de comportamiento de la orden:
 *
 *   E-42:  versión → sin cambio → archivada → PA suficiente → escribir
 *   E-43:  referencias (primero el origen) → archivadas (primero el origen) → versiones (primero el origen)
 *          → rango A-1 (primero el origen) → escribir
 * (la categoría que no existe, el periodo y el cuerpo se resuelven ANTES de llamar aquí.)
 */
export type CeldaActual = { readonly centavos: bigint; readonly version: number };

export type DecisionFijar =
  | { readonly tipo: "conflicto_version" }
  | { readonly tipo: "sin_cambio" }
  | { readonly tipo: "archivada" }
  | { readonly tipo: "sin_por_asignar"; readonly maxAssignable: bigint }
  | { readonly tipo: "escribir"; readonly antes: bigint | null; readonly despues: bigint };

export type EntradaFijar = {
  /** La celda (categoría, periodo) como está AHORA (leída bajo el bloqueo), o `null` si no hay fila. */
  readonly celda: CeldaActual | null;
  /** La `version` que el cliente cree vigente; `null` = «no hay celda». */
  readonly versionEsperada: number | null;
  readonly nuevo: bigint;
  /** PA global antes de escribir (RN-03); puede ser negativo (RN-17). */
  readonly porAsignar: bigint;
  readonly archivada: boolean;
};

export type CampoMover = "fromCategoryId" | "toCategoryId";

export type LadoMover = {
  readonly existe: boolean;
  readonly archivada: boolean;
  readonly celda: CeldaActual | null;
  readonly versionEsperada: number | null;
};

export type DecisionMover =
  | { readonly tipo: "referencia_invalida"; readonly campo: CampoMover }
  | { readonly tipo: "archivada"; readonly campo: CampoMover }
  | { readonly tipo: "conflicto_version"; readonly campo: CampoMover }
  | { readonly tipo: "fuera_de_rango"; readonly campo: CampoMover }
  | {
      readonly tipo: "escribir";
      readonly origen: { readonly antes: bigint | null; readonly despues: bigint };
      readonly destino: { readonly antes: bigint | null; readonly despues: bigint };
    };

export type EntradaMover = {
  readonly origen: LadoMover;
  readonly destino: LadoMover;
  /** > 0. */
  readonly monto: bigint;
  /** A-1: |celda| ≤ máximo. */
  readonly maximo: bigint;
};

/** El primer periodo que existe (D6): la fecha mínima de apertura de F6-02. */
const PRIMER_PERIODO = "2000-01";

/** `periodo` (`YYYY-MM`) entre `2000-01` y el mes de `hoy` (`YYYY-MM-DD`), con el reloj de la app (D6, EN-29.4). */
export function periodoEnRango(periodo: string, hoy: string): boolean {
  return periodo >= PRIMER_PERIODO && periodo <= hoy.slice(0, 7);
}

/** El mes anterior a `periodo` (`YYYY-MM`); enero cruza el año (`2026-01` → `2025-12`, P3). */
export function periodoAnterior(periodo: string): string {
  const [anio = 0, mes = 1] = periodo.split("-").map(Number);
  return mes === 1
    ? `${String(anio - 1).padStart(4, "0")}-12`
    : `${String(anio).padStart(4, "0")}-${String(mes - 1).padStart(2, "0")}`;
}

/** UC-23 / D6: `periodo` está en rango Y tiene un periodo anterior en rango (`2000-01` no lo tiene). */
export function periodoRepetible(periodo: string, hoy: string): boolean {
  return periodoEnRango(periodo, hoy) && periodoEnRango(periodoAnterior(periodo), hoy);
}

/**
 * RN-16: lo que falta de PA para subir `subida` (> 0) centavos: `max(0, subida − PA)`. Con PA negativo cuenta entero lo que ya se
 * debe (P2). Es LA comparación de PA del plan: la usan `decidirFijar` (E-42), repetir mes (E-45) y su vista previa (E-44).
 */
export function faltaPorAsignar(porAsignar: bigint, subida: bigint): bigint {
  const falta = subida - porAsignar;
  return falta > 0n ? falta : 0n;
}

/** `null` con celda, un número sin celda o una versión que no es la vigente: el cliente miró una foto vieja (EN-8, A-3). */
const versionDistinta = (celda: CeldaActual | null, esperada: number | null): boolean =>
  esperada !== (celda?.version ?? null);

/**
 * E-42. RN-16: subir una celda exige PA suficiente (`nuevo > actual` y `faltaPorAsignar(PA, nuevo − actual) > 0` → no); bajar siempre se
 * permite, aunque PA siga negativo (D3). `maxAssignable` = celda actual + max(PA, 0) (D3, EN-29.2).
 */
export function decidirFijar(entrada: EntradaFijar): DecisionFijar {
  const { celda, versionEsperada, nuevo, porAsignar, archivada } = entrada;
  if (versionDistinta(celda, versionEsperada)) return { tipo: "conflicto_version" };
  const actual = celda?.centavos ?? 0n;
  if (nuevo === actual) return { tipo: "sin_cambio" };
  if (archivada) return { tipo: "archivada" };
  if (nuevo > actual && faltaPorAsignar(porAsignar, nuevo - actual) > 0n) {
    return {
      tipo: "sin_por_asignar",
      maxAssignable: actual + (porAsignar > 0n ? porAsignar : 0n),
    };
  }
  return { tipo: "escribir", antes: celda?.centavos ?? null, despues: nuevo };
}

const CAMPOS: readonly CampoMover[] = ["fromCategoryId", "toCategoryId"];

/**
 * E-43. RN-18: mover puede dejar el origen con D < 0 y nunca mira PA ni lo cambia: una resta y una suma del mismo monto.
 * Cada celda que no existe (versión `null`) se crea con su monto con signo.
 */
export function decidirMover(entrada: EntradaMover): DecisionMover {
  const lados: readonly LadoMover[] = [entrada.origen, entrada.destino];
  for (const [i, lado] of lados.entries()) {
    if (!lado.existe) return { tipo: "referencia_invalida", campo: CAMPOS[i]! };
  }
  for (const [i, lado] of lados.entries()) {
    if (lado.archivada) return { tipo: "archivada", campo: CAMPOS[i]! };
  }
  for (const [i, lado] of lados.entries()) {
    if (versionDistinta(lado.celda, lado.versionEsperada)) {
      return { tipo: "conflicto_version", campo: CAMPOS[i]! };
    }
  }
  const antesOrigen = entrada.origen.celda?.centavos ?? 0n;
  const antesDestino = entrada.destino.celda?.centavos ?? 0n;
  const despuesOrigen = antesOrigen - entrada.monto;
  const despuesDestino = antesDestino + entrada.monto;
  if (despuesOrigen < -entrada.maximo) return { tipo: "fuera_de_rango", campo: "fromCategoryId" };
  if (despuesDestino > entrada.maximo) return { tipo: "fuera_de_rango", campo: "toCategoryId" };
  return {
    tipo: "escribir",
    origen: { antes: entrada.origen.celda?.centavos ?? null, despues: despuesOrigen },
    destino: { antes: entrada.destino.celda?.centavos ?? null, despues: despuesDestino },
  };
}
