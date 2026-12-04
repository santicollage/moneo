/**
 * F5-04a · RN-15 [c23] (parte U): «hoy» y el periodo actual salen del reloj de la app en Bogotá, no en UTC.
 * Vive en `src/server` porque `fechaBogota` es del servidor; la regla pura es `periodoDe` del dominio.
 */
import { describe, expect, it } from "vitest";
import { periodoDe } from "@/domain/movimientos";
import { fechaBogota } from "../shared/reloj";

describe("RN-15 [c23] las 23:30 del 31 de octubre en Bogotá siguen siendo octubre", () => {
  // 23:30 en Bogotá (UTC−5) = 04:30 UTC del 1 de noviembre.
  const instante = new Date("2026-11-01T04:30:00.000Z");
  it("hoy es 2026-10-31", () => {
    expect(fechaBogota(instante)).toBe("2026-10-31");
  });
  it("el periodo actual es octubre", () => {
    expect(periodoDe(fechaBogota(instante))).toEqual({ mes: "2026-10", primerDia: "2026-10-01" });
  });
  it("un minuto después (00:00 en Bogotá) ya es noviembre", () => {
    const despues = new Date("2026-11-01T05:00:00.000Z");
    expect(periodoDe(fechaBogota(despues)).mes).toBe("2026-11");
  });
});
