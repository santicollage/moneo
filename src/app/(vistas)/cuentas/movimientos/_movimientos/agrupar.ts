// Las páginas de E-26 → los días de la lista (F6-03b, c15 y c16). Puro.
import type { SalidaMovimiento } from "@/contracts/movements";

export type Dia = { fecha: string; movimientos: SalidaMovimiento[] };

export const agruparPorDia: (paginas: { items: SalidaMovimiento[] }[]) => Dia[] = () => [];
export const tituloDeDia: (fecha: string, hoy: string) => string = () => "";
