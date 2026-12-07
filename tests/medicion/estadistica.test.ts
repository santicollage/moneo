/** F5-05d [c62] · Percentil por rango más cercano: con n valores ordenados, pk = el de la posición ⌈k·n/100⌉ (base 1). Mutante M3. */
import { describe, expect, it } from "vitest";
import { percentil } from "./estadistica";

const del1al100 = Array.from({ length: 100 }, (_, i) => i + 1);

describe("F5-05d [c62] percentil (rango más cercano)", () => {
  it("c62 con 1..100: p50 = 50 y p95 = 95 (el 95.º de 100), sin interpolar", () => {
    expect(percentil(del1al100, 50)).toBe(50);
    expect(percentil(del1al100, 95)).toBe(95);
    expect(percentil(del1al100, 100)).toBe(100);
  });
  it("c62 con 20 valores: p95 = el 19.º", () => {
    const veinte = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);
    expect(percentil(veinte, 95)).toBe(190);
  });
  it("c62 con 1 valor: ese valor, sea cual sea k", () => {
    expect(percentil([7.5], 50)).toBe(7.5);
    expect(percentil([7.5], 95)).toBe(7.5);
    expect(percentil([7.5], 1)).toBe(7.5);
  });
  it("c62 ordena de menor a mayor (la entrada llega desordenada) y no la muta", () => {
    const desordenado = [...del1al100].reverse();
    expect(percentil(desordenado, 95)).toBe(95);
    expect(desordenado[0]).toBe(100);
  });
  it("c62 con 5 valores: p50 = el 3.º (⌈2,5⌉) y con 50 valores p50 = el 25.º (no el promedio de los dos del medio)", () => {
    expect(percentil([5, 1, 4, 2, 3], 50)).toBe(3);
    const cincuenta = Array.from({ length: 50 }, (_, i) => i + 1);
    expect(percentil(cincuenta, 50)).toBe(25);
    expect(percentil(cincuenta, 95)).toBe(48); // ⌈47,5⌉ = 48
  });
  it("c62 redondea hacia ARRIBA con parte fraccionaria menor que 0,5: n=10, k=51 → ⌈5,1⌉ = el 6.º (no el 5.º)", () => {
    const diez = Array.from({ length: 10 }, (_, i) => i + 1);
    expect(percentil(diez, 51)).toBe(6);
    expect(percentil(diez, 41)).toBe(5);
  });
  it("c62 sin valores es un error de uso, no un NaN", () => {
    expect(() => percentil([], 95)).toThrow();
  });
});
