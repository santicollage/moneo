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
 * - Salida: `categoryAfter = { categoryId, period, available }` solo en gasto y reembolso, SIN `status`
 *   (EN-28.3: lo agrega F5-05).
 */
import { z } from "zod";
import { normalizarNota } from "@/domain/movimientos/nota";
import { Dinero, TitularSalida } from "./accounts";
import { Grupo } from "./categories";
import { PositiveMoney } from "./shared/money";

export const Nota = z
  .string()
  .transform(normalizarNota)
  .pipe(
    z
      .string()
      .max(140)
      .regex(/^[^\p{Cc}]*$/u)
      .nullable(),
  )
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

// ───────────────────────────── salidas ─────────────────────────────

const Referencia = z.strictObject({ id: z.uuid(), name: z.string() });

export const MotivoSoloLectura = z.enum(["voided", "account_archived", "category_archived"]);

export const Movimiento = z.strictObject({
  id: z.uuid(),
  kind: z.enum([
    "income",
    "expense",
    "refund",
    "transfer",
    "balance_adjustment",
    "closing_adjustment",
  ]),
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
  createdBy: z.strictObject({ profileId: z.uuid(), displayName: z.string() }),
  voided: z.boolean(),
  editable: z.boolean(),
  readOnlyReason: MotivoSoloLectura.optional(),
  version: z.int(),
});
export type SalidaMovimiento = z.output<typeof Movimiento>;

export const CategoryAfter = z.strictObject({
  categoryId: z.uuid(),
  period: z.string().regex(/^\d{4}-\d{2}$/),
  available: Dinero,
});
export type SalidaCategoryAfter = z.output<typeof CategoryAfter>;

/** 201 con el movimiento nuevo; 200 (con `Idempotent-Replayed: true`) con el mismo cuerpo si la clave se repite. */
export const MovimientoCreado = z.strictObject({
  movement: Movimiento,
  categoryAfter: CategoryAfter.optional(),
});
export type SalidaMovimientoCreado = z.output<typeof MovimientoCreado>;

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
