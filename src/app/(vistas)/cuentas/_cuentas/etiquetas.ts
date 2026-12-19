import type { SalidaCuenta } from "@/contracts/accounts";

// STUB (commit de pruebas en rojo)
export const ETIQUETA_TIPO: Record<SalidaCuenta["type"], string> = {
  savings: "",
  checking: "",
  wallet: "",
  cash: "",
  credit_card: "",
};
export function etiquetaTitular(h: SalidaCuenta["holder"]): string {
  void h;
  return "";
}
