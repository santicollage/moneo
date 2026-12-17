"use client";

import { useQuery } from "@tanstack/react-query";
import { ErrorCliente, pedir, type Problema } from "../_cliente/api";

/** E-10: la consulta `["me"]`, una sola definición. Quien la usa comparte la misma caché. */
export function useMe() {
  const consulta = useQuery({
    queryKey: ["me"],
    queryFn: async () => (await pedir("E-10", {})).datos,
  });
  const problema: Problema | undefined =
    consulta.error === null
      ? undefined
      : consulta.error instanceof ErrorCliente
        ? consulta.error.problema
        : { code: "internal", status: 0 };
  return {
    datos: consulta.data,
    error: problema,
    reintentar: () => void consulta.refetch(),
  };
}
