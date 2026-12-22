// Lo que dice cada movimiento (F6-03b, c17, c37, c40 y c41): título, segunda línea y monto con su signo. Puro.
import type { SalidaMovimiento } from "@/contracts/movements";
import { mostrarMonto } from "../../../../_cliente/dinero";
import { mostrarFecha } from "../../../../_cliente/fechas";
import { unirCategoria } from "../../../movimiento/_movimiento/buscar";
import { cuentaConTitular } from "../../_cuentas/etiquetas";

export type TextoFila = { titulo: string; segunda: string; monto: string };

const MENOS = "\u2212";
const TITULO: Record<SalidaMovimiento["kind"], string> = {
  expense: "Gasto",
  income: "Ingreso",
  refund: "Reembolso",
  transfer: "Transferencia",
  balance_adjustment: "Ajuste de saldo",
  closing_adjustment: "Ajuste de saldo",
};
export const tituloDeTipo = (m: SalidaMovimiento): string => TITULO[m.kind];

/** «Mercado › Aseo» o «Mercado»; `null` si el movimiento no lleva categoría. */
export const categoriaDe = (m: SalidaMovimiento): string | null =>
  m.category ? unirCategoria(m.category.name, m.subcategory?.name) : null;

/** La cuenta (en una transferencia, la de origen) con su titular. */
export const origenDe = (m: SalidaMovimiento): string => cuentaConTitular(m.account.name, m.holder);
/** La cuenta destino de una transferencia con SU titular, que es `toHolder` (EN-39). */
export const destinoDe = (m: SalidaMovimiento): string | null =>
  m.toAccount ? cuentaConTitular(m.toAccount.name, m.toHolder) : null;

function signoDe(m: SalidaMovimiento, cuenta?: string): string {
  switch (m.kind) {
    case "expense":
      return MENOS;
    case "income":
    case "refund":
      return "+";
    case "transfer":
      // En la lista no entra ni sale nada del hogar; vista desde una cuenta, sí.
      if (cuenta === undefined) return "";
      return cuenta === m.toAccount?.id ? "+" : MENOS;
    case "balance_adjustment":
    case "closing_adjustment":
      return m.direction === "outflow" ? MENOS : "+";
  }
}
/** El monto con el signo de su tipo; el de una transferencia depende de la `cuenta` desde la que se mira. */
export const montoConSigno = (m: SalidaMovimiento, cuenta?: string): string =>
  `${signoDe(m, cuenta)}${mostrarMonto(m.amount)}`;

function tituloDe(m: SalidaMovimiento, cuenta?: string): string {
  const categoria = categoriaDe(m);
  if (m.kind === "expense" && categoria !== null) return categoria;
  if (m.kind === "refund" && categoria !== null) return `Reembolso · ${categoria}`;
  if (m.kind === "transfer" && cuenta !== undefined) {
    return cuenta === m.toAccount?.id
      ? `Transferencia desde ${origenDe(m)}`
      : `Transferencia a ${destinoDe(m) ?? ""}`;
  }
  return tituloDeTipo(m);
}

/** Con `cuenta`, visto desde esa cuenta: la transferencia lleva signo y la segunda línea dice la fecha y no la cuenta. */
export function textoDeFila(m: SalidaMovimiento, cuenta?: string): TextoFila {
  const destino = destinoDe(m);
  const donde = destino === null ? origenDe(m) : `${origenDe(m)} → ${destino}`;
  return {
    titulo: tituloDe(m, cuenta),
    segunda: [cuenta === undefined ? donde : mostrarFecha(m.occurredOn), m.note]
      .filter(Boolean)
      .join(" · "),
    monto: montoConSigno(m, cuenta),
  };
}
