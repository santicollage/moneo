/**
 * Estadística de la medición (F5-05d). Percentil por RANGO MÁS CERCANO, sin interpolar: con n valores ordenados de menor a mayor,
 * pk es el valor en la posición ⌈k·n/100⌉ (base 1). Con 100 valores, p95 es el 95.º y p50 el 50.º.
 */
export function percentil(valores: readonly number[], k: number): number {
  const n = valores.length;
  if (n === 0) throw new Error("percentil: no hay valores");
  const ordenados = [...valores].sort((a, b) => a - b);
  const posicion = Math.min(n, Math.max(1, Math.ceil((k * n) / 100)));
  return ordenados[posicion - 1]!;
}

export const mediana = (valores: readonly number[]): number => percentil(valores, 50);
export const maximo = (valores: readonly number[]): number => percentil(valores, 100);
