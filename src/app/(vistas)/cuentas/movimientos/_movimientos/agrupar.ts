// Las páginas de E-26 → los días de la lista (F6-03b, c15 y c16). Puro.
import type { SalidaMovimiento } from "@/contracts/movements";
import { diaAnterior, mostrarFecha } from "../../../../_cliente/fechas";

export type Dia = { fecha: string; movimientos: SalidaMovimiento[] };

/**
 * Un grupo por fecha, en el orden en que llega. Entre una página y otra alguien pudo registrar algo y correr las filas: la
 * misma puede venir dos veces y cuenta una.
 */
export function agruparPorDia(paginas: { items: SalidaMovimiento[] }[]): Dia[] {
  const dias = new Map<string, Dia>();
  const vistos = new Set<string>();
  for (const m of paginas.flatMap((p) => p.items)) {
    if (vistos.has(m.id)) continue;
    vistos.add(m.id);
    const dia = dias.get(m.occurredOn);
    if (dia) dia.movimientos.push(m);
    else dias.set(m.occurredOn, { fecha: m.occurredOn, movimientos: [m] });
  }
  return [...dias.values()];
}

/** La fecha sale siempre: «hoy» es el del teléfono, que puede estar mal (c16). */
export function tituloDeDia(fecha: string, hoy: string): string {
  const texto = mostrarFecha(fecha);
  if (fecha === hoy) return `Hoy · ${texto}`;
  return fecha === diaAnterior(hoy) ? `Ayer · ${texto}` : texto;
}
