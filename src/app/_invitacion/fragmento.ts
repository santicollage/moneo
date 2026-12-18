// S-6: el token de invitación llega en el fragmento `#t=…` (nunca viaja al servidor en una URL).
/** Lee `t` del fragmento. `null` si no hay un token posible (1 a 128 caracteres, como `TokenInvitacion`). */
export function leerTokenDelFragmento(hash: string): string | null {
  const t = new URLSearchParams(hash.replace(/^#/, "")).get("t");
  return t !== null && t.length >= 1 && t.length <= 128 ? t : null;
}
