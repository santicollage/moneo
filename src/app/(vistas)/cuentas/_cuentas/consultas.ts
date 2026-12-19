"use client";

// Consultas y escritura de Cuentas (F6-02b). Toda clave sale de `claves.ts` y empieza por el `spaceId` (c45).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import {
  ErrorCliente,
  intentar,
  pedir,
  type IdRuta,
  type OpcionesDe,
  type Problema,
  type ResultadoRuta,
} from "../../../_cliente/api";
import { useMe } from "../../../_sesion/use-me";
import { claves } from "./claves";

/** El espacio y la persona de la sesión. La guardia de `(vistas)` ya comprobó que hay sesión y espacio. */
export function useContextoEspacio() {
  const { datos } = useMe();
  return { spaceId: datos?.memberships[0]?.spaceId, perfilId: datos?.profile.id };
}

export const problemaDe = (error: unknown): Problema | undefined =>
  error === null || error === undefined
    ? undefined
    : error instanceof ErrorCliente
      ? error.problema
      : { code: "internal", status: 0 };

const pedirLista = async (spaceId: string) => (await pedir("E-18", { params: { spaceId } })).datos;

/** E-18: totales y cuentas (activas y archivadas). */
export function useLista(spaceId: string | undefined) {
  return useQuery({
    queryKey: claves.lista(spaceId ?? ""),
    enabled: spaceId !== undefined,
    queryFn: async () => pedirLista(spaceId ?? ""),
  });
}

/** E-19: una cuenta. */
export function useCuenta(spaceId: string | undefined, id: string) {
  return useQuery({
    queryKey: claves.detalle(spaceId ?? "", id),
    enabled: spaceId !== undefined,
    queryFn: async () =>
      (await pedir("E-19", { params: { spaceId: spaceId ?? "", accountId: id } })).datos,
  });
}

/** E-12: los miembros, para elegir titular. */
export function useMiembros(spaceId: string | undefined) {
  return useQuery({
    queryKey: claves.espacio(spaceId ?? ""),
    enabled: spaceId !== undefined,
    queryFn: async () => (await pedir("E-12", { params: { spaceId: spaceId ?? "" } })).datos,
  });
}

/** Recargas por nombre: la lista (E-18), una cuenta (E-19) o los miembros (E-12). */
export function useRecargas(spaceId: string | undefined) {
  const cliente = useQueryClient();
  const id = spaceId ?? "";
  return {
    /** Marca la lista como vieja: se vuelve a pedir al verla (y ya, si está a la vista). */
    lista: () => cliente.invalidateQueries({ queryKey: claves.lista(id) }),
    /** Vuelve a pedir E-18 ahora, esté a la vista o no (tras una escritura dudosa). */
    listaYa: () =>
      cliente
        .fetchQuery({ queryKey: claves.lista(id), queryFn: () => pedirLista(id), staleTime: 0 })
        .catch(() => undefined),
    cuenta: (cuentaId: string) =>
      cliente.invalidateQueries({ queryKey: claves.detalle(id, cuentaId) }),
    espacio: () => cliente.invalidateQueries({ queryKey: claves.espacio(id) }),
    guardarCuenta: (cuentaId: string, datos: unknown) =>
      cliente.setQueryData(claves.detalle(id, cuentaId), datos),
    olvidarCuenta: (cuentaId: string) =>
      cliente.removeQueries({ queryKey: claves.detalle(id, cuentaId) }),
  };
}

/**
 * Una escritura. Nunca lanza y NUNCA se reenvía sola (solo E-29 reintenta). Si la sesión terminó, se recarga E-10:
 * ese 401 vacía la caché y lleva a /entrar (consultas.ts).
 */
export function useEscribir() {
  const { reintentar } = useMe();
  return useCallback(
    async <I extends IdRuta>(id: I, opciones: OpcionesDe<I>): Promise<ResultadoRuta<I>> => {
      const r = await intentar(id, opciones);
      if (!r.ok && r.problema.code === "unauthenticated") reintentar();
      return r;
    },
    [reintentar],
  );
}
