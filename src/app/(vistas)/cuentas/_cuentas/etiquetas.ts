import type { SalidaCuenta } from "@/contracts/accounts";

/** Etiqueta de cada tipo (c6). Un `Record` completo: una clave nueva de `TipoCuenta` sin etiqueta no compila. */
export const ETIQUETA_TIPO: Record<SalidaCuenta["type"], string> = {
  savings: "Ahorros",
  checking: "Corriente",
  wallet: "Billetera",
  cash: "Efectivo",
  credit_card: "Tarjeta de crédito",
};

/** El orden en que se ofrecen los tipos al crear o editar. */
export const TIPOS_EN_ORDEN = ["savings", "checking", "wallet", "cash", "credit_card"] as const;

/** Quién tiene la cuenta: su nombre, o «Compartida» (c7). */
export function etiquetaTitular(titular: SalidaCuenta["holder"]): string {
  return titular.kind === "member" ? titular.displayName : "Compartida";
}

/** «Nequi (Ana)» o «Conjunta (Compartida)»: dos cuentas con el mismo nombre se distinguen por su titular. */
export const cuentaConTitular = (nombre: string, titular?: SalidaCuenta["holder"]): string =>
  titular ? `${nombre} (${etiquetaTitular(titular)})` : nombre;
