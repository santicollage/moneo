// Saldos con signo en Cuentas (F6-02b, D5): el monto se escribe siempre positivo y un selector «Tengo / Debo» pone el signo.
// Todo es texto o bigint, nunca Number (ADR-004).
import { formatCents } from "@/contracts/shared/money";
import { leerMonto, mostrarMonto } from "../../../_cliente/dinero";
import { TEXTO_COINCIDE } from "./textos";

export type Modo = "tengo" | "debo";
export type ErrorSaldo = "vacio" | "formato" | "muy_grande";
export type ResultadoSaldo = { ok: true; monto: string } | { ok: false; error: ErrorSaldo };
type Tipo = "savings" | "checking" | "wallet" | "cash" | "credit_card";

/**
 * Lo escrito + el modo → el `SignedMoney` del contrato (c14). Un signo escrito es error de formato: el signo lo pone el modo.
 * Reutiliza `leerMonto` (con `signo: true` solo para que acepte el 0). Nunca produce `"-0.00"`.
 */
export function saldoConSigno(texto: string, modo: Modo): ResultadoSaldo {
  const t = texto.trim();
  if (t === "") return { ok: false, error: "vacio" };
  if (/^[-\u2212+]/u.test(t)) return { ok: false, error: "formato" };
  const r = leerMonto(t, { signo: true });
  if (!r.ok) return { ok: false, error: r.error === "muy_grande" ? "muy_grande" : "formato" };
  return { ok: true, monto: modo === "debo" && r.monto !== "0.00" ? `-${r.monto}` : r.monto };
}

/** Texto de cada error de `saldoConSigno`, para el campo. */
export function mensajeSaldo(error: ErrorSaldo): string {
  switch (error) {
    case "vacio":
      return "Escribe el saldo. Si no tiene, escribe 0.";
    case "muy_grande":
      return "Ese monto es demasiado grande.";
    case "formato":
      return "Escribe el monto sin signo, como 1.250.000 o 1.250.000,50. El signo lo pone «Tengo» o «Debo».";
  }
}

/** El selector que corresponde a un tipo (c15): la tarjeta de crédito es deuda. */
const modoPorTipo = (tipo: Tipo): Modo => (tipo === "credit_card" ? "debo" : "tengo");

/** Al cambiar el tipo, el selector se mueve solo si la persona no lo había tocado (c15). */
export function modoAlCambiarTipo(a: { tipo: Tipo; tocado: boolean; actual: Modo }): Modo {
  return a.tocado ? a.actual : modoPorTipo(a.tipo);
}

/** El selector con el que abre la hoja de ajuste (c36): por el signo del saldo y, si es 0, por el tipo. */
export function modoInicialAjuste(saldo: string, tipo: Tipo): Modo {
  if (saldo.startsWith("-") && saldo !== "-0.00") return "debo";
  return centavos(saldo) === 0n ? modoPorTipo(tipo) : "tengo";
}

function centavos(monto: string): bigint {
  const negativo = monto.startsWith("-");
  const [enteros = "0", decimales = "00"] = (negativo ? monto.slice(1) : monto).split(".");
  const valor = BigInt(enteros) * 100n + BigInt(decimales.padEnd(2, "0"));
  return negativo ? -valor : valor;
}
const absoluto = (monto: string) => (monto.startsWith("-") ? monto.slice(1) : monto);

/** Objetivo − saldo visto (c37), en el formato del contrato y sin `-0.00`. */
export function diferencia(objetivo: string, visto: string): string {
  return formatCents(centavos(objetivo) - centavos(visto));
}

/** La frase de la hoja de ajuste (c37). */
export function textoDiferencia(dif: string): string {
  if (centavos(dif) === 0n) return TEXTO_COINCIDE;
  const x = mostrarMonto(absoluto(dif));
  return `Diferencia ${x}. Por asignar ${centavos(dif) > 0n ? "sube" : "baja"} ${x} y no toca ninguna categoría.`;
}

/** Bajo el monto al crear (c16): lo que el saldo inicial hace a Por asignar. Con 0, nada. */
export function textoEfectoSaldo(monto: string): string | null {
  const c = centavos(monto);
  if (c === 0n) return null;
  const x = mostrarMonto(absoluto(monto));
  return c > 0n ? `Este saldo suma ${x} a Por asignar.` : `Este saldo resta ${x} de Por asignar.`;
}

/** En el diálogo de borrar (c33): el saldo inicial deja de contar, así que Por asignar hace lo contrario de c16. */
export function textoEfectoBorrar(apertura: string): string | null {
  const c = centavos(apertura);
  if (c === 0n) return null;
  const x = mostrarMonto(absoluto(apertura));
  return `Su saldo inicial deja de contar: Por asignar ${c > 0n ? "baja" : "sube"} ${x}.`;
}
