export type ErrorMonto = "formato" | "no_positivo" | "muy_grande";
export type ResultadoMonto = { ok: true; monto: string } | { ok: false; error: ErrorMonto };

const pendiente = (): never => {
  throw new Error("no implementado");
};
export const mostrarMonto: (monto: string) => string = pendiente;
export const leerMonto: (texto: string, opciones: { signo?: boolean }) => ResultadoMonto =
  pendiente;
