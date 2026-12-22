// Que recargar la página no haga repetir un movimiento (F6-03b, D14): el formulario nuevo trae otra clave, así que un gasto
// en duda que se vuelve a escribir se registra dos veces.
import { useLayoutEffect } from "react";

/**
 * Mientras no se sepa si se guardó, recargar o cerrar pide confirmación (el texto lo pone el navegador). Solo entonces: con
 * el formulario sin enviar no se pierde nada que importe. De layout: deja de escuchar en el mismo commit en que se resuelve.
 */
export function useConfirmarAlRecargar(enDuda: boolean): void {
  useLayoutEffect(() => {
    if (!enDuda) return;
    const alSalir = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true; // Chromium anterior al 119 solo pregunta con esto.
    };
    window.addEventListener("beforeunload", alSalir);
    return () => window.removeEventListener("beforeunload", alSalir);
  }, [enDuda]);
}

/** Mientras la pantalla está montada, deslizar hacia abajo no recarga la página. Al salir vuelve el valor anterior. */
export function useSinRecargaAlDeslizar(): void {
  useLayoutEffect(() => {
    const { style } = document.documentElement;
    const anterior = style.overscrollBehaviorY;
    style.overscrollBehaviorY = "contain";
    return () => {
      style.overscrollBehaviorY = anterior;
    };
  }, []);
}
