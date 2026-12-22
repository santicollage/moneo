import { expect, it } from "vitest";
import { APARIENCIA } from "./apariencia";

it("c35 cada estado lleva un icono distinto", () => {
  const iconos = Object.values(APARIENCIA).map((a) => a.Icono);
  expect(iconos.length).toBeGreaterThanOrEqual(10);
  expect(new Set(iconos).size).toBe(iconos.length);
});
