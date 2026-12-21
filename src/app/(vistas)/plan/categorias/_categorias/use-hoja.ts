"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Una hoja que vive en `?<param>=<valor>` (c16): abrir agrega una entrada al historial y el atrás la cierra; si la URL ya
 * traía el parámetro (recarga o enlace), cerrar reemplaza. Recargar con la hoja abierta nunca envía nada.
 */
export function useHojaEnUrl(param: string) {
  const router = useRouter();
  const ruta = usePathname();
  const valor = useSearchParams().get(param);
  const abiertaPorNosotros = useRef(false);

  useEffect(() => {
    if (valor === null) abiertaPorNosotros.current = false;
  }, [valor]);

  return {
    valor,
    abrir(nuevo: string) {
      abiertaPorNosotros.current = true;
      router.push(`${ruta}?${param}=${encodeURIComponent(nuevo)}`, { scroll: false });
    },
    cerrar() {
      if (abiertaPorNosotros.current) {
        abiertaPorNosotros.current = false;
        router.back();
      } else {
        router.replace(ruta, { scroll: false });
      }
    },
  };
}
