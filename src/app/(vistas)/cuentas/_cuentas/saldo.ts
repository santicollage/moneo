// STUB (commit de pruebas en rojo)
export type Modo = "tengo" | "debo";
export type ErrorSaldo = "vacio" | "formato" | "muy_grande";
export type ResultadoSaldo = { ok: true; monto: string } | { ok: false; error: ErrorSaldo };
type Tipo = "savings" | "checking" | "wallet" | "cash" | "credit_card";

export function saldoConSigno(texto: string, modo: Modo): ResultadoSaldo {
  void texto;
  void modo;
  return { ok: false, error: "formato" };
}
export function modoAlCambiarTipo(a: { tipo: Tipo; tocado: boolean; actual: Modo }): Modo {
  void a;
  return "tengo";
}
export function modoInicialAjuste(saldo: string, tipo: Tipo): Modo {
  void saldo;
  void tipo;
  return "tengo";
}
export function diferencia(objetivo: string, visto: string): string {
  void objetivo;
  void visto;
  return "";
}
export function textoDiferencia(dif: string): string {
  void dif;
  return "";
}
export function textoEfectoSaldo(monto: string): string | null {
  void monto;
  return "";
}
export function textoEfectoBorrar(apertura: string): string | null {
  void apertura;
  return "";
}
