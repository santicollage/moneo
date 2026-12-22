// Lo que dice cada movimiento (F6-03b, c17 y c37): título, segunda línea y monto con su signo. Puro.
import type { SalidaMovimiento } from "@/contracts/movements";

export type TextoFila = { titulo: string; segunda: string; monto: string };

/** Con `cuenta`, visto desde esa cuenta: la transferencia lleva signo y la segunda línea dice la fecha y no la cuenta. */
export const textoDeFila: (m: SalidaMovimiento, cuenta?: string) => TextoFila = () => ({
  titulo: "",
  segunda: "",
  monto: "",
});
