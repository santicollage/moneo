/**
 * Contratos de movimientos (ADR-007, `12-diseno-api.md` §2.4 y §3.1, EN-28, F5-04a).
 *
 * - Entrada de E-29: `z.discriminatedUnion("kind", …)` y cada rama `strictObject`: un campo desconocido, un
 *   `kind` de ajuste (`balance_adjustment`, `closing_adjustment`) o cualquier otro → 400. El monto es
 *   `PositiveMoney`; el sentido lo da el `kind` (CT-06, RN-07 a RN-09), nunca el signo.
 * - Nota: se recorta ANTES de medirla; vacía o de solo espacios es `null`; máximo 140 tras recortar y sin
 *   caracteres de control (un `\u0000` pasaría Zod y Postgres lo rechazaría con un 500).
 * - Una transferencia con la misma cuenta de origen y destino es 400 `same_account` (regla entre campos del
 *   cuerpo: no necesita la base).
 * - Salida: `categoryAfter = { categoryId, period, available }` solo en gasto y reembolso, más `status` (RN-19, F5-05a: el mismo
 *   enum de E-41).
 * - E-26 (F5-04c, A-6, EN-28.6): la consulta es `ConsultaMovimientos` (un campo por parámetro; `kind` es un arreglo: se REPITE
 *   en la URL) y la salida `ListaMovimientos`. Un parámetro desconocido o repetido (salvo `kind`) y `from > to` son 400.
 * - E-30 (F5-04b, EN-28.5) valida en DOS niveles: `EditarMovimiento` (permisivo, antes del bloqueo: forma y al
 *   menos un campo) y, bajo el bloqueo y con el `kind` guardado, el esquema estricto de ese tipo
 *   (`esquemaEdicionDe`). `kind` nunca viaja; en una transferencia los campos son `fromAccountId` y `toAccountId`.
 */
import { z } from "zod";
import { normalizarNota } from "@/domain/movimientos/nota";
import { Dinero, TitularSalida, Version } from "./accounts";
import { Grupo } from "./categories";
import { CategoryAfter, type SalidaCategoryAfter } from "./plan";
import { PositiveMoney } from "./shared/money";
import { SIN_CONTROL } from "./shared/texto";

export const Nota = z
  .string()
  .transform(normalizarNota)
  .pipe(z.string().max(140).regex(SIN_CONTROL).nullable())
  .meta({
    type: "string",
    maxLength: 140,
    description: "Se recorta; vacía o de solo espacios queda en null. Sin caracteres de control.",
  });

const Fecha = z.iso.date();

const Ingreso = z.strictObject({
  kind: z.literal("income"),
  amount: PositiveMoney,
  accountId: z.uuid(),
  occurredOn: Fecha,
  note: Nota.optional(),
});
const Gasto = z.strictObject({
  kind: z.literal("expense"),
  amount: PositiveMoney,
  accountId: z.uuid(),
  categoryId: z.uuid(),
  subcategoryId: z.uuid().optional(),
  occurredOn: Fecha,
  note: Nota.optional(),
});
const Reembolso = z.strictObject({
  kind: z.literal("refund"),
  amount: PositiveMoney,
  accountId: z.uuid(),
  categoryId: z.uuid(),
  subcategoryId: z.uuid().optional(),
  occurredOn: Fecha,
  note: Nota.optional(),
});
const Transferencia = z
  .strictObject({
    kind: z.literal("transfer"),
    amount: PositiveMoney,
    fromAccountId: z.uuid(),
    toAccountId: z.uuid(),
    occurredOn: Fecha,
    note: Nota.optional(),
  })
  .refine((v) => v.fromAccountId.toLowerCase() !== v.toAccountId.toLowerCase(), {
    path: ["toAccountId"],
    error: "same_account",
  });

/** E-29. */
export const NuevoMovimiento = z.discriminatedUnion("kind", [
  Ingreso,
  Gasto,
  Reembolso,
  Transferencia,
]);
export type EntradaNuevoMovimiento = z.output<typeof NuevoMovimiento>;

/** `Idempotency-Key` (A-4): un UUID. */
export const ClaveIdempotencia = z.uuid();

/** Nombre de la cabecera de idempotencia (A-4): una sola constante para la ruta, el registro y OpenAPI. */
export const CABECERA_IDEMPOTENCIA = ["Idempotency", "Key"].join("-");
/** La cabecera como esquema de `DefinicionRuta.headers` (la publica `openapi.json`). */
export const CabecerasIdempotencia = z.object({
  [CABECERA_IDEMPOTENCIA]: ClaveIdempotencia.meta({
    description:
      "UUID generado por el cliente; la misma clave y el mismo cuerpo devuelven el mismo movimiento.",
  }),
});

// ───────────────────────────── E-30: editar ─────────────────────────────

const Cambios = {
  amount: PositiveMoney.optional(),
  occurredOn: Fecha.optional(),
  note: Nota.optional(),
};
const IdOpcional = z.uuid().optional();
const SubcategoriaOCero = z.uuid().nullable().optional();

/** Nivel 1 (antes del bloqueo): todos los campos editables de cualquier tipo, y al menos uno además de `version`. */
export const EditarMovimiento = z
  .strictObject({
    version: Version,
    ...Cambios,
    accountId: IdOpcional,
    fromAccountId: IdOpcional,
    toAccountId: IdOpcional,
    categoryId: IdOpcional,
    subcategoryId: SubcategoriaOCero,
  })
  .refine(
    (v) => Object.entries(v).some(([campo, valor]) => campo !== "version" && valor !== undefined),
    {
      error: "empty_patch",
    },
  );
export type EntradaEditarMovimiento = z.output<typeof EditarMovimiento>;

/** Nivel 2 (bajo el bloqueo), uno por tipo editable. Un campo de otro tipo es 400 (campo desconocido). */
const EdicionIngreso = z.strictObject({ version: Version, ...Cambios, accountId: IdOpcional });
const EdicionGastoOReembolso = z.strictObject({
  version: Version,
  ...Cambios,
  accountId: IdOpcional,
  categoryId: IdOpcional,
  subcategoryId: SubcategoriaOCero,
});
const EdicionTransferencia = z.strictObject({
  version: Version,
  ...Cambios,
  fromAccountId: IdOpcional,
  toAccountId: IdOpcional,
});

export type TipoEditable = "income" | "expense" | "refund" | "transfer";
export type EdicionDeTipo = z.output<
  typeof EdicionIngreso | typeof EdicionGastoOReembolso | typeof EdicionTransferencia
>;
export function esquemaEdicionDe(kind: TipoEditable) {
  switch (kind) {
    case "income":
      return EdicionIngreso;
    case "expense":
    case "refund":
      return EdicionGastoOReembolso;
    case "transfer":
      return EdicionTransferencia;
  }
}

// ───────────────────────────── salidas ─────────────────────────────

const Referencia = z.strictObject({ id: z.uuid(), name: z.string() });

export const MotivoSoloLectura = z.enum(["voided", "account_archived", "category_archived"]);

export const KindMovimiento = z.enum([
  "income",
  "expense",
  "refund",
  "transfer",
  "balance_adjustment",
  "closing_adjustment",
]);

export const Movimiento = z.strictObject({
  id: z.uuid(),
  kind: KindMovimiento,
  /** Solo en los ajustes: en los demás tipos el sentido lo da `kind`. */
  direction: z.enum(["inflow", "outflow"]).optional(),
  amount: Dinero,
  account: Referencia,
  toAccount: Referencia.optional(),
  category: z.strictObject({ id: z.uuid(), name: z.string(), group: Grupo }).optional(),
  subcategory: Referencia.optional(),
  occurredOn: z.iso.date(),
  note: z.string().nullable(),
  /** El titular de la cuenta de `account_id` (en una transferencia, la de origen), no quien lo registró. */
  holder: TitularSalida,
  /** El titular de `toAccount`: solo en `transfer` (EN-39). */
  toHolder: TitularSalida.optional(),
  createdBy: z.strictObject({ profileId: z.uuid(), displayName: z.string() }),
  voided: z.boolean(),
  editable: z.boolean(),
  readOnlyReason: MotivoSoloLectura.optional(),
  version: z.int(),
});
export type SalidaMovimiento = z.output<typeof Movimiento>;

// `CategoryAfter` vive en `./plan` (lo comparten E-29, E-30, E-31 y E-42); se re-exporta para no mover a sus usuarios.
export { CategoryAfter, type SalidaCategoryAfter };

/** 201 con el movimiento nuevo; 200 (con `Idempotent-Replayed: true`) con el mismo cuerpo si la clave se repite. */
export const MovimientoCreado = z.strictObject({
  movement: Movimiento,
  categoryAfter: CategoryAfter.optional(),
});
export type SalidaMovimientoCreado = z.output<typeof MovimientoCreado>;

/**
 * E-30 (F5-04b-D1): `categoryAfter` es la categoría RESULTANTE (siempre objeto, como en E-29 y E-31) y
 * `previousCategoryAfter` la ANTERIOR, solo si la edición cambió `categoryId`. Ambos ausentes en ingreso y transferencia.
 */
export const MovimientoEditado = z.strictObject({
  movement: Movimiento,
  categoryAfter: CategoryAfter.optional(),
  previousCategoryAfter: CategoryAfter.optional(),
});
export type SalidaMovimientoEditado = z.output<typeof MovimientoEditado>;

/** E-31: el movimiento anulado y, en gasto y reembolso, `categoryAfter` (misma forma que E-29). */
export const MovimientoAnulado = MovimientoCreado;
export type SalidaMovimientoAnulado = SalidaMovimientoCreado;

/** E-28. */
export const EntryContext = z.strictObject({
  today: z.iso.date(),
  accounts: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string(),
      type: z.enum(["savings", "checking", "wallet", "cash", "credit_card"]),
      holder: TitularSalida,
      isMine: z.boolean(),
    }),
  ),
  categories: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string(),
      group: Grupo,
      subcategories: z.array(Referencia),
    }),
  ),
  recents: z.array(z.strictObject({ categoryId: z.uuid(), subcategoryId: z.uuid().nullable() })),
});
export type SalidaEntryContext = z.output<typeof EntryContext>;

// ───────────────────────────── E-26: lista ─────────────────────────────

/** Un mes `YYYY-MM` (01–12). */
export const Mes = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  // Postgres no tiene año 0 y `to=9999-12` daría `10000-01-01`: un 500 si pasara.
  .refine((s) => Number(s.slice(0, 4)) >= 1 && Number(s.slice(0, 4)) <= 9998, {
    error: "month_range",
  })
  .meta({ description: "Mes YYYY-MM, inclusivo.", example: "2026-11" });

/**
 * Parámetros de consulta de E-26 (todos opcionales). `cursor` y `limit` llegan como texto y los validan `decodificarCursor`
 * (400 `invalid_cursor`) y `leerLimite` (400 `invalid_request`, 1 a 100, 50 por defecto). `kind` se repite:
 * `?kind=expense&kind=refund`.
 */
export const ConsultaMovimientos = z
  .strictObject({
    cursor: z
      .string()
      .optional()
      .meta({ description: "Opaco: el `nextCursor` de la página anterior." }),
    limit: z
      .string()
      .optional()
      .meta({ description: "Entero de 1 a 100 (50 por defecto).", example: "50" }),
    from: Mes.optional(),
    to: Mes.optional(),
    accountId: z
      .uuid()
      .optional()
      .meta({ description: "Movimientos que TOCAN la cuenta (origen o destino)." }),
    categoryId: z.uuid().optional(),
    subcategoryId: z.uuid().optional(),
    holder: z
      .union([z.literal("shared"), z.uuid()])
      .optional()
      .meta({
        description:
          "`shared` o el profileId de un titular: movimientos que tocan alguna cuenta de ese titular.",
      }),
    kind: z
      .array(KindMovimiento)
      .optional()
      .meta({
        description: "Se repite: `?kind=expense&kind=refund`. Sin él, todos.",
        param: { style: "form", explode: true },
      }),
    includeVoided: z
      .enum(["true", "false"])
      .optional()
      .meta({ description: "Por defecto `true`: los anulados salen marcados." }),
  })
  .refine((v) => v.from === undefined || v.to === undefined || v.from <= v.to, {
    path: ["from"],
    error: "from_after_to",
  });
export type EntradaConsultaMovimientos = z.output<typeof ConsultaMovimientos>;

export const ListaMovimientos = z.strictObject({
  items: z.array(Movimiento),
  /** `null` en la última página. */
  nextCursor: z.string().nullable(),
});
export type SalidaListaMovimientos = z.output<typeof ListaMovimientos>;
