"use client";

// Consultas de Movimientos (F6-03a y F6-03b). Toda clave sale de `claves.ts` y empieza por el `spaceId` (c51).
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { SalidaMovimiento } from "@/contracts/movements";
import { pedir } from "../../../_cliente/api";
import { consultaDe, type Filtros } from "../../cuentas/movimientos/_movimientos/filtros";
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

/** E-27: un movimiento. */
export function useMovimiento(spaceId: string | undefined, id: string | undefined) {
  return useQuery({
    queryKey: claves.detalle(spaceId ?? "", id ?? ""),
    enabled: spaceId !== undefined && id !== undefined,
    queryFn: async () =>
      (await pedir("E-27", { params: { spaceId: spaceId ?? "", movementId: id ?? "" } })).datos,
  });
}

/** E-26, de 50 en 50. Cada página lleva los mismos filtros que la primera (c27). */
export function useListaMovimientos(spaceId: string | undefined, filtros: Filtros) {
  return useInfiniteQuery({
    queryKey: claves.lista(spaceId ?? "", filtros),
    enabled: spaceId !== undefined,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      (
        await pedir("E-26", {
          params: { spaceId: spaceId ?? "" },
          query: { ...consultaDe(filtros), limit: "50", cursor: pageParam },
        })
      ).datos,
    getNextPageParam: (pagina) => pagina.nextCursor ?? undefined,
  });
}

/** E-26: los últimos 10 que tocan una cuenta (c36). */
export function useUltimosDeCuenta(spaceId: string, cuentaId: string) {
  return useQuery({
    queryKey: claves.deCuenta(spaceId, cuentaId),
    queryFn: async () =>
      (await pedir("E-26", { params: { spaceId }, query: { accountId: cuentaId, limit: "10" } }))
        .datos,
  });
}

/** Marca como viejas las listas y los detalles de movimientos (c38). */
export function useInvalidarMovimientos(spaceId: string) {
  const cliente = useQueryClient();
  return useCallback(
    () => cliente.invalidateQueries({ queryKey: claves.todos(spaceId) }),
    [cliente, spaceId],
  );
}

/**
 * Tras una duda, lo que las listas y los bloques de cuenta tenían de antes no se vuelve a mostrar: si no se pueden pedir de
 * nuevo, sale el error y no una lista sin el movimiento que se busca (F6-03b, c49). E-28 no: lo usa el formulario abierto.
 */
export function useOlvidarListas(spaceId: string) {
  const cliente = useQueryClient();
  return useCallback(() => {
    void cliente.resetQueries({ queryKey: claves.listas(spaceId) });
    void cliente.resetQueries({ queryKey: claves.cuentas(spaceId) });
  }, [cliente, spaceId]);
}

/** Marca como viejo todo lo del espacio: lo que está a la vista se vuelve a pedir ya. */
export function useInvalidarEspacio(spaceId: string) {
  const cliente = useQueryClient();
  return useCallback(
    () => cliente.invalidateQueries({ queryKey: claves.espacio(spaceId) }),
    [cliente, spaceId],
  );
}

/**
 * El detalle de UN movimiento en memoria (F6-03c): se escribe con lo que se acaba de saber, se vuelve a pedir si hay que
 * dejar que el servidor diga (un 404 solo llega a la pantalla por una consulta) y se olvida si ya no se sabe. Olvidar es
 * reiniciar y no quitar: si el detalle ya está a la vista (se salió de editar con el atrás), deja de mostrar lo de antes.
 */
export function useDetalleEnMemoria(spaceId: string) {
  const cliente = useQueryClient();
  return useMemo(
    () => ({
      guardar: (id: string, movimiento: SalidaMovimiento) =>
        cliente.setQueryData(claves.detalle(spaceId, id), movimiento),
      pedirDeNuevo: (id: string) =>
        cliente.invalidateQueries({ queryKey: claves.detalle(spaceId, id), exact: true }),
      olvidar: (id: string): void => {
        void cliente.resetQueries({ queryKey: claves.detalle(spaceId, id), exact: true });
      },
    }),
    [cliente, spaceId],
  );
}
