import type { z } from "zod";
import type { NuevoMovimiento, SalidaEntryContext } from "@/contracts/movements";

export type Tipo = "gasto" | "ingreso" | "transferir" | "reembolso";
export type Estado = {
  tipo: Tipo;
  monto: string;
  categoria: { id: string; sub: string | null } | null;
  cuenta: string | null;
  hacia: string | null;
  fecha: string | null;
  nota: string;
};
export type CampoRechazado =
  "accountId" | "fromAccountId" | "toAccountId" | "categoryId" | "subcategoryId" | "occurredOn";
export type Cuerpo = z.input<typeof NuevoMovimiento>;
type Ctx = SalidaEntryContext;

export const estadoInicial = (tipo: Tipo, cuenta: string | null): Estado => ({
  tipo,
  monto: "",
  categoria: null,
  cuenta,
  hacia: null,
  fecha: null,
  nota: "",
});
export const leerParametros: (arg: URLSearchParams) => {
  tipo: Tipo;
  cuenta: string | null;
} = () => ({
  tipo: "gasto",
  cuenta: null,
});
export const cambiarTipo: (e: Estado, arg: Tipo) => Estado = (e) => e;
export const elegirDesde: (e: Estado, arg: string) => Estado = (e) => e;
export const faltantes: (arg: Estado, brg: Ctx) => string[] = () => [];
export const textoFalta: (arg: string[]) => string | null = () => null;
export const errorMonto: (arg: string) => string | null = () => null;
export const errorNota: (arg: string) => string | null = () => null;
export const errorFecha: (arg: string | null, brg: string) => string | null = () => null;
export const sePuedeGuardar: (arg: Estado, brg: Ctx | undefined) => boolean = () => false;
export const opcionFecha: (arg: string, brg: string) => "hoy" | "ayer" | "otra" = () => "otra";
export const textoOtroMes: (arg: string, brg: string) => string | null = () => null;
export const resumen: (arg: Estado, brg: Ctx) => string = () => "";
export const cuerpoDe: (arg: Estado) => Cuerpo = () => ({}) as Cuerpo;
export const quitarCampo: (e: Estado, arg: CampoRechazado) => Estado = (e) => e;
export const hayAlgoEscrito: (
  arg: Estado,
  brg: { cuenta: string | null; fecha: string | null },
) => boolean = () => false;
