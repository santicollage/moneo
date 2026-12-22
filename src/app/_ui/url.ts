/** La búsqueda de una URL con un parámetro puesto (o quitado, con `null`) y los demás como estaban. Con su `?`, o vacía. */
export function conParametro(busqueda: string, param: string, valor: string | null): string {
  const p = new URLSearchParams(busqueda);
  if (valor === null) p.delete(param);
  else p.set(param, valor);
  const texto = p.toString();
  return texto ? `?${texto}` : "";
}
