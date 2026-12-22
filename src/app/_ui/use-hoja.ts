"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { conParametro } from "./url";

/**
 * Una hoja que vive en `?<param>=<valor>` (F6-02c, c16): abrir agrega una entrada al historial y el atrás la cierra; si la
 * URL ya traía el parámetro (recarga o enlace), cerrar reemplaza. Recargar con la hoja abierta nunca envía nada. Los demás
 * parámetros de la URL no se tocan (F6-03b, c28).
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
      router.push(`${ruta}${conParametro(window.location.search, param, nuevo)}`, {
        scroll: false,
      });
    },
    cerrar() {
      // Si la persona ya salió con el atrás o abrió otra hoja (petición en vuelo), no hay nada que cerrar.
      const aqui = window.location;
      if (aqui.pathname !== ruta || new URLSearchParams(aqui.search).get(param) !== valor) return;
      if (abiertaPorNosotros.current) {
        abiertaPorNosotros.current = false;
        router.back();
      } else {
        router.replace(`${ruta}${conParametro(aqui.search, param, null)}`, { scroll: false });
      }
    },
    /** Cierra la hoja y deja `destino` en SU entrada: un atrás vuelve a lo que había antes de abrirla (F6-03b, c28). */
    cerrarEn(destino: string) {
      abiertaPorNosotros.current = false;
      router.replace(destino, { scroll: false });
    },
  };
}
