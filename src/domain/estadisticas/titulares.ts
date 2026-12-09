import { porNombre, type Titular } from "../cuentas/saldo";
import type { EntradaPorTitular } from "./tipos";

/** Los gastos (netos) de un titular: una fila por cada titular que tenga ALGÚN movimiento que cuenta, aunque netee 0. */
export type GastoDeTitular = {
  readonly holder: Titular;
  readonly expensesCents: bigint;
};

const claveDe = (t: Titular): string => (t.kind === "shared" ? "shared" : t.profileId);

/**
 * D4: una entrada por cada miembro ACTIVO (por nombre, como E-18) y «compartida» (siempre, aunque valga 0); después, los
 * titulares con la membresía terminada que tengan movimientos que cuentan, por nombre. Sin ellos, Σ byHolder ≠ total.
 * `nombres` es el `displayName` de cada persona que fue titular.
 */
export function armarPorTitular(
  activos: readonly { readonly profileId: string; readonly displayName: string }[],
  nombres: Readonly<Record<string, string>>,
  gastos: readonly GastoDeTitular[],
): EntradaPorTitular[] {
  const suma = new Map<string, bigint>();
  for (const g of gastos)
    suma.set(claveDe(g.holder), (suma.get(claveDe(g.holder)) ?? 0n) + g.expensesCents);
  const miembro = (profileId: string, displayName: string): EntradaPorTitular => ({
    holder: { kind: "member", profileId, displayName },
    expensesCents: suma.get(profileId) ?? 0n,
  });
  const idsActivos = new Set(activos.map((a) => a.profileId));
  const inactivos = [...suma.keys()]
    .filter((k) => k !== "shared" && !idsActivos.has(k))
    .map((profileId) => ({ profileId, displayName: nombres[profileId] ?? "" }))
    .sort(porNombre);
  return [
    ...[...activos].sort(porNombre).map((a) => miembro(a.profileId, a.displayName)),
    { holder: { kind: "shared" }, expensesCents: suma.get("shared") ?? 0n },
    ...inactivos.map((i) => miembro(i.profileId, i.displayName)),
  ];
}
