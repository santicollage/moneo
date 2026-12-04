/** STUB de F5-04a (commit de pruebas en rojo). */
export type TitularMovimiento =
  | { readonly kind: "member"; readonly profileId: string; readonly displayName: string }
  | { readonly kind: "shared" };

export const titularDeCuenta: (c: {
  readonly holderKind: "member" | "shared";
  readonly holderProfileId: string | null;
  readonly holderDisplayName: string | null;
}) => TitularMovimiento = () => {
  throw new Error("no implementado (F5-04a)");
};
