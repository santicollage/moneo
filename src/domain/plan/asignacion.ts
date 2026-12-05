/**
 * Reglas de la celda de asignación (F5-05b, RN-16, RN-18, EN-8, EN-29, D2, D3, D8). TypeScript puro.
 * Pendiente: el cuerpo llega en el commit del código (las pruebas van antes).
 */
export type CeldaActual = { readonly centavos: bigint; readonly version: number };

export type DecisionFijar =
  | { readonly tipo: "conflicto_version" }
  | { readonly tipo: "sin_cambio" }
  | { readonly tipo: "archivada" }
  | { readonly tipo: "sin_por_asignar"; readonly maxAssignable: bigint }
  | { readonly tipo: "escribir"; readonly antes: bigint | null; readonly despues: bigint };

export type EntradaFijar = {
  readonly celda: CeldaActual | null;
  readonly versionEsperada: number | null;
  readonly nuevo: bigint;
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
  readonly monto: bigint;
  readonly maximo: bigint;
};

/** `periodo` (`YYYY-MM`) entre `2000-01` y el mes de `hoy` (`YYYY-MM-DD`), con el reloj de la app (D6, EN-29.4). */
export const periodoEnRango: (periodo: string, hoy: string) => boolean = () => {
  throw new Error("F5-05b: periodoEnRango sin implementar");
};

export const decidirFijar: (entrada: EntradaFijar) => DecisionFijar = () => {
  throw new Error("F5-05b: decidirFijar sin implementar");
};

export const decidirMover: (entrada: EntradaMover) => DecisionMover = () => {
  throw new Error("F5-05b: decidirMover sin implementar");
};
