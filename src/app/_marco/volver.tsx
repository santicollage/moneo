"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { alCambiarRuta, alVolverDelNavegador, historialVacio, puedeVolver } from "./historial";

const Contexto = createContext<((alterno: string) => void) | null>(null);

/**
 * «Volver a donde se abrió» (F6-03a, c32): el atrás solo si se llegó navegando dentro de las vistas en esta carga; si no,
 * al destino alterno de la pantalla. El destino nunca sale de un parámetro de la URL.
 */
export function ProveedorVolver({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const ruta = usePathname();
  const historial = useRef(historialVacio());
  /** El atrás es asíncrono: sin esto, dos toques seguidos serían dos atrás y el segundo podría salir de la app. */
  const volviendo = useRef(false);

  // De layout: queda anotada en el mismo commit en que Next cambia la URL, aunque el atrás llegue enseguida.
  useLayoutEffect(() => {
    historial.current = alCambiarRuta(historial.current, ruta);
    volviendo.current = false;
  }, [ruta]);
  useEffect(() => {
    const alVolver = () => {
      historial.current = alVolverDelNavegador(historial.current, window.location.pathname);
    };
    // El navegador puede restaurar la página tal como quedó, con un «volver» a medias.
    const alRestaurar = (e: PageTransitionEvent) => {
      if (e.persisted) volviendo.current = false;
    };
    window.addEventListener("popstate", alVolver);
    window.addEventListener("pageshow", alRestaurar);
    return () => {
      window.removeEventListener("popstate", alVolver);
      window.removeEventListener("pageshow", alRestaurar);
    };
  }, []);

  const volver = useCallback(
    (alterno: string) => {
      if (volviendo.current) return;
      volviendo.current = true;
      if (puedeVolver(historial.current)) router.back();
      else router.replace(alterno);
    },
    [router],
  );
  return <Contexto.Provider value={volver}>{children}</Contexto.Provider>;
}

/** `alterno`: a dónde ir si no hay a dónde volver. Va aquí y no en lo que devuelve, que se pasa directo a `onClick`. */
export function useVolver(alterno = "/plan"): () => void {
  const volver = useContext(Contexto);
  if (!volver) throw new Error("falta ProveedorVolver");
  return useCallback(() => volver(alterno), [volver, alterno]);
}
