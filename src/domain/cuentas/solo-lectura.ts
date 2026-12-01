/**
 * Por qué un movimiento no se puede editar (F5-02 caso 39, M-20, RN-21). F5-04 la usa para
 * `editable` y `readOnlyReason`. Prioridad: anulado → cuenta archivada → categoría archivada.
 * En una transferencia se miran LAS DOS cuentas.
 */
export type MotivoSoloLectura = "voided" | "account_archived" | "category_archived";

export function soloLectura(
  movimiento: {
    readonly voided: boolean;
    readonly accountId: string;
    readonly counterAccountId: string | null;
  },
  cuentas: ReadonlyMap<string, { readonly archived: boolean }>,
  categoria: { readonly archived: boolean } | null,
): MotivoSoloLectura | null {
  if (movimiento.voided) return "voided";
  const ids = [movimiento.accountId, movimiento.counterAccountId];
  if (ids.some((id) => id !== null && cuentas.get(id)?.archived === true)) {
    return "account_archived";
  }
  if (categoria?.archived === true) return "category_archived";
  return null;
}
