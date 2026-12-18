// /invitacion (F6-02a, tabla de comportamiento, D2): qué muestra, como función pura. Se evalúa en orden.
import { textoDeProblema } from "../_cliente/textos";

type Problema = { code: string; status: number; retryAfter?: number; requestId?: string };
export type Fallo = { ok: false; problema: Problema };
export type EntradaInvitacion = {
  /** Hay un token pendiente en la memoria de la pestaña. */
  hayToken: boolean;
  /** Lo último que respondió E-10 (conserva lo anterior si una recarga falla). */
  me?: { profile: { email: string }; memberships: readonly { spaceName: string }[] };
  meError?: { code: string; status: number };
  /** E-16. */
  vista?: { ok: true; datos: { spaceName: string; invitedByName: string } } | Fallo;
  /** E-17. */
  aceptar?: { ok: true } | Fallo;
  /** La recarga de E-10 hecha después de un E-17 dudoso. `undefined` = todavía no se hizo. */
  recarga?: "con_espacio" | "sin_espacio" | "fallo";
};
export type DecisionInvitacion =
  | {
      vista:
        | "sin_token"
        | "cargando"
        | "sin_sesion"
        | "no_sirve"
        | "completo"
        | "ir_plan"
        | "recargar_me";
    }
  | { vista: "error_me"; problema: { code: string; status: number } }
  | { vista: "ya_en_espacio"; espacio: string }
  | { vista: "invitacion"; invitadoPor: string; espacio: string; correo: string }
  | { vista: "espera" | "texto"; mensaje: string };

/** Los E-17 que primero se comprueban con E-10 (fila 8). */
const DUDOSOS = new Set([
  "sin_respuesta",
  "busy",
  "not_found",
  "already_in_space",
  "already_member",
]);

export function decidirInvitacion(e: EntradaInvitacion): DecisionInvitacion {
  // 1. Sin token.
  if (!e.hayToken) return { vista: "sin_token" };
  // 2 y 10. E-10 falló: 401 = sin sesión (sin nombre de espacio ni E-16); otro = error con «Reintentar».
  if (e.meError && !e.me) {
    return e.meError.code === "unauthenticated"
      ? { vista: "sin_sesion" }
      : { vista: "error_me", problema: e.meError };
  }
  if (!e.me) return { vista: "cargando" };
  const espacio = e.me.memberships[0]?.spaceName;

  const a = e.aceptar;
  if (a) {
    // 7. E-17 200.
    if (a.ok) return { vista: "ir_plan" };
    const p = a.problema;
    // 9. El token se quemó.
    if (p.code === "space_full") return { vista: "completo" };
    // 6. 429: la espera, sin reintentar.
    if (p.status === 429) return { vista: "espera", mensaje: textoDeProblema(p) };
    // 8. Primero E-10: el servidor pudo haber aceptado y la respuesta perderse.
    if (DUDOSOS.has(p.code)) {
      if (e.recarga === undefined) return { vista: "recargar_me" };
      if (e.recarga === "con_espacio" && espacio) {
        // Respuesta perdida (sin_respuesta, busy): el servidor sí aceptó → fila 7. 404 o ya_*: fila 3.
        return p.code === "sin_respuesta" || p.code === "busy"
          ? { vista: "ir_plan" }
          : { vista: "ya_en_espacio", espacio };
      }
      if (p.code === "not_found" && e.recarga === "sin_espacio") return { vista: "no_sirve" };
      // La recarga falló: no se sabe si la persona entró. Texto dudoso, nunca «ya no sirve».
      if (e.recarga === "fallo")
        return { vista: "texto", mensaje: textoDeProblema({ code: "sin_respuesta", status: 0 }) };
    }
    return { vista: "texto", mensaje: textoDeProblema(p) };
  }

  // 3. Con espacio (D2): sin E-16 ni E-17.
  if (espacio) return { vista: "ya_en_espacio", espacio };

  // 4, 5 y 6. Sin espacio: E-16.
  const v = e.vista;
  if (!v) return { vista: "cargando" };
  if (v.ok) {
    return {
      vista: "invitacion",
      invitadoPor: v.datos.invitedByName,
      espacio: v.datos.spaceName,
      correo: e.me.profile.email,
    };
  }
  if (v.problema.code === "not_found") return { vista: "no_sirve" };
  if (v.problema.status === 429) return { vista: "espera", mensaje: textoDeProblema(v.problema) };
  return { vista: "texto", mensaje: textoDeProblema(v.problema) };
}
