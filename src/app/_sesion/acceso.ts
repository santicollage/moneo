// Quién ve qué (F6-01b, casos 35, 43 y 44). Solo experiencia de uso: la autorización sigue en withPolicy.
export type Zona = "vista" | "empezar";
export type EntradaAcceso = {
  /** Lo último que respondió E-10 (puede ser de una carga anterior si la recarga falló). */
  datos?: { memberships: readonly unknown[] };
  /** El error de la última carga de E-10. */
  error?: { code: string };
  zona: Zona;
};
export type DecisionAcceso =
  | { accion: "mostrar" }
  | { accion: "ir"; destino: "/plan" | "/empezar" }
  | { accion: "esperar" }
  | { accion: "error" };

export const decidirAcceso: (e: EntradaAcceso) => DecisionAcceso = () => ({ accion: "esperar" });
