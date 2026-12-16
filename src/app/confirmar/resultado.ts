import type { Problema } from "../_cliente/api";

/** Dónde queda la persona tras un error al enviar el formulario de `/confirmar` (E-04). */
export type DestinoTrasError = "formulario" | "enlace_gastado";

const REGLAS_DE_CONTRASENA = new Set(["same_password", "weak_password"]);

/**
 * ¿El enlace del correo sigue sirviendo después de este error? Si ya no (se gastó), la cuenta puede estar confirmada y
 * Supabase no manda otro correo de registro: dejar el formulario abierto sería un callejón sin salida, y pedir otro enlace
 * por registro no llegaría. Se pasa a la pantalla con las dos salidas (entrar o recuperar / pedir otro enlace).
 *
 * - `link_invalid`: el enlace ya se usó o venció.
 * - 400 por la contraseña (`same_password`, `weak_password`): Supabase ya consumió el enlace al rechazarla.
 * - 5xx (menos `busy`, que sale ANTES de gastarlo): el fallo pudo ocurrir después de gastarlo.
 *   Decisión deliberada: un 5xx al VERIFICAR el enlace (Supabase caído) también cae aquí aunque el enlace siguiera vivo; la
 *   persona tiene las dos salidas (entrar o recuperar / pedir otro) y nunca queda en un callejón, que es lo que importa.
 * - Todo lo demás (datos que no llegaron a Supabase, `too_many_attempts`, sin red, `busy`): el enlace sigue vivo.
 */
export function destinoTrasError(p: Problema): DestinoTrasError {
  if (p.code === "link_invalid") return "enlace_gastado";
  if (p.code === "invalid_request") {
    return (p.rules ?? []).some((r) => REGLAS_DE_CONTRASENA.has(r))
      ? "enlace_gastado"
      : "formulario";
  }
  if (p.status >= 500 && p.code !== "busy") return "enlace_gastado";
  return "formulario";
}
