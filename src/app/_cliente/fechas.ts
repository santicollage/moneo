// Fechas y periodos en es-CO (RNF-IDI-04, RN-15). Se arman con el texto `AAAA-MM-DD`, nunca con
// `new Date(iso)`: ese lo lee como UTC y en Bogotá muestra el día anterior.

const MESES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/** `2026-11-01` → `01/11/2026`. */
export function mostrarFecha(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error("fecha no válida");
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function partes(periodo: string): { anio: number; mes: number } {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(periodo);
  if (!m) throw new Error("periodo no válido");
  return { anio: Number(m[1]), mes: Number(m[2]) };
}
const armar = (anio: number, mes: number) =>
  `${String(anio).padStart(4, "0")}-${String(mes).padStart(2, "0")}`;

/** `2026-10` → `octubre 2026`. */
export function mostrarPeriodo(periodo: string): string {
  const { anio, mes } = partes(periodo);
  return `${MESES[mes - 1]} ${anio}`;
}
export function periodoAnterior(periodo: string): string {
  const { anio, mes } = partes(periodo);
  return mes === 1 ? armar(anio - 1, 12) : armar(anio, mes - 1);
}
export function periodoSiguiente(periodo: string): string {
  const { anio, mes } = partes(periodo);
  return mes === 12 ? armar(anio + 1, 1) : armar(anio, mes + 1);
}

/** Colombia no tiene horario de verano: Bogotá es UTC−5 todo el año. */
const DESFASE_BOGOTA_MS = 5 * 60 * 60 * 1000;
/** El periodo de hoy en hora de Bogotá, según el reloj del teléfono (S6). */
export function periodoActual(): string {
  return new Date(Date.now() - DESFASE_BOGOTA_MS).toISOString().slice(0, 7);
}

/** `2026-12-21T02:30:00Z` → `20/12/2026 a las 9:30 p. m.` (hora de Bogotá, 12 h). Sin `Intl`: sus espacios cambian entre motores. */
export function mostrarFechaHora(isoUtc: string): string {
  const instante = Date.parse(isoUtc);
  if (Number.isNaN(instante)) throw new Error("fecha y hora no válidas");
  const d = new Date(instante - DESFASE_BOGOTA_MS);
  const dos = (n: number) => String(n).padStart(2, "0");
  const hora = d.getUTCHours();
  const sufijo = hora < 12 ? "a. m." : "p. m.";
  const fecha = `${dos(d.getUTCDate())}/${dos(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  return `${fecha} a las ${hora % 12 || 12}:${dos(d.getUTCMinutes())} ${sufijo}`;
}

/** La fecha de hoy (`AAAA-MM-DD`) en hora de Bogotá, según el reloj del teléfono. */
export function fechaDeHoy(): string {
  return new Date(Date.now() - DESFASE_BOGOTA_MS).toISOString().slice(0, 10);
}

/** El día anterior a `AAAA-MM-DD`. Todo en UTC: con la hora local, un teléfono en otra zona daría otro día. */
export function diaAnterior(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error("fecha no válida");
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1))
    .toISOString()
    .slice(0, 10);
}
