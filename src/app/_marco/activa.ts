/** La pestaña está activa en su ruta y bajo ella (`/ajustes/espacio` marca «Ajustes»; `/ajustesx` no). */
export function rutaActiva(ruta: string, href: string): boolean {
  return ruta === href || ruta.startsWith(`${href}/`);
}
