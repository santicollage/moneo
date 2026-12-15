/**
 * Contratos de cuentas (ADR-007, `12-diseno-api.md` §2.3, EN-7, F5-02).
 *
 * - Entradas `strictObject`: un campo desconocido (`balance`, `spaceId`, `version` en E-20…) → 400.
 *   M-6: titular, apertura y saldo inicial no se editan; el PATCH no los acepta.
 * - Nombre: se recorta (trim) ANTES de validar, igual que el del espacio; 1 a 60 caracteres y sin
 *   caracteres de control (un `\u0000` pasaría Zod y Postgres lo rechazaría con un 500, H6).
 * - Dinero: entrada `SignedMoney` (string; un número JSON o `-0` → 400); salida `string` de 2 decimales
 *   (el servicio formatea con `formatCents`; `MoneyOut` es la forma documentada).
 * - `holder` es una unión discriminada: `{ kind: "member", profileId }` o `{ kind: "shared" }`.
 */
import { z } from "zod";
import { SignedMoney } from "./shared/money";
import { SIN_CONTROL } from "./shared/texto";

export const NombreCuenta = z.string().trim().min(1).max(60).regex(SIN_CONTROL);

export const TipoCuenta = z.enum(["savings", "checking", "wallet", "cash", "credit_card"]);

/** `version` es INT en la base: se acota para que un número enorme sea 400 y no un 500 de Postgres. */
export const Version = z.int().min(1).max(2_147_483_647);

/** Quién la tiene, en una entrada (E-20). */
export const TitularEntrada = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("member"), profileId: z.uuid() }),
  z.strictObject({ kind: z.literal("shared") }),
]);

/** Quién la tiene, en una salida. */
export const TitularSalida = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("member"), profileId: z.uuid(), displayName: z.string() }),
  z.strictObject({ kind: z.literal("shared") }),
]);

export const Dinero = z.string().regex(/^-?(0|[1-9]\d*)\.\d{2}$/);

export const Cuenta = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  type: TipoCuenta,
  holder: TitularSalida,
  openedOn: z.iso.date(),
  openingBalance: Dinero,
  balance: Dinero,
  archived: z.boolean(),
  version: z.int(),
});
export type SalidaCuenta = z.output<typeof Cuenta>;

export const ListaCuentas = z.strictObject({
  totals: z.strictObject({
    total: Dinero,
    byHolder: z.array(z.strictObject({ holder: TitularSalida, balance: Dinero })),
  }),
  accounts: z.array(Cuenta),
});
export type SalidaListaCuentas = z.output<typeof ListaCuentas>;

/** E-20. */
export const CrearCuenta = z.strictObject({
  name: NombreCuenta,
  type: TipoCuenta,
  holder: TitularEntrada,
  openedOn: z.iso.date(),
  openingBalance: SignedMoney,
});
export type EntradaCrearCuenta = z.output<typeof CrearCuenta>;

/** E-21. Sin al menos un campo no hay nada que cambiar (400). */
export const EditarCuenta = z
  .strictObject({
    name: NombreCuenta.optional(),
    type: TipoCuenta.optional(),
    version: Version,
  })
  .refine((v) => v.name !== undefined || v.type !== undefined, { error: "empty_patch" });
export type EntradaEditarCuenta = z.output<typeof EditarCuenta>;

/** E-22, E-23 y E-24. */
export const SoloVersion = z.strictObject({ version: Version });
export type EntradaSoloVersion = z.output<typeof SoloVersion>;

/** E-25 (EN-7). El cliente manda el saldo que quiere y el que vio en pantalla. */
export const AjustarSaldo = z.strictObject({
  targetBalance: SignedMoney,
  expectedBalance: SignedMoney,
});
export type EntradaAjustarSaldo = z.output<typeof AjustarSaldo>;

export const MovimientoAjuste = z.strictObject({
  id: z.uuid(),
  kind: z.literal("balance_adjustment"),
  direction: z.enum(["inflow", "outflow"]),
  amount: Dinero,
  accountId: z.uuid(),
  occurredOn: z.iso.date(),
});

/** 201 con el movimiento creado; 200 con `movement: null` si no hizo falta (EN-7, reintento). */
export const AjusteCreado = z.strictObject({ difference: Dinero, movement: MovimientoAjuste });
export const AjusteSinCambio = z.strictObject({
  difference: z.literal("0.00"),
  movement: z.null(),
});
export type SalidaAjuste = z.output<typeof AjusteCreado> | z.output<typeof AjusteSinCambio>;
