// Anular un movimiento (F6-03c, PR 1): lo que dice la pantalla y lo que se decide con cada respuesta. Todo puro.
import type { SalidaMovimiento } from "@/contracts/movements";
import { textoDeProblema, type Problema } from "../../../_cliente/api";
import { mostrarMonto } from "../../../_cliente/dinero";
import { categoriaDe, destinoDe, origenDe } from "../../cuentas/movimientos/_movimientos/fila";
import { TEXTO_ANULADO } from "../../cuentas/movimientos/_movimientos/textos";
import { esDuda } from "./decision-guardar";
import { TEXTO_CAMBIO, TEXTO_DEFINITIVO, TEXTO_NO_APARECE_ANULADO } from "./textos";

type Motivo = NonNullable<SalidaMovimiento["readOnlyReason"]>;
const esAjuste = (m: SalidaMovimiento) =>
  m.kind === "balance_adjustment" || m.kind === "closing_adjustment";

// ───────── Solo lectura (c2) ─────────
export type SoloLectura = { texto: string; enlace: { texto: string; href: string } | null };

export function textoSoloLectura(m: SalidaMovimiento): SoloLectura {
  const ayuda = esAjuste(m) ? "Desarchívala para anularlo." : "Desarchívala para editar o anular.";
  if (m.readOnlyReason === "voided" || m.voided) return { texto: TEXTO_ANULADO, enlace: null };
  if (m.readOnlyReason === "category_archived" && m.category) {
    return {
      texto: `Solo lectura: la categoría «${m.category.name}» está archivada. ${ayuda}`,
      enlace: { texto: "Ver la categoría", href: `/plan/categorias/${m.category.id}` },
    };
  }
  if (m.kind === "transfer") {
    // La API no dice cuál de las dos cuentas: sin pedir E-18.
    return {
      texto: `Solo lectura: una de las dos cuentas está archivada. ${ayuda}`,
      enlace: { texto: "Ver las cuentas", href: "/cuentas" },
    };
  }
  return {
    texto: `Solo lectura: la cuenta «${origenDe(m)}» está archivada. ${ayuda}`,
    enlace: { texto: "Ver la cuenta", href: `/cuentas/${m.account.id}` },
  };
}

// ───────── Diálogo (c4 y c5) ─────────
const ESTE: Record<SalidaMovimiento["kind"], string> = {
  expense: "este gasto",
  income: "este ingreso",
  refund: "este reembolso",
  transfer: "esta transferencia",
  balance_adjustment: "este ajuste de saldo",
  closing_adjustment: "este ajuste de saldo",
};

export const tituloAnular = (m: SalidaMovimiento): string =>
  `¿Anular ${ESTE[m.kind]} de ${mostrarMonto(m.amount)}?`;

/** El efecto y la línea que lo hace definitivo. */
export function efectoAnular(m: SalidaMovimiento): [string, string] {
  const cuenta = origenDe(m);
  return [efectoDe(m, cuenta), TEXTO_DEFINITIVO];
}
function efectoDe(m: SalidaMovimiento, cuenta: string): string {
  if (m.kind === "expense" || m.kind === "refund") {
    const categoria = m.category?.name ?? categoriaDe(m);
    return categoria
      ? `Dejará de contar en ${cuenta} y en ${categoria}.`
      : `Dejará de contar en ${cuenta}.`;
  }
  if (m.kind === "transfer") return `Dejará de contar en ${cuenta} y en ${destinoDe(m) ?? ""}.`;
  const sale = esAjuste(m) && m.direction === "outflow";
  return `Dejará de contar en ${cuenta}. ${
    sale ? "Vuelve a Por asignar." : "Sale de Por asignar, que puede quedar en negativo."
  }`;
}

// ───────── Tras E-31 (c10) ─────────
export type ResultadoAnular =
  | { ok: true; status: number; datos: { movement: { voided: boolean } } }
  | { ok: false; problema: Problema };
export type DecisionAnular =
  | { tipo: "anulado" }
  | { tipo: "anulado_sin_detalle" }
  | { tipo: "comprobar" }
  | { tipo: "sesion" }
  | { tipo: "error"; texto: string };

const COMPROBAN = new Set(["version_conflict", "already_voided", "resource_archived", "not_found"]);

export function decidirAnular(r: ResultadoAnular): DecisionAnular {
  if (r.ok) return { tipo: "anulado" };
  const p = r.problema;
  if (p.code === "respuesta_inesperada" && p.guardado === true) {
    return { tipo: "anulado_sin_detalle" };
  }
  if (p.code === "unauthenticated") return { tipo: "sesion" };
  if (esDuda(p) || COMPROBAN.has(p.code)) return { tipo: "comprobar" };
  return { tipo: "error", texto: textoDeProblema(p) };
}

// ───────── Tras releer con E-27 (c11) ─────────
export type Lectura =
  { ok: true; movimiento: SalidaMovimiento } | { ok: false; problema: Problema };
export type DecisionReleer =
  | { tipo: "sesion" }
  | { tipo: "no_existe" }
  | { tipo: "no_se_sabe" }
  | { tipo: "anulado" }
  | { tipo: "solo_lectura"; motivo: Motivo }
  | { tipo: "igual"; texto: string }
  | { tipo: "cambio"; texto: string };

/** `versionEnviada`: la que llevaba E-31, es decir, la que la persona tenía a la vista. */
export function decidirTrasReleer(l: Lectura, versionEnviada: number): DecisionReleer {
  if (!l.ok) {
    if (l.problema.code === "unauthenticated") return { tipo: "sesion" };
    if (l.problema.code === "not_found") return { tipo: "no_existe" };
    return { tipo: "no_se_sabe" };
  }
  const m = l.movimiento;
  if (m.voided) return { tipo: "anulado" };
  if (!m.editable) return { tipo: "solo_lectura", motivo: m.readOnlyReason ?? "account_archived" };
  return m.version === versionEnviada
    ? { tipo: "igual", texto: TEXTO_NO_APARECE_ANULADO }
    : { tipo: "cambio", texto: TEXTO_CAMBIO };
}
