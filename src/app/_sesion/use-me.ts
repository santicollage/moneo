"use client";

import { useQuery } from "@tanstack/react-query";
import { ErrorCliente, pedir, type Problema } from "../_cliente/api";

export type ResultadoRecarga = "con_espacio" | "sin_espacio" | "fallo";

/**
 * E-10: la consulta `["me"]`, una sola definición. Quien la usa comparte la misma caché.
 * `irAEntrarSi401: false` (solo /invitacion): un 401 no vacía la caché ni va a /entrar; la pantalla lo muestra.
 */
export function useMe({
  irAEntrarSi401 = true,
  activa = true,
}: { irAEntrarSi401?: boolean; activa?: boolean } = {}) {
  const consulta = useQuery({
    queryKey: ["me"],
    queryFn: async () => (await pedir("E-10", {})).datos,
    enabled: activa,
    ...(irAEntrarSi401 ? {} : { meta: { irAEntrarSi401: false } }),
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
    /** Recarga E-10 y dice qué encontró: la decisión de «¿se creó o se aceptó?» siempre pasa por aquí. */
    recargar: async (): Promise<ResultadoRecarga> => {
      const r = await consulta.refetch();
      if (r.isError || !r.data) return "fallo";
      return r.data.memberships.length > 0 ? "con_espacio" : "sin_espacio";
    },
  };
}
