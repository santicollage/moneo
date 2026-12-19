// STUB (commit de pruebas en rojo)
import { z } from "zod";
import type { EntradaCrearCuenta, EntradaEditarCuenta } from "@/contracts/accounts";
import type { Modo } from "./saldo";

export type ValoresCrear = {
  name: string;
  type: "savings" | "checking" | "wallet" | "cash" | "credit_card";
  holder: string;
  openedOn: string;
  amount: string;
  mode: Modo;
};

export function esquemaCrear(hoy: string) {
  void hoy;
  return z.any() as z.ZodType<ValoresCrear, ValoresCrear>;
}
export function cuerpoCrear(v: ValoresCrear): EntradaCrearCuenta {
  void v;
  throw new Error("sin implementar");
}
export function cuerpoEditar(
  nuevo: { name: string; type: ValoresCrear["type"] },
  original: { name: string; type: ValoresCrear["type"]; version: number },
): EntradaEditarCuenta | null {
  void nuevo;
  void original;
  throw new Error("sin implementar");
}
