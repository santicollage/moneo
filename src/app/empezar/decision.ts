export type RespuestaCrear =
  { ok: true } | { ok: false; problema: { code: string; status: number; escritura?: true } };
export type Recarga = "pendiente" | "con_espacio" | "sin_espacio" | "fallo";
export type DecisionCreacion =
  | { accion: "recargar" }
  | { accion: "ir"; destino: "/plan" }
  | { accion: "creado_sin_recarga" }
  | { accion: "formulario"; mensaje: string };

export function decidirCreacion(entrada: {
  respuesta: RespuestaCrear;
  recarga: Recarga;
}): DecisionCreacion {
  void entrada;
  return { accion: "recargar" };
}
