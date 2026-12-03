/** STUB del commit de pruebas (rojo) de F5-03: lo implementa el commit siguiente. */
export type AsignacionDominio = { readonly periodo: string; readonly centavos: bigint };
export type MovimientoDominio = {
  readonly kind: string;
  readonly amountCents: bigint;
  readonly occurredOn: string;
  readonly voided: boolean;
  readonly cuentaBorrada: boolean;
  readonly contraCuentaBorrada: boolean;
};
const pendiente = (): never => {
  throw new Error("no implementado (F5-03)");
};
export const primerDiaDelMesSiguiente: (periodo: string) => string = pendiente;
export const disponible: (
  asignaciones: readonly AsignacionDominio[],
  movimientos: readonly MovimientoDominio[],
  periodo: string,
) => bigint = pendiente;
