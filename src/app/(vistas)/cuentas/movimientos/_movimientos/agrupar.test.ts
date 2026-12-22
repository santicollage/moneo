// F6-03b · casos 15 y 16 (U): los días de la lista.
import { describe, expect, it } from "vitest";
import { idDe, movimientoDePrueba } from "./_movimiento-de-prueba";
import { agruparPorDia, tituloDeDia } from "./agrupar";

const m = (n: number, occurredOn: string) => movimientoDePrueba({ id: idDe(n), occurredOn });
const ver = (paginas: { items: ReturnType<typeof m>[] }[]) =>
  agruparPorDia(paginas).map((d) => [d.fecha, d.movimientos.map((x) => x.id)]);

describe("F6-03b c15 agrupar por día", () => {
  it("c15 agrupa sin reordenar: ni los días ni lo de adentro", () => {
    expect(ver([{ items: [m(3, "2026-12-20"), m(9, "2026-12-20"), m(1, "2026-12-22")] }])).toEqual([
      ["2026-12-20", [idDe(3), idDe(9)]],
      ["2026-12-22", [idDe(1)]],
    ]);
  });
  it("c15 un día repartido entre dos páginas sale en un grupo", () => {
    expect(
      ver([
        { items: [m(1, "2026-12-22"), m(2, "2026-12-20")] },
        { items: [m(3, "2026-12-20"), m(4, "2026-12-19")] },
      ]),
    ).toEqual([
      ["2026-12-22", [idDe(1)]],
      ["2026-12-20", [idDe(2), idDe(3)]],
      ["2026-12-19", [idDe(4)]],
    ]);
  });
  it("c15 uno repetido entre páginas sale una vez, también si cambió de día", () => {
    expect(
      ver([
        { items: [m(1, "2026-12-22"), m(2, "2026-12-20")] },
        { items: [m(2, "2026-12-20"), m(1, "2026-12-18"), m(3, "2026-12-20")] },
      ]),
    ).toEqual([
      ["2026-12-22", [idDe(1)]],
      ["2026-12-20", [idDe(2), idDe(3)]],
    ]);
  });
  it("c15 sin nada, ningún grupo", () => {
    expect(ver([{ items: [] }])).toEqual([]);
  });
});

describe("F6-03b c16 el título del grupo", () => {
  it.each([
    ["2026-12-22", "Hoy · 22/12/2026"],
    ["2026-12-21", "Ayer · 21/12/2026"],
    ["2026-12-20", "20/12/2026"],
    ["2026-12-23", "23/12/2026"],
  ])("c16 %s → «%s»", (fecha, titulo) => {
    expect(tituloDeDia(fecha, "2026-12-22")).toBe(titulo);
  });
  it("c16 ayer cruza el año", () => {
    expect(tituloDeDia("2026-12-31", "2027-01-01")).toBe("Ayer · 31/12/2026");
  });
});
