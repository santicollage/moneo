// Un movimiento que cumple el contrato, para las unitarias de esta carpeta.
import type { SalidaMovimiento } from "@/contracts/movements";

export const idDe = (n: number) => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;
export const ANA = { kind: "member" as const, profileId: idDe(91), displayName: "Ana" };
export const LEO = { kind: "member" as const, profileId: idDe(92), displayName: "Leo" };

export function movimientoDePrueba(parcial: Partial<SalidaMovimiento> = {}): SalidaMovimiento {
  return {
    id: idDe(1),
    kind: "income",
    amount: "45000.00",
    account: { id: idDe(11), name: "Nequi" },
    occurredOn: "2026-12-20",
    note: null,
    holder: ANA,
    createdBy: { profileId: ANA.profileId, displayName: "Ana" },
    voided: false,
    editable: true,
    version: 1,
    ...parcial,
  };
}
