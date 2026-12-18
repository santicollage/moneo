// /empezar, crear el espacio (F6-02a, tabla de comportamiento): la decisión por respuesta de E-11, como función pura.
// Tras crear nunca se vuelve al formulario sin comprobar E-10: un segundo envío daría 409.
import { textoDeProblema } from "../_cliente/textos";

export type RespuestaCrear =
  | { ok: true }
  | { ok: false; problema: { code: string; status: number; escritura?: true; requestId?: string } };
/** Lo que respondió la recarga de `["me"]` hecha después de E-11. */
export type Recarga = "pendiente" | "con_espacio" | "sin_espacio" | "fallo";
export type DecisionCreacion =
  | { accion: "recargar" }
  | { accion: "ir"; destino: "/plan" }
  | { accion: "creado_sin_recarga" }
  | { accion: "formulario"; mensaje: string };

export function decidirCreacion({
  respuesta,
  recarga,
}: {
  respuesta: RespuestaCrear;
  recarga: Recarga;
}): DecisionCreacion {
  // 1. 201.
  if (respuesta.ok) {
    if (recarga === "pendiente") return { accion: "recargar" };
    if (recarga === "con_espacio") return { accion: "ir", destino: "/plan" };
    return { accion: "creado_sin_recarga" };
  }
  const { code } = respuesta.problema;
  const mensaje = textoDeProblema(respuesta.problema);
  // 2 y 3. 409 already_in_space, sin_respuesta o busy: E-10 decide.
  if (code === "already_in_space" || code === "sin_respuesta" || code === "busy") {
    if (recarga === "pendiente") return { accion: "recargar" };
    if (recarga === "con_espacio") return { accion: "ir", destino: "/plan" };
    return { accion: "formulario", mensaje };
  }
  // 4. Otro error.
  return { accion: "formulario", mensaje };
}
