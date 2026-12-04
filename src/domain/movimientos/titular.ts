/**
 * Titular de un movimiento (F5-04a, UC-11 A8, UC-13): el de la cuenta de `account_id` (en una transferencia,
 * la de origen), nunca el de quien lo registra.
 */
export type TitularMovimiento =
  | { readonly kind: "member"; readonly profileId: string; readonly displayName: string }
  | { readonly kind: "shared" };

export function titularDeCuenta(c: {
  readonly holderKind: "member" | "shared";
  readonly holderProfileId: string | null;
  readonly holderDisplayName: string | null;
}): TitularMovimiento {
  if (c.holderKind === "member" && c.holderProfileId !== null) {
    return { kind: "member", profileId: c.holderProfileId, displayName: c.holderDisplayName ?? "" };
  }
  return { kind: "shared" };
}
