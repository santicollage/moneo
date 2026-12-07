/**
 * F5-05c · Repetir el mes anterior en el dominio (`repetir.ts`): quiénes son elegibles (A3 a A5, M-10), el total, PA después,
 * el faltante (P2), `emptyReason` (P1), la huella (c56) y la decisión de E-45 en el orden de la tabla (vacío → huella → PA →
 * escribir, D5). Casos 47, 48, 48b, 49 a 52, 52b y 56 en su versión pura; la versión por la API está en
 * `tests/integration/api/plan-repetir.test.ts`. La huella esperada se calcula AQUÍ con `node:crypto`, escrita aparte.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decidirRepetir,
  huellaDeItems,
  vistaPreviaDeRepetir,
  type CategoriaParaRepetir,
} from "./repetir";

const p = (pesos: number) => BigInt(Math.round(pesos * 100));
const sha = (texto: string) => createHash("sha256").update(texto).digest("hex");

const cat = (
  id: string,
  anterior: number,
  actual = 0,
  archivada = false,
): CategoriaParaRepetir => ({
  id,
  name: `Cat ${id}`,
  archived: archivada,
  anteriorCents: p(anterior),
  actualCents: p(actual),
});
const ids = (xs: readonly { categoryId: string }[]) => xs.map((x) => x.categoryId);

describe("UC-23 [c47] vista previa: las elegibles, el total y lo que queda por asignar", () => {
  const categorias = [cat("mercado", 600), cat("gatos", 50, 30), cat("arriendo", 900)];
  const v = vistaPreviaDeRepetir(categorias, p(2000));

  it("copia el neto del mes anterior de las que tienen celda vacía; la que ya tiene 30 no entra; conserva el orden de entrada", () => {
    expect(v.items).toEqual([
      { categoryId: "mercado", name: "Cat mercado", amountCents: p(600) },
      { categoryId: "arriendo", name: "Cat arriendo", amountCents: p(900) },
    ]);
    expect(v.emptyReason).toBeNull();
  });

  it("M9: total 1.500, PA ahora 2.000 y PA después 500 (PA − total, no PA + total); sin faltante", () => {
    expect(v.totalCents).toBe(p(1500));
    expect(v.porAsignarAhoraCents).toBe(p(2000));
    expect(v.porAsignarDespuesCents).toBe(p(500));
    expect(v.faltanteCents).toBe(0n);
  });
});

describe("UC-23 A1 [c48] y P2 [c48b] · el faltante es max(0, total − PA)", () => {
  const una = [cat("a", 650)];
  it("c48: PA 500 y total 650 → faltante 150 y PA después −150", () => {
    const v = vistaPreviaDeRepetir(una, p(500));
    expect(v.faltanteCents).toBe(p(150));
    expect(v.porAsignarDespuesCents).toBe(-p(150));
  });
  it("M8 [c48b]: PA −100 y total 500 → PA después −600 y faltante 600 (PA negativo cuenta entero)", () => {
    const v = vistaPreviaDeRepetir([cat("a", 500)], -p(100));
    expect(v.porAsignarDespuesCents).toBe(-p(600));
    expect(v.faltanteCents).toBe(p(600));
  });
  it("c48b: con PA 0 el faltante es el total; con PA = total o mayor, 0; y siempre = −PA después cuando este es negativo", () => {
    expect(vistaPreviaDeRepetir(una, 0n).faltanteCents).toBe(p(650));
    expect(vistaPreviaDeRepetir(una, p(650)).faltanteCents).toBe(0n);
    expect(vistaPreviaDeRepetir(una, p(651)).faltanteCents).toBe(0n);
    for (const pa of [-p(100), 0n, p(200), p(649), p(650), p(700)]) {
      const v = vistaPreviaDeRepetir(una, pa);
      if (v.porAsignarDespuesCents < 0n) expect(v.faltanteCents).toBe(-v.porAsignarDespuesCents);
      else expect(v.faltanteCents).toBe(0n);
    }
  });
});

describe("A3 a A5 · quién es elegible", () => {
  it("S7 [c49]: neto del mes anterior ≤ 0 no se copia (−50 y 0 quedan fuera); solo > 0", () => {
    const v = vistaPreviaDeRepetir([cat("mercado", 700), cat("gatos", -50), cat("motos", 0)], 0n);
    expect(ids(v.items)).toEqual(["mercado"]);
  });
  it("M-10 [c50]: una celda en 0 (con fila) es elegible y recibe el neto; una positiva o una negativa la excluye", () => {
    const v = vistaPreviaDeRepetir(
      [cat("cero", 50, 0), cat("negativa", 50, -20), cat("positiva", 50, 10)],
      p(1000),
    );
    expect(ids(v.items)).toEqual(["cero"]);
    expect(v.items[0]?.amountCents).toBe(p(50));
  });
  it("A3 [c51]: una categoría archivada queda excluida aunque su neto anterior sea > 0", () => {
    const v = vistaPreviaDeRepetir([cat("vieja", 400, 0, true), cat("viva", 400)], p(1000));
    expect(ids(v.items)).toEqual(["viva"]);
    expect(v.totalCents).toBe(p(400));
  });
});

describe("P1 [c52 y c52b] · emptyReason con items vacíos", () => {
  it("con items no vacíos → null", () => {
    expect(vistaPreviaDeRepetir([cat("a", 1)], 0n).emptyReason).toBeNull();
  });
  it("sin categorías, o sin ninguna activa con neto anterior > 0 → no_previous_allocations", () => {
    expect(vistaPreviaDeRepetir([], 0n).emptyReason).toBe("no_previous_allocations");
    // Octubre con celdas que netean 0 o negativo.
    expect(vistaPreviaDeRepetir([cat("a", 0), cat("b", -30)], 0n).emptyReason).toBe(
      "no_previous_allocations",
    );
    // Netos > 0 solo en categorías hoy archivadas.
    expect(vistaPreviaDeRepetir([cat("a", 500, 0, true), cat("b", 0)], 0n).emptyReason).toBe(
      "no_previous_allocations",
    );
    // Aunque la archivada tenga celda en noviembre: sigue siendo «no había nada que repetir».
    expect(vistaPreviaDeRepetir([cat("a", 500, 70, true)], 0n).emptyReason).toBe(
      "no_previous_allocations",
    );
  });
  it("alguna activa con neto > 0 y todas con celda de este mes ≠ 0 (positiva o negativa) → all_already_allocated", () => {
    expect(vistaPreviaDeRepetir([cat("a", 500, 10), cat("b", 40, -5)], 0n).emptyReason).toBe(
      "all_already_allocated",
    );
    // Mezcla: una archivada con neto > 0 no cambia la razón (no cuenta).
    expect(vistaPreviaDeRepetir([cat("a", 500, 10), cat("v", 900, 0, true)], 0n).emptyReason).toBe(
      "all_already_allocated",
    );
  });
});

describe("c56 · la huella", () => {
  const items = [
    // El orden por id (a, b) es el contrario al orden por monto: ordenar por otra cosa cambia la huella.
    { categoryId: "b", amountCents: p(600) },
    { categoryId: "a", amountCents: p(900) },
  ];
  it("es el SHA-256 hexadecimal de `${categoryId}:${amountCents}` ordenadas por categoryId y unidas con \\n", () => {
    expect(huellaDeItems(items)).toBe(sha("a:90000\nb:60000"));
    expect(huellaDeItems(items)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("M1: no depende del orden de entrada", () => {
    expect(huellaDeItems([...items].reverse())).toBe(huellaDeItems(items));
  });
  it("cambia si cambia cualquier monto o cualquier categoría; son centavos enteros (sin decimales)", () => {
    const base = huellaDeItems(items);
    expect(huellaDeItems([items[0]!, { categoryId: "a", amountCents: p(900) + 1n }])).not.toBe(
      base,
    );
    expect(huellaDeItems([items[0]!, { categoryId: "c", amountCents: p(900) }])).not.toBe(base);
    expect(huellaDeItems([items[0]!])).not.toBe(base);
  });
  it("el conjunto vacío tiene una huella fija: el SHA-256 de la cadena vacía", () => {
    expect(huellaDeItems([])).toBe(sha(""));
    expect(huellaDeItems([])).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
  });
  it("M2: la vista previa lleva la huella de sus items y NO depende de PA ni del nombre", () => {
    const categorias = [cat("b", 600), cat("a", 900)];
    const v1 = vistaPreviaDeRepetir(categorias, p(5000));
    const v2 = vistaPreviaDeRepetir(categorias, -p(100));
    const v3 = vistaPreviaDeRepetir(
      categorias.map((c) => ({ ...c, name: `otro ${c.id}` })),
      0n,
    );
    expect(v1.fingerprint).toBe(sha("a:90000\nb:60000"));
    expect(v2.fingerprint).toBe(v1.fingerprint);
    expect(v3.fingerprint).toBe(v1.fingerprint);
    // El orden de entrada tampoco: la huella ordena por categoryId, los items conservan el orden recibido.
    expect(vistaPreviaDeRepetir([...categorias].reverse(), 0n).fingerprint).toBe(v1.fingerprint);
    expect(vistaPreviaDeRepetir([], 0n).fingerprint).toBe(sha(""));
  });
});

describe("D5 / A-11 / RN-16 · decidirRepetir, en el orden de la tabla (vacío → huella → PA → escribir)", () => {
  const con = (pa: number) => vistaPreviaDeRepetir([cat("a", 600), cat("b", 900)], p(pa));
  const vacia = vistaPreviaDeRepetir([cat("a", 600, 5)], p(1000));

  it("c47: con la huella vigente y PA suficiente → escribir todos los items", () => {
    const v = con(2000);
    expect(decidirRepetir(v, v.fingerprint)).toEqual({ tipo: "escribir", items: v.items });
  });
  it("D5 [c54]: el conjunto vacío es «vacío» con cualquier huella (también una mal formada)", () => {
    expect(decidirRepetir(vacia, vacia.fingerprint)).toEqual({ tipo: "vacio" });
    expect(decidirRepetir(vacia, sha("otra cosa"))).toEqual({ tipo: "vacio" });
    expect(decidirRepetir(vacia, "")).toEqual({ tipo: "vacio" });
  });
  it("c53: una huella distinta con items → preview_stale", () => {
    expect(decidirRepetir(con(2000), sha("vieja"))).toEqual({ tipo: "preview_stale" });
  });
  it("RN-16 [c48]: sin PA suficiente → sin_por_asignar con el faltante; con PA justo el total se aplica", () => {
    const v = con(1000);
    expect(decidirRepetir(v, v.fingerprint)).toEqual({
      tipo: "sin_por_asignar",
      faltanteCents: p(500),
    });
    const justo = con(1500);
    expect(decidirRepetir(justo, justo.fingerprint).tipo).toBe("escribir");
    const negativo = con(-100);
    expect(decidirRepetir(negativo, negativo.fingerprint)).toEqual({
      tipo: "sin_por_asignar",
      faltanteCents: p(1600),
    });
  });
  it("M13 (tabla #7 antes de #8): huella vieja Y PA insuficiente → preview_stale", () => {
    expect(decidirRepetir(con(1000), sha("vieja"))).toEqual({ tipo: "preview_stale" });
  });
  it("la huella no incluye PA: la vista con otro PA que alcanza acepta la huella de la anterior", () => {
    const antes = con(5000);
    const despues = con(1600);
    expect(decidirRepetir(despues, antes.fingerprint).tipo).toBe("escribir");
  });
});
