// Texto en español de cada código de error (F6-01a, caso 23). Una o dos frases, de tú: qué pasó y qué hacer.
// Ninguno promete que algo se guardó, salvo `respuesta_inesperada` de una escritura, que sí lo sabe.
// La prueba tests/politicas/cliente.test.ts falla si un código de CATALOGO no tiene su texto aquí.
import type { Problema } from "./api";

const GENERICO = "Ocurrió un error inesperado.";

export const TEXTOS: Readonly<Record<string, string>> = {
  // Propios del cliente (no vienen del servidor).
  network: "No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.",
  sin_respuesta: "No sabemos si se guardó. Revisa antes de repetir.",
  respuesta_inesperada: "Moneo se actualizó. Recarga la página.",

  // Los de siempre (páginas de auth): no cambian.
  invalid_credentials: "Correo o contraseña incorrectos.",
  email_not_confirmed: "Primero confirma tu correo.",
  too_many_attempts: "Demasiados intentos. Espera unos minutos.",
  link_invalid: "El enlace no sirve o ya venció. Pide uno nuevo.",
  origin_mismatch: "No se pudo verificar el origen de la petición.",
  busy: "El servidor está ocupado. Intenta de nuevo en un momento.",
  unavailable: "El servicio no está disponible ahora. Intenta más tarde.",
  invalid_request: "Revisa los datos e intenta de nuevo.",

  // Aprobados por el autor (reporte de F6-01a y orden de correcciones).
  invalid_cursor: "La lista cambió mientras la mirabas. Vuelve a cargarla.",
  idempotency_key_missing: "No se pudo enviar el cambio. Intenta de nuevo.",
  unauthenticated: "Tu sesión terminó. Entra de nuevo.",
  forbidden: "No tienes permiso para hacer esto.",
  not_found: "No encontramos lo que buscas. Puede que ya no exista.",
  version_conflict: "Alguien cambió esto antes que tú. Revisa los datos y vuelve a intentarlo.",
  balance_changed:
    "El saldo cambió mientras ajustabas. Revisa el saldo nuevo y vuelve a intentarlo.",
  insufficient_unassigned:
    "No alcanza lo que tienes por asignar. Baja el monto o libera dinero de otra categoría.",
  preview_stale: "El plan cambió desde que lo viste. Revisa la vista previa de nuevo.",
  resource_archived: "Esto está archivado. Desarchívalo para poder cambiarlo.",
  has_balance: "La cuenta todavía tiene saldo. Déjala en cero para poder archivarla.",
  has_movements: "La cuenta ya tiene movimientos, así que no se puede borrar. Puedes archivarla.",
  negative_available:
    "La categoría tiene el disponible negativo. Cubre el faltante antes de seguir.",
  name_taken: "Ese nombre ya existe. Elige otro.",
  holder_inactive:
    "El titular de esta cuenta ya no está en el espacio, así que no se puede desarchivar.",
  already_voided: "Este movimiento ya está anulado.",
  not_editable: "Un ajuste de saldo no se edita. Anúlalo y haz otro.",
  already_in_space: "Ya perteneces a un espacio.",
  already_member: "Ya eres miembro de este espacio.",
  space_full: "El espacio ya está completo.",
  payload_too_large: "Lo que enviaste es demasiado grande. Reduce los datos e intenta de nuevo.",
  invalid_reference:
    "Una cuenta o categoría ya no está disponible. Recarga la página y elige de nuevo.",
  date_out_of_range: "La fecha está fuera del rango permitido. Elige otra.",
  period_out_of_range: "Ese mes está fuera del rango permitido. Elige otro.",
  amount_out_of_range: "El monto está fuera del rango permitido. Revisa la cifra.",
  range_too_large: "El rango de meses es demasiado amplio. Elige uno más corto.",
  idempotency_key_reused:
    "Este cambio ya se envió con otros datos. Recarga la página y revisa antes de repetir.",
  internal: GENERICO,
};

/** «Espera N segundos» o «Espera N minutos», según lo que dijo `Retry-After`. */
function esperaDe(segundos: number): string {
  if (segundos < 60) return `${segundos} ${segundos === 1 ? "segundo" : "segundos"}`;
  const minutos = Math.ceil(segundos / 60);
  return `${minutos} ${minutos === 1 ? "minuto" : "minutos"}`;
}

export function textoDeProblema(p: Problema): string {
  let base: string;
  if (p.code === "respuesta_inesperada" && p.guardado) {
    base = "Se guardó, pero Moneo se actualizó. Recarga la página.";
  } else if (p.code === "busy" && p.escritura) {
    base = "El servidor está ocupado y no sabemos si se guardó. Revisa antes de repetir.";
  } else if (p.code === "too_many_attempts" && p.retryAfter !== undefined && p.retryAfter > 0) {
    base = `Demasiados intentos. Espera ${esperaDe(p.retryAfter)}.`;
  } else {
    base = TEXTOS[p.code] ?? GENERICO;
  }
  return p.requestId ? `${base} (código ${p.requestId})` : base;
}
