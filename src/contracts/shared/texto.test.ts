// F5-07d2 · caso 16. Todo texto libre rechaza caracteres de control y sustitutos sueltos; un emoji, una tilde y una ñ valen.
import { describe, expect, it } from "vitest";
import { NombreCuenta, CrearCuenta } from "../accounts";
import { NombreVisible } from "../auth";
import { CrearCategoria, CrearSubcategoria, RenombrarSubcategoria } from "../categories";
import { Nota } from "../movements";
import { NombreEspacio } from "../spaces";

const ESQUEMAS = [
  ["NombreVisible", NombreVisible],
  ["NombreEspacio", NombreEspacio],
  ["NombreCuenta", NombreCuenta],
  ["Nota", Nota],
] as const;

const MALOS: [string, string][] = [
  ["NUL", "a\u0000b"],
  ["salto de línea", "a\nb"],
  ["tabulador", "a\tb"],
  ["DEL", "a\u007fb"],
  ["sustituto alto suelto", "a\ud800b"],
  ["sustituto bajo suelto", "a\udc00b"],
  ["sustituto al final", "ab\ud83d"],
];
const BUENOS: [string, string][] = [
  ["emoji", "Ahorro 😀"],
  ["tilde", "Educación"],
  ["ñ", "Año nuevo"],
  ["texto corriente", "Mercado de la semana"],
];

describe.each(ESQUEMAS)("F5-07d2 [16] %s", (_nombre, esquema) => {
  it.each(MALOS)("rechaza %s", (_c, valor) => {
    expect(esquema.safeParse(valor).success).toBe(false);
  });
  it.each(BUENOS)("acepta %s", (_c, valor) => {
    expect(esquema.safeParse(valor).success).toBe(true);
  });
});

describe("F5-07d2 [16] nombres dentro de los cuerpos de categorías, subcategorías y cuentas", () => {
  const cuerpos = [
    ["CrearCategoria", (name: string) => CrearCategoria.safeParse({ name, group: "needs" })],
    ["CrearSubcategoria", (name: string) => CrearSubcategoria.safeParse({ name })],
    [
      "RenombrarSubcategoria",
      (name: string) => RenombrarSubcategoria.safeParse({ name, version: 1 }),
    ],
    [
      "CrearCuenta",
      (name: string) =>
        CrearCuenta.safeParse({
          name,
          type: "cash",
          holder: { kind: "shared" },
          openedOn: "2026-01-01",
          openingBalance: "0.00",
        }),
    ],
  ] as const;
  it.each(cuerpos)(
    "%s: el sustituto suelto y el NUL fallan; el emoji y la ñ pasan",
    (_n, probar) => {
      expect(probar("a\ud800b").success).toBe(false);
      expect(probar("a\u0000b").success).toBe(false);
      expect(probar("Niño 😀").success).toBe(true);
    },
  );
});
