"use client";

// Consulta y recargas de Categorías (F6-02c). Lista y detalle comparten UNA consulta: E-32 con clave `[spaceId, "categorias"]` (c37).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { SalidaListaCategorias } from "@/contracts/categories";
import { pedir } from "../../../../_cliente/api";
import { claves } from "./claves";

export { problemaDe, useContextoEspacio, useEscribir } from "../../../cuentas/_cuentas/consultas";

const pedirLista = async (spaceId: string) => (await pedir("E-32", { params: { spaceId } })).datos;

/** E-32: categorías y subcategorías, activas y archivadas. */
export function useCategorias(spaceId: string | undefined) {
  return useQuery({
    queryKey: claves.lista(spaceId ?? ""),
    enabled: spaceId !== undefined,
    queryFn: async () => pedirLista(spaceId ?? ""),
  });
}

export function useRecargas(spaceId: string | undefined) {
  const cliente = useQueryClient();
  const id = spaceId ?? "";
  return useMemo(
    () => ({
      /** Marca la lista como vieja: se vuelve a pedir al verla (y ya, si está a la vista). */
      invalidar: () => cliente.invalidateQueries({ queryKey: claves.lista(id) }),
      /** Vuelve a pedir E-32 ahora y devuelve lo que llegó (tras una escritura dudosa o un conflicto). */
      recargarYa: (): Promise<SalidaListaCategorias | undefined> =>
        cliente
          .fetchQuery({ queryKey: claves.lista(id), queryFn: () => pedirLista(id), staleTime: 0 })
          .catch(() => undefined),
      /** Lo que E-32 tiene ahora en memoria (para leer la `version` vigente justo antes de escribir). */
      enMemoria: () => cliente.getQueryData<SalidaListaCategorias>(claves.lista(id)),
      /** Deja un aviso para la pantalla a la que se va (vive en memoria; nunca en el navegador). */
      dejarAviso: (texto: string) => cliente.setQueryData(claves.aviso(id), texto),
      /** Lo que dejó la pantalla anterior, sin tocarlo (se puede leer al pintar). */
      leerAviso: () => cliente.getQueryData<string>(claves.aviso(id)),
      /** Lo olvida: el aviso se muestra una sola vez. */
      olvidarAviso: () => cliente.removeQueries({ queryKey: claves.aviso(id) }),
    }),
    [cliente, id],
  );
}
