/** La pestaña está activa en su ruta y bajo ella (`/ajustes/espacio` marca «Ajustes»; `/ajustesx` no). */
export function rutaActiva(ruta: string, href: string): boolean {
  return ruta === href || ruta.startsWith(`${href}/`);
}

export const RUTA_NUEVO = "/movimiento/nuevo";
const CON_BOTON: readonly string[] = ["/plan", "/cuentas", "/estadisticas"];
/** Dónde sale el «+» en móvil: solo en las tres pestañas, no en lo que cuelga de ellas (F6-03a, c1). */
export const conBotonNuevo = (ruta: string): boolean => CON_BOTON.includes(ruta);

const EDITAR_MOVIMIENTO = /^\/cuentas\/movimientos\/[^/]+\/editar$/;
/** Solo el formulario: sin cabecera, píldora ni «+» en móvil, y los avisos esperan a que se salga (F6-03a c3, F6-03c c24). */
export const esPantallaCompleta = (ruta: string): boolean =>
  ruta === RUTA_NUEVO || EDITAR_MOVIMIENTO.test(ruta);
