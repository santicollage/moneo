export type Fallo = {
  ok: false;
  problema: { code: string; status: number; retryAfter?: number; requestId?: string };
};
export type EntradaInvitacion = {
  hayToken: boolean;
  me?: { profile: { email: string }; memberships: readonly { spaceName: string }[] };
  meError?: { code: string; status: number };
  vista?: { ok: true; datos: { spaceName: string; invitedByName: string } } | Fallo;
  aceptar?: { ok: true } | Fallo;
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

export function decidirInvitacion(entrada: EntradaInvitacion): DecisionInvitacion {
  void entrada;
  return { vista: "cargando" };
}
