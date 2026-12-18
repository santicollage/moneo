"use client";

// El token de invitación pendiente (F6-02-D, ARQ-14, caso 32): SOLO en la memoria de la pestaña, en un `useState`
// de un provider montado junto a `Proveedor`. Nunca en una variable de módulo (en el servidor se compartiría entre
// personas), ni en localStorage, sessionStorage, cookies o la URL.
import { createContext, useCallback, useContext, useMemo, useState } from "react";

type Valor = { token: string | null; guardar: (token: string) => void; limpiar: () => void };
const Contexto = createContext<Valor | null>(null);

export function TokenPendienteProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const guardar = useCallback((nuevo: string) => setToken(nuevo), []);
  const limpiar = useCallback(() => setToken(null), []);
  const valor = useMemo(() => ({ token, guardar, limpiar }), [token, guardar, limpiar]);
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useTokenPendiente(): Valor {
  const valor = useContext(Contexto);
  if (!valor) throw new Error("falta TokenPendienteProvider");
  return valor;
}
