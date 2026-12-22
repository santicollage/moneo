"use client";

// Consultas de Registrar movimientos (F6-03a). Toda clave sale de `claves.ts` y empieza por el `spaceId` (c51).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { pedir } from "../../../_cliente/api";
import { claves } from "./claves";

export { problemaDe, useContextoEspacio } from "../../cuentas/_cuentas/consultas";

/**
 * E-28. `gcTime: 0`: al salir se olvida y cada formulario arranca con una respuesta nueva. Con la de ayer en memoria, «Hoy»
 * dejaría puesta la fecha de ayer sin que nadie la eligiera.
 */
export function useContextoRegistro(spaceId: string | undefined) {
  return useQuery({
    queryKey: claves.contexto(spaceId ?? ""),
    enabled: spaceId !== undefined,
    gcTime: 0,
    queryFn: async () => (await pedir("E-28", { params: { spaceId: spaceId ?? "" } })).datos,
  });
}

/** Quién tiene la sesión AHORA según el servidor (E-10), sin pasar por la caché. */
export const personaActual = async (): Promise<string> =>
  (await pedir("E-10", {})).datos.profile.id;

/** E-27: el movimiento que ya se guardó con esta clave (c44). */
export function useMovimiento(spaceId: string, id: string | undefined) {
  return useQuery({
    queryKey: claves.detalle(spaceId, id ?? ""),
    enabled: id !== undefined,
    queryFn: async () => (await pedir("E-27", { params: { spaceId, movementId: id ?? "" } })).datos,
  });
}

/** Marca como viejo todo lo del espacio: lo que está a la vista se vuelve a pedir ya. */
export function useInvalidarEspacio(spaceId: string) {
  const cliente = useQueryClient();
  return useCallback(
    () => cliente.invalidateQueries({ queryKey: claves.espacio(spaceId) }),
    [cliente, spaceId],
  );
}
