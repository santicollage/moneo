// F6-01a · casos 13 a 15 (RNF-IDI-04, RN-15)
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  diaAnterior,
  fechaDeHoy,
  mostrarFecha,
  mostrarFechaHora,
  mostrarPeriodo,
  periodoActual,
  periodoAnterior,
  periodoSiguiente,
} from "./fechas";

// c13: el proceso corre de verdad en Bogotá. Sin esta comprobación la prueba no protegería nada:
// con la zona en UTC, `new Date("2026-11-01")` también daría 1.
process.env.TZ = "America/Bogota";

afterEach(() => vi.useRealTimers());

describe("c13 fecha", () => {
  it("c13 la zona del proceso es Bogotá y new Date(iso) se corre un día", () => {
    expect(new Date("2026-11-01").getDate()).toBe(31);
  });
  it("c13 2026-11-01 → 01/11/2026", () => {
    expect(mostrarFecha("2026-11-01")).toBe("01/11/2026");
    expect(mostrarFecha("2026-01-09")).toBe("09/01/2026");
  });
});

describe("c14 periodos", () => {
  it("c14 2026-10 → octubre 2026", () => {
    expect(mostrarPeriodo("2026-10")).toBe("octubre 2026");
    expect(mostrarPeriodo("2026-01")).toBe("enero 2026");
    expect(mostrarPeriodo("2026-12")).toBe("diciembre 2026");
  });
  it("c14 anterior y siguiente cruzan el año", () => {
    expect(periodoAnterior("2026-01")).toBe("2025-12");
    expect(periodoAnterior("2026-11")).toBe("2026-10");
    expect(periodoSiguiente("2026-12")).toBe("2027-01");
    expect(periodoSiguiente("2026-10")).toBe("2026-11");
  });
});

describe("c15 periodo actual", () => {
  it("c15 las 23:30 del 31 de octubre en Bogotá son 2026-10", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-01T04:30:00Z"));
    expect(periodoActual()).toBe("2026-10");
  });
  it("c15 un minuto después ya es noviembre", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-01T05:00:00Z"));
    expect(periodoActual()).toBe("2026-11");
  });
});

describe("c14 fecha y hora de Bogotá (F6-02a)", () => {
  it.each([
    ["2026-12-21T02:30:00Z", "20/12/2026 a las 9:30 p. m."],
    ["2026-12-21T05:15:00Z", "21/12/2026 a las 12:15 a. m."],
    ["2026-12-20T17:00:00Z", "20/12/2026 a las 12:00 p. m."],
    ["2027-01-01T03:00:00Z", "31/12/2026 a las 10:00 p. m."],
    ["2026-12-21T17:05:00Z", "21/12/2026 a las 12:05 p. m."],
    ["2026-12-21T06:00:00Z", "21/12/2026 a las 1:00 a. m."],
  ])("c14 %s → %s", (iso, esperado) => {
    expect(mostrarFechaHora(iso)).toBe(esperado);
  });
  it("c14 no usa la zona del proceso (Bogotá aquí) ni Intl: los espacios son normales", () => {
    const texto = mostrarFechaHora("2026-12-21T02:30:00Z");
    expect([...texto].filter((c) => c.charCodeAt(0) > 126)).toEqual([]);
  });
  it("c14 da lo mismo con el proceso en UTC", () => {
    const antes = process.env.TZ;
    process.env.TZ = "UTC";
    try {
      expect(mostrarFechaHora("2026-12-21T02:30:00Z")).toBe("20/12/2026 a las 9:30 p. m.");
      expect(mostrarFechaHora("2027-01-01T03:00:00Z")).toBe("31/12/2026 a las 10:00 p. m.");
    } finally {
      process.env.TZ = antes;
    }
  });
  it("c14 un texto que no es fecha lanza", () => {
    expect(() => mostrarFechaHora("ayer")).toThrow();
  });
});

describe("c13 (F6-02b) la fecha de hoy en Bogotá", () => {
  afterEach(() => vi.useRealTimers());
  it("c13 a las 9:00 p. m. de Bogotá (02:00 UTC del día siguiente) todavía es el día de Bogotá", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T02:00:00Z"));
    expect(fechaDeHoy()).toBe("2026-12-19");
  });
  it("c13 a las 5:00 a. m. de Bogotá ya es el día nuevo", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T10:00:00Z"));
    expect(fechaDeHoy()).toBe("2026-12-20");
  });
});

// ───────── F6-03a ─────────
describe("c20 diaAnterior", () => {
  it.each([
    ["2026-12-01", "2026-11-30"],
    ["2027-01-01", "2026-12-31"],
    ["2028-03-01", "2028-02-29"],
    ["2027-03-01", "2027-02-28"],
    ["2026-12-21", "2026-12-20"],
  ])("c20 el día antes de %s es %s", (iso, esperado) => {
    expect(diaAnterior(iso)).toBe(esperado);
  });
  it("c20 una fecha mal formada no pasa en silencio", () => {
    expect(() => diaAnterior("01/12/2026")).toThrow();
  });
});
