"use client";

// Los avisos que sobreviven a una navegación (F6-03a). Va por ENCIMA de `Proveedor` (TanStack Query) para que perder la
// sesión pueda dejar dicho algo en /entrar. Solo estado de React: nunca una variable de módulo, la URL ni el navegador.
import { createContext, useContext, useMemo, useReducer } from "react";
import { ESTADO_INICIAL, reducirAvisos, type AccionAvisos, type EstadoAvisos } from "./estado";

type Valor = { estado: EstadoAvisos; avisar: (accion: AccionAvisos) => void };
const Contexto = createContext<Valor | null>(null);

export function ProveedorAvisos({ children }: { children: React.ReactNode }) {
  const [estado, avisar] = useReducer(reducirAvisos, ESTADO_INICIAL);
  const valor = useMemo(() => ({ estado, avisar }), [estado]);
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useAvisos(): Valor {
  const valor = useContext(Contexto);
  if (!valor) throw new Error("falta ProveedorAvisos");
  return valor;
}
