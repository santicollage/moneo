// Quién ve qué (F6-01b, casos 35, 43 y 44). Solo experiencia de uso: la autorización sigue en withPolicy y el HTML
// no lleva datos de nadie. Se evalúa en este orden:
//   1. hay datos, con espacio (aunque la última recarga fallara) → vista: mostrar · empezar: ir a /plan
//   2. hay datos, sin espacio → vista: ir a /empezar · empezar: mostrar
//   3. error `unauthenticated` → esperar (consultas.ts ya vacía la caché y va a /entrar: dos navegaciones serían un bucle)
//   4. cualquier otro error → error y «Reintentar». NUNCA navega: quien ya tiene espacio creería que no lo tiene
//   5. sin datos ni error → esperar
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

export function decidirAcceso({ datos, error, zona }: EntradaAcceso): DecisionAcceso {
  if (datos) {
    const conEspacio = datos.memberships.length > 0;
    if (conEspacio)
      return zona === "vista" ? { accion: "mostrar" } : { accion: "ir", destino: "/plan" };
    return zona === "vista" ? { accion: "ir", destino: "/empezar" } : { accion: "mostrar" };
  }
  if (error) return error.code === "unauthenticated" ? { accion: "esperar" } : { accion: "error" };
  return { accion: "esperar" };
}
