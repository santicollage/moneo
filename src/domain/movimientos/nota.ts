/**
 * La nota de un movimiento (F5-04a, caso 4): se recorta; vacía o de solo espacios es `null`. El tope de
 * 140 caracteres y la prohibición de caracteres de control se validan DESPUÉS, sobre el texto recortado.
 */
export function normalizarNota(texto: string): string | null {
  const recortada = texto.trim();
  return recortada === "" ? null : recortada;
}
