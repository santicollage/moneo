/**
 * Estado de un espacio en el dominio (F5-04c, T-7, D-c, D-d). TypeScript puro.
 *
 * Es el historial que una secuencia de operaciones va construyendo: cuentas, categorías, movimientos y
 * asignaciones. Sirve para las propiedades P-6, P-7, P-9 y P-13 y para el caso 61 (el servicio contra el
 * dominio). No guarda saldos ni disponibles: salen de las funciones que ya existen (`saldoDeCuenta`,
 * `agregados`, `disponible`) en `derivados`.
 */
import type { Sentido, Titular, TipoMovimiento } from "../cuentas/saldo";
import type { CambiosMovimiento } from "../movimientos/edicion";
import type { TipoMovimientoNuevo } from "../movimientos/reglas";

export type CuentaEspacio = {
  readonly id: string;
  readonly holder: Titular;
  /** `YYYY-MM-DD`. */
  readonly openedOn: string;
  readonly openingBalanceCents: bigint;
  readonly archived: boolean;
  readonly deleted: boolean;
};

export type SubcategoriaEspacio = { readonly id: string; readonly archived: boolean };

export type CategoriaEspacio = {
  readonly id: string;
  readonly archived: boolean;
  readonly subcategorias: readonly SubcategoriaEspacio[];
};

export type MovimientoEspacio = {
  readonly id: string;
  readonly kind: TipoMovimiento;
  readonly direction: Sentido | null;
  readonly amountCents: bigint;
  readonly accountId: string;
  readonly counterAccountId: string | null;
  readonly categoryId: string | null;
  readonly subcategoryId: string | null;
  /** `YYYY-MM-DD`. */
  readonly occurredOn: string;
  readonly voided: boolean;
  readonly version: number;
};

/** La celda (categoría, periodo) de asignación; `periodo` es `YYYY-MM-01`. `version` empieza en 1 y sube con cada escritura (EN-8). */
export type AsignacionEspacio = {
  readonly categoryId: string;
  readonly periodo: string;
  readonly centavos: bigint;
  readonly version: number;
};

export type EstadoEspacio = {
  /** «Hoy» según el reloj de la app (`YYYY-MM-DD`). El periodo actual es su mes. */
  readonly hoy: string;
  /** `profileId` de los miembros ACTIVOS (para desarchivar una cuenta). */
  readonly miembros: readonly string[];
  readonly cuentas: readonly CuentaEspacio[];
  readonly categorias: readonly CategoriaEspacio[];
  readonly movimientos: readonly MovimientoEspacio[];
  readonly asignaciones: readonly AsignacionEspacio[];
};

/** Una operación ya concreta: todos sus ids existen (o son los nuevos que ella misma trae). */
export type OperacionEspacio =
  | {
      readonly tipo: "crear_cuenta";
      readonly id: string;
      readonly holder: Titular;
      readonly openedOn: string;
      readonly openingBalanceCents: bigint;
    }
  | {
      readonly tipo: "crear_movimiento";
      readonly id: string;
      readonly kind: TipoMovimientoNuevo;
      readonly amountCents: bigint;
      readonly accountId: string;
      readonly counterAccountId: string | null;
      readonly categoryId: string | null;
      readonly subcategoryId: string | null;
      readonly occurredOn: string;
    }
  | {
      readonly tipo: "ajustar_saldo";
      /** Id del ajuste, si se crea. */
      readonly id: string;
      readonly accountId: string;
      readonly objetivoCents: bigint;
      readonly esperadoCents: bigint;
    }
  | {
      readonly tipo: "editar_movimiento";
      readonly movementId: string;
      readonly cambios: CambiosMovimiento;
    }
  | { readonly tipo: "anular_movimiento"; readonly movementId: string }
  | {
      readonly tipo: "archivar_cuenta" | "desarchivar_cuenta" | "borrar_cuenta";
      readonly accountId: string;
    }
  | {
      readonly tipo: "archivar_categoria" | "desarchivar_categoria";
      readonly categoryId: string;
    }
  /** Una categoría que nace a mitad de la historia (E-33): activa, sin subcategorías, sin celdas. */
  | { readonly tipo: "crear_categoria"; readonly id: string }
  /**
   * E-42: pone la celda (categoría, `periodo`) en `centavos` (con signo). `version` es la que el cliente cree vigente
   * (`null` = «no hay celda»).
   */
  | {
      readonly tipo: "fijar_celda";
      readonly categoryId: string;
      /** `YYYY-MM-01`. */
      readonly periodo: string;
      readonly centavos: bigint;
      readonly version: number | null;
    }
  /** E-43: mueve `centavos` (> 0) de la celda de `fromCategoryId` a la de `toCategoryId` en `periodo`. */
  | {
      readonly tipo: "mover_asignacion";
      readonly fromCategoryId: string;
      readonly toCategoryId: string;
      /** `YYYY-MM-01`. */
      readonly periodo: string;
      readonly centavos: bigint;
      readonly fromVersion: number | null;
      readonly toVersion: number | null;
    }
  /**
   * E-45 (F5-05c, UC-23): copia a las categorías elegibles de `periodo` el neto del mes anterior. Sin huella: el dominio decide
   * con lo que ve (la huella siempre coincide); su inválida a propósito es PA insuficiente.
   */
  | {
      readonly tipo: "repetir_mes";
      /** `YYYY-MM-01`. */
      readonly periodo: string;
    };

export type ResultadoEspacio =
  | { readonly ok: true; readonly estado: EstadoEspacio }
  | { readonly ok: false; readonly motivo: string; readonly estado: EstadoEspacio };

/** Lo que las pruebas comparan contra el SQL de referencia (D-h). */
export type Derivados = {
  /** Saldo de cada cuenta NO borrada. */
  readonly saldos: Readonly<Record<string, bigint>>;
  /** E: aperturas + ingresos + ajustes con signo (RN-06). */
  readonly entradaCents: bigint;
  /** PA = E − Σ asignaciones. */
  readonly porAsignarCents: bigint;
  /** D(c, periodo actual) de cada categoría, archivada o no. */
  readonly disponibles: Readonly<Record<string, bigint>>;
};

/**
 * El tope de un monto (A-1, `MAX_AMOUNT_CENTS` del contrato y CHECK de la migración `amount_limits`): 999.999.999,99.
 * Se repite aquí porque el dominio no importa `contracts`; `espacio.test.ts` comprueba que son el mismo número.
 */
export const MONTO_MAXIMO_CENTS = 99_999_999_999n;
