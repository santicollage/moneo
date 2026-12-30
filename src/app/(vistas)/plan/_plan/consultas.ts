"use client";

// Consultas del Plan (F6-04a). Solo memoria: nada se guarda en el navegador (RNF-DIS-PWA-04).
import { useQuery } from "@tanstack/react-query";
import { pedir } from "../../../_cliente/api";
import { claves } from "./claves";

export { problemaDe, useContextoEspacio } from "../../cuentas/_cuentas/consultas";
export { useContextoRegistro } from "../../movimiento/_movimiento/consultas";

/**
 * E-41. `gcTime: 0`: un mes que se dejó de ver se olvida; al volver se pide de nuevo y no se enseña una cifra vieja
 * mientras llega, ni si falla (c5).
 */
export function usePlan(spaceId: string | undefined, periodo: string | null) {
  return useQuery({
    queryKey: claves.plan(spaceId ?? "", periodo ?? ""),
    enabled: spaceId !== undefined && periodo !== null,
    gcTime: 0,
    queryFn: async () =>
      (await pedir("E-41", { params: { spaceId: spaceId ?? "", period: periodo ?? "" } })).datos,
  });
}
