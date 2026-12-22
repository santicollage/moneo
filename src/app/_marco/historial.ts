// Dónde estamos en el historial de esta carga (F6-03a, c32), sin tocar la URL ni el navegador. Sirve para una sola pregunta:
// ¿el atrás se queda dentro de la app? Un `replace` se cuenta como si fuera una entrada más; por eso, al volver, se busca la
// ruta hacia atrás en vez de restar uno.
type Posicion = { rutas: string[]; actual: number };
/** `antes`: la posición previa al último cambio de ruta, por si resulta que ese cambio era un atrás. */
export type Historial = Posicion & { antes?: Posicion };

export const historialVacio = (): Historial => ({ rutas: [], actual: -1 });

/** Cambió la ruta a la vista. Descarta lo que había adelante. */
export function alCambiarRuta(h: Historial, ruta: string): Historial {
  if (h.rutas[h.actual] === ruta) return h;
  const rutas = [...h.rutas.slice(0, h.actual + 1), ruta];
  return { rutas, actual: rutas.length - 1, antes: { rutas: h.rutas, actual: h.actual } };
}

/**
 * El atrás o el adelante del navegador. Una ruta que no se conoce es de antes de esta carga: empieza de nuevo.
 *
 * Next pinta la ruta dentro de su propio `popstate`, así que `alCambiarRuta` puede haber corrido ya y haberla contado como
 * nueva: si la ruta ya es la actual, se deshace ese cambio y se busca desde donde se estaba.
 */
export function alVolverDelNavegador(h: Historial, ruta: string): Historial {
  const { rutas, actual } = h.rutas[h.actual] === ruta && h.antes ? h.antes : h;
  if (rutas[actual] === ruta) return { rutas, actual };
  const atras = actual > 0 ? rutas.lastIndexOf(ruta, actual - 1) : -1;
  if (atras >= 0) return { rutas, actual: atras };
  const adelante = rutas.indexOf(ruta, actual + 1);
  return adelante >= 0 ? { rutas, actual: adelante } : { rutas: [ruta], actual: 0 };
}

export const puedeVolver = (h: Historial): boolean => h.actual > 0;
