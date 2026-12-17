import type { MutationOptions, QueryClient } from "@tanstack/react-query";
import type { ErrorCliente, IdRuta, OpcionesDe, RespuestaDe } from "./api";

const pendiente = (): never => {
  throw new Error("no implementado");
};
export const crearQueryClient: (opciones: { irA: (ruta: "/entrar") => void }) => QueryClient =
  pendiente;
export const opcionesEscritura: <I extends IdRuta>(
  id: I,
) => MutationOptions<RespuestaDe<I>, ErrorCliente, OpcionesDe<I>> = pendiente;
