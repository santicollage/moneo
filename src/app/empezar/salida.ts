// Salir y «Salir de todos los dispositivos» (F6-01a, casos 32 y 33): la decisión por respuesta, como función pura.
// Hoy el botón ignoraba el error y parecía que se había salido.

/** Texto fijo junto al botón de «Salir de todos» (EN-31): tras el 204 la página cambia y un aviso posterior no se vería. */
export const AVISO_HORA = "Otro dispositivo puede tardar hasta una hora en salir.";

export type RespuestaSalida =
  { ok: true } | { ok: false; problema: { code: string; status: number } };
export type DecisionSalida =
  { accion: "ir"; destino: "/entrar" } | { accion: "quedarse"; mensaje: string };

const MENSAJE = {
  una: "No pudimos cerrar tu sesión. Intenta de nuevo.",
  todas: "No se cerraron las otras sesiones. Intenta de nuevo.",
} as const;

/** 204 y 401 `unauthenticated` (ya no hay sesión) salen; cualquier otra cosa se queda con su aviso. */
export function decidirSalida(cual: "una" | "todas", r: RespuestaSalida): DecisionSalida {
  if (r.ok || r.problema.code === "unauthenticated") return { accion: "ir", destino: "/entrar" };
  return { accion: "quedarse", mensaje: MENSAJE[cual] };
}
