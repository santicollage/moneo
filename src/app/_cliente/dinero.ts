// Montos en la interfaz (RNF-IDI-02, RNF-IDI-03, RN-25, ADR-004). Todo es texto o bigint: nunca Number,
// parseFloat, toFixed ni Intl, que pierden centavos en montos grandes.

const NBSP = " ";
const MENOS = "−";
const CANONICO = /^(-?)(\d+)\.(\d{2})$/;

const conMiles = (enteros: string) =>
  BigInt(enteros)
    .toString()
    .replace(/\B(?=(\d{3})+$)/g, ".");

/** `"1234567.50"` → `$ 1.234.567,50` (el espacio no se parte; los negativos, `−$ 30.000`). */
export function mostrarMonto(monto: string): string {
  const m = CANONICO.exec(monto);
  if (!m) throw new Error("monto no canónico");
  const [, signo, enteros = "0", centavos = "00"] = m;
  const negativo = signo === "-" && (BigInt(enteros) !== 0n || centavos !== "00");
  return `${negativo ? MENOS : ""}$${NBSP}${conMiles(enteros)}${centavos === "00" ? "" : `,${centavos}`}`;
}

/** `"12350.50"` → `12.350,50`: el monto guardado, como lo escribiría la persona. Leerlo con `leerMonto` da el mismo. */
export function montoParaEscribir(monto: string): string {
  const m = CANONICO.exec(monto);
  if (!m || m[1] === "-") throw new Error("monto no canónico");
  const [, , enteros = "0", centavos = "00"] = m;
  return `${conMiles(enteros)}${centavos === "00" ? "" : `,${centavos}`}`;
}

export type ErrorMonto = "formato" | "no_positivo" | "muy_grande";
export type ResultadoMonto = { ok: true; monto: string } | { ok: false; error: ErrorMonto };

// Probadas en este orden. Miles con punto y decimales con coma; o punto decimal de 1 o 2 dígitos.
// «1.500» es mil quinientos (primera forma); «1234.567» y «0.500» no calzan con ninguna: son ambiguos.
const MILES_Y_COMA = /^(\d+|[1-9]\d{0,2}(?:\.\d{3})+)(?:,(\d{1,2}))?$/;
const PUNTO_DECIMAL = /^(\d+)\.(\d{1,2})$/;
const MAX_ENTEROS = 9;

/**
 * Lo que escribe la persona → el string canónico de la API (`"1234567.50"`).
 * Sin `signo`, cualquier signo es `formato`; con él se aceptan `-` y `−` antes del `$` (saldos y celdas).
 */
export function leerMonto(
  texto: string,
  { signo = false }: { signo?: boolean } = {},
): ResultadoMonto {
  // Los espacios solo se quitan en los extremos y alrededor del signo y del $ (pegado desde el banco). Dentro
  // de la cifra se dejan: «15 20» no es 1.520 ni «1.5 00» es 1.500.
  let t = texto.replace(/^\s+|\s+$/gu, "");
  let negativo = false;
  if (t.startsWith("-") || t.startsWith(MENOS)) {
    if (!signo) return { ok: false, error: "formato" };
    negativo = true;
    t = t.slice(1).trimStart();
  }
  if (t.startsWith("$")) t = t.slice(1).trimStart();

  let enteros: string;
  let decimales: string;
  const a = MILES_Y_COMA.exec(t);
  const b = a ? null : PUNTO_DECIMAL.exec(t);
  if (a) {
    enteros = (a[1] ?? "").replaceAll(".", "");
    decimales = a[2] ?? "";
  } else if (b) {
    enteros = b[1] ?? "";
    decimales = b[2] ?? "";
  } else {
    return { ok: false, error: "formato" };
  }

  enteros = enteros.replace(/^0+(?=\d)/, "");
  if (enteros.length > MAX_ENTEROS) return { ok: false, error: "muy_grande" };
  const centavos = decimales.padEnd(2, "0");
  const esCero = enteros === "0" && centavos === "00";
  if (!signo && esCero) return { ok: false, error: "no_positivo" };
  return { ok: true, monto: `${negativo && !esCero ? "-" : ""}${enteros}.${centavos}` };
}
