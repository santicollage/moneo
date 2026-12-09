/**
 * Saldos de cuentas (F5-02, RN-02, RN-06, RN-10, M-5, M-20, ADR-006). TypeScript puro.
 *
 * El saldo de una cuenta NO se guarda: es `saldo inicial + Σ efecto de cada movimiento que la toca`.
 * Una transferencia es UNA fila con dos patas: resta en `accountId` (origen) y suma en
 * `counterAccountId` (destino). Un movimiento anulado no cuenta en ninguna pata (ADR-006).
 * Todo en centavos (`bigint`): el dinero nunca es `float`.
 */

export type Titular =
  { readonly kind: "member"; readonly profileId: string } | { readonly kind: "shared" };

export type TipoMovimiento =
  "income" | "expense" | "refund" | "transfer" | "balance_adjustment" | "closing_adjustment";

export type Sentido = "inflow" | "outflow";

/** Lo mínimo de un movimiento para calcular saldos. `amountCents` es siempre > 0. */
export type MovimientoSaldo = {
  readonly kind: TipoMovimiento;
  /** `null` solo en transferencias: el sentido lo dan las dos columnas. */
  readonly direction: Sentido | null;
  readonly amountCents: bigint;
  readonly accountId: string;
  readonly counterAccountId: string | null;
  readonly voided: boolean;
};

/** Efecto firmado de un movimiento en UNA cuenta (cero si no la toca o si está anulado). */
export function efectoEnCuenta(m: MovimientoSaldo, cuentaId: string): bigint {
  if (m.voided) return 0n;
  if (m.kind === "transfer") {
    if (m.accountId === cuentaId) return -m.amountCents;
    if (m.counterAccountId === cuentaId) return m.amountCents;
    return 0n;
  }
  if (m.accountId !== cuentaId) return 0n;
  return m.direction === "outflow" ? -m.amountCents : m.amountCents;
}

export function saldoDeCuenta(
  saldoInicialCents: bigint,
  cuentaId: string,
  movimientos: readonly MovimientoSaldo[],
): bigint {
  let saldo = saldoInicialCents;
  for (const m of movimientos) saldo += efectoEnCuenta(m, cuentaId);
  return saldo;
}

/** Una cuenta con su saldo ya calculado. Las borradas no entran a ninguna suma (RN-23). */
export type CuentaConSaldo = {
  readonly id: string;
  readonly holder: Titular;
  readonly archived: boolean;
  readonly deleted: boolean;
  readonly balanceCents: bigint;
};

export type Miembro = { readonly profileId: string; readonly displayName: string };

export type TitularConNombre =
  | { readonly kind: "member"; readonly profileId: string; readonly displayName: string }
  | { readonly kind: "shared" };

export type TotalesDeSaldos = {
  readonly totalCents: bigint;
  /** Un elemento por miembro activo (por nombre) y «compartida» al final, SIEMPRE, aunque valga 0. */
  readonly byHolder: readonly {
    readonly holder: TitularConNombre;
    readonly balanceCents: bigint;
  }[];
};

export const porNombre = (a: Miembro, b: Miembro) =>
  a.displayName.localeCompare(b.displayName, "es") || a.profileId.localeCompare(b.profileId);

/** E-18. Los totales suman solo las cuentas activas (ni archivadas ni borradas). */
export function totalesDeSaldos(
  cuentas: readonly CuentaConSaldo[],
  miembros: readonly Miembro[],
): TotalesDeSaldos {
  const activas = cuentas.filter((c) => !c.archived && !c.deleted);
  const deMiembro = (profileId: string) =>
    activas
      .filter((c) => c.holder.kind === "member" && c.holder.profileId === profileId)
      .reduce((s, c) => s + c.balanceCents, 0n);
  const compartida = activas
    .filter((c) => c.holder.kind === "shared")
    .reduce((s, c) => s + c.balanceCents, 0n);
  const byHolder: TotalesDeSaldos["byHolder"] = [
    ...[...miembros].sort(porNombre).map((m) => ({
      holder: { kind: "member" as const, profileId: m.profileId, displayName: m.displayName },
      balanceCents: deMiembro(m.profileId),
    })),
    { holder: { kind: "shared" as const }, balanceCents: compartida },
  ];
  return {
    totalCents: activas.reduce((s, c) => s + c.balanceCents, 0n),
    byHolder,
  };
}

/** Datos de una cuenta para los agregados del espacio. */
export type CuentaApertura = {
  readonly id: string;
  readonly openingBalanceCents: bigint;
  readonly deleted: boolean;
};

export type Agregados = {
  /** E: dinero que entró al espacio (RN-06): aperturas + ingresos + ajustes con signo. */
  readonly entradaCents: bigint;
  readonly ingresosCents: bigint;
  /** Σ gastos − Σ reembolsos, sin anulados. */
  readonly gastosNetosCents: bigint;
  /** Σ de ajustes de saldo con signo: lo que Moneo no sabe explicar (P-10). */
  readonly descuadreCents: bigint;
};

const esAjuste = (m: MovimientoSaldo) =>
  m.kind === "balance_adjustment" || m.kind === "closing_adjustment";

export function agregados(
  cuentas: readonly CuentaApertura[],
  movimientos: readonly MovimientoSaldo[],
): Agregados {
  const vivos = movimientos.filter((m) => !m.voided);
  const suma = (kind: TipoMovimiento) =>
    vivos.filter((m) => m.kind === kind).reduce((s, m) => s + m.amountCents, 0n);
  const apertura = cuentas
    .filter((c) => !c.deleted)
    .reduce((s, c) => s + c.openingBalanceCents, 0n);
  const ingresos = suma("income");
  const descuadre = vivos
    .filter(esAjuste)
    .reduce((s, m) => s + (m.direction === "outflow" ? -m.amountCents : m.amountCents), 0n);
  return {
    entradaCents: apertura + ingresos + descuadre,
    ingresosCents: ingresos,
    gastosNetosCents: suma("expense") - suma("refund"),
    descuadreCents: descuadre,
  };
}

/**
 * CT-08 (caso 35): Σ saldos de las cuentas no borradas = E − Σ (gastos − reembolsos). Como las
 * transferencias suman cero entre sus dos patas, solo se rompe si una pata cae en una cuenta
 * borrada, si hay un movimiento sin cuenta viva o si alguien tocó un dato por fuera de la API.
 */
export function cuadraElInvariante(sumaSaldosCents: bigint, a: Agregados): boolean {
  return sumaSaldosCents === a.entradaCents - a.gastosNetosCents;
}
