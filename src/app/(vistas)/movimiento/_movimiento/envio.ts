import type { MutationOptions } from "@tanstack/react-query";
import type { ErrorCliente, OpcionesDe, RespuestaDe } from "../../../_cliente/api";
import { opcionesEscritura } from "../../../_cliente/consultas";
import type { Decision } from "./decision-guardar";
import type { Cuerpo } from "./formulario";

export type Sobre = {
  perfilId: string;
  monto: string;
  titulo: string;
  resumen: string;
  nota: string;
  cuerpo: Cuerpo;
};
export type Fase = "editar" | "enviando" | "duda" | "anulado" | "reusada" | "fin";
export type Pantalla = {
  clave: string;
  fase: Fase;
  duda: boolean;
  sobre: Sobre | null;
  texto: string | null;
  movementId?: string;
};
export type AccionPantalla =
  | { tipo: "enviar"; sobre: Sobre }
  | { tipo: "reintentar" }
  | { tipo: "decidido"; decision: Decision }
  | { tipo: "de_nuevo"; clave: string };
export const pantallaInicial = (clave: string): Pantalla => ({
  clave,
  fase: "editar",
  duda: false,
  sobre: null,
  texto: null,
});
export const reducirPantalla: (p: Pantalla, arg: AccionPantalla) => Pantalla = (p) => p;
export const peticionDe = (spaceId: string, p: Pantalla): OpcionesDe<"E-29"> => ({
  params: { spaceId },
  body: p.sobre?.cuerpo as Cuerpo,
  claveIdempotencia: "",
});
export const opcionesGuardar: (
  arg: Set<string>,
) => MutationOptions<RespuestaDe<"E-29">, ErrorCliente, OpcionesDe<"E-29">> = () =>
  opcionesEscritura("E-29");
