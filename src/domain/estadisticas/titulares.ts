import type { Titular, TitularConNombre } from "../cuentas/saldo";
import type { EntradaPorTitular } from "./tipos";

export type GastoDeTitular = {
  readonly holder: Titular;
  readonly expensesCents: bigint;
};

/** D4: miembros activos y «compartida» siempre, más los titulares con la membresía terminada que tengan movimientos. STUB. */
export function armarPorTitular(
  _activos: readonly { readonly profileId: string; readonly displayName: string }[],
  _nombres: Readonly<Record<string, string>>,
  _gastos: readonly GastoDeTitular[],
): EntradaPorTitular[] {
  void [_activos, _nombres, _gastos];
  throw new Error("armarPorTitular: sin implementar");
}

export type { TitularConNombre };
