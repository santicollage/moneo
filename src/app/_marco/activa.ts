/** La pestaña está activa en su ruta y bajo ella (`/ajustes/espacio` marca «Ajustes»; `/ajustesx` no). */
export function rutaActiva(ruta: string, href: string): boolean {
  return ruta === href || ruta.startsWith(`${href}/`);
}

export const RUTA_NUEVO = "/movimiento/nuevo";
const CON_BOTON: readonly string[] = ["/plan", "/cuentas", "/estadisticas"];
/** Dónde sale el «+» en móvil: solo en las tres pestañas, no en lo que cuelga de ellas (F6-03a, c1). */
export const conBotonNuevo = (ruta: string): boolean => CON_BOTON.includes(ruta);
