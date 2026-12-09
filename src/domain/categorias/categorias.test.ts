/**
 * F5-03 · dominio de categorías (casos 1 y 26 de `Claude outputs/F5-03/casos.md`, más las reglas de
 * archivo que usa el servicio). Título de cada prueba: origen + caso.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_AMOUNT_CENTS } from "../../contracts/shared/money";
import {
  claveNombre,
  decidirArchivoCategoria,
  puedeEditarCategoria,
  puedeEscribirSubcategoria,
  puedeRenombrarSubcategoria,
  SEMILLA,
  transicionArchivo,
} from "./index";

const MAX = MAX_AMOUNT_CENTS as bigint;

describe("M-9 [c1] claveNombre", () => {
  it("recorta y pasa a minúsculas: «  Mercado » → «mercado»; «ÁRBOL Ñandú» → «árbol ñandú»", () => {
    expect(claveNombre("  Mercado ")).toBe("mercado");
    expect(claveNombre("ÁRBOL Ñandú")).toBe("árbol ñandú");
  });

  it("M-9 [c1]: sin recortar daría otra clave (la clave de «Mercado» y la de «Mercado » son la misma)", () => {
    expect(claveNombre("Mercado ")).toBe(claveNombre("Mercado"));
    expect(claveNombre("Mercado")).not.toBe(claveNombre("Mercados"));
  });

  it("P · es idempotente y no depende de los espacios a los lados ni de las mayúsculas", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (x) => {
        expect(claveNombre(claveNombre(x))).toBe(claveNombre(x));
        expect(claveNombre(`  ${x}  `)).toBe(claveNombre(x));
        expect(claveNombre(x.toUpperCase())).toBe(claveNombre(x.toUpperCase().toLowerCase()));
      }),
    );
  });
});

/** La tabla de `semilla.md` (S8, aprobada el 2026-12-03), escrita aparte para que la prueba no se valide a sí misma. */
const ESPERADA: [string, string, string, string[]][] = [
  [
    "food",
    "needs",
    "Alimentación",
    [
      "Mercado básico",
      "Frutas y verduras",
      "Proteínas",
      "Panadería y lácteos",
      "Aseo y limpieza del hogar",
      "Almuerzos por trabajo o estudio",
    ],
  ],
  [
    "housing",
    "needs",
    "Vivienda",
    [
      "Arriendo o cuota de vivienda",
      "Administración",
      "Servicios públicos",
      "Internet y celular",
      "Mantenimiento y reparaciones",
      "Muebles y enseres",
    ],
  ],
  [
    "transport",
    "needs",
    "Transporte",
    [
      "Combustible",
      "Transporte público",
      "Taxi y apps",
      "Peajes y parqueadero",
      "Mantenimiento y reparaciones",
      "Equipamiento y accesorios",
      "Impuestos y seguros del vehículo",
    ],
  ],
  [
    "health",
    "needs",
    "Salud y cuidado personal",
    [
      "Medicamentos",
      "Consultas y exámenes",
      "Odontología y óptica",
      "Salud mental",
      "Seguro médico",
      "Higiene y cuidado de la piel",
    ],
  ],
  [
    "clothing",
    "needs",
    "Ropa y calzado básico",
    ["Ropa", "Calzado", "Uniformes o dotación", "Arreglos y lavandería"],
  ],
  [
    "education",
    "needs",
    "Educación",
    ["Matrícula y pensión", "Útiles y materiales", "Cursos y certificaciones"],
  ],
  [
    "family_pets",
    "needs",
    "Familia y mascotas",
    [
      "Hijos y dependientes",
      "Cuidado de niños",
      "Mascotas: alimento",
      "Mascotas: veterinaria y aseo",
    ],
  ],
  [
    "debts",
    "needs",
    "Deudas y obligaciones",
    [
      "Crédito educativo",
      "Crédito de consumo o libranza",
      "Préstamos personales",
      "Impuestos personales",
      "Seguros (vida, hogar)",
      "Comisiones bancarias",
    ],
  ],
  [
    "eating_out",
    "wants",
    "Salidas y comida fuera",
    [
      "Restaurantes y cafés",
      "Domicilios",
      "Bares y fiestas",
      "Citas y planes en pareja",
      "Cine, eventos y conciertos",
    ],
  ],
  [
    "shopping",
    "wants",
    "Compras personales",
    [
      "Ropa y accesorios por gusto",
      "Tecnología y gadgets",
      "Hogar y decoración",
      "Belleza y estética",
      "Compras en línea",
      "Otros antojos",
    ],
  ],
  [
    "subscriptions",
    "wants",
    "Suscripciones y digital",
    ["Streaming y música", "Software, IA y nube", "Videojuegos y apps"],
  ],
  [
    "leisure",
    "wants",
    "Ocio y bienestar",
    ["Gimnasio y deporte", "Hobbies", "Viajes y escapadas", "Cursos por gusto"],
  ],
  [
    "giving",
    "wants",
    "Dar y compartir",
    ["Regalos", "Celebraciones", "Ayuda a familiares", "Donaciones"],
  ],
  ["emergency_fund", "savings", "Fondo de emergencia", ["Colchón de emergencia"]],
  [
    "short_term_goals",
    "savings",
    "Metas a corto plazo (menos de 1 año)",
    ["Viajes", "Fechas especiales", "Compras grandes", "Gastos anuales"],
  ],
  [
    "long_term_goals",
    "savings",
    "Metas a largo plazo",
    ["Vivienda o cuota inicial", "Vehículo", "Educación", "Otras metas"],
  ],
  ["fixed_income", "investment", "Renta fija", []],
  ["equities", "investment", "Renta variable", []],
  ["real_estate", "investment", "Bienes raíces", []],
  ["retirement_other", "investment", "Retiro y otros", []],
];

describe("S8 [c26] semilla de categorías", () => {
  it("S8 [c26]: 20 claves, cada una con su grupo, nombre y subcategorías, en el orden de semilla.md", () => {
    expect(SEMILLA).toHaveLength(20);
    expect(SEMILLA.map((c) => [c.clave, c.grupo, c.nombre, [...c.subcategorias]])).toEqual(
      ESPERADA,
    );
  });

  it("S8 [c26]: todos los nombres caben en 40 caracteres y no hay claves de nombre repetidas (en el espacio ni en una categoría)", () => {
    const nombres = SEMILLA.flatMap((c) => [c.nombre, ...c.subcategorias]);
    for (const n of nombres) expect(n.length, n).toBeLessThanOrEqual(40);
    const claves = SEMILLA.map((c) => claveNombre(c.nombre));
    expect(new Set(claves).size).toBe(claves.length);
    for (const c of SEMILLA) {
      const subs = c.subcategorias.map(claveNombre);
      expect(new Set(subs).size, c.clave).toBe(subs.length);
    }
    expect(new Set(SEMILLA.map((c) => c.clave)).size).toBe(20);
  });
});

describe("RN-21 / RN-22 · reglas de archivo y edición", () => {
  it("archivar lo archivado y desarchivar lo activo no cambian nada; lo demás sí", () => {
    expect(transicionArchivo(true, "archivar")).toBe("sin_cambio");
    expect(transicionArchivo(false, "desarchivar")).toBe("sin_cambio");
    expect(transicionArchivo(false, "archivar")).toBe("cambiar");
    expect(transicionArchivo(true, "desarchivar")).toBe("cambiar");
  });

  it("RN-21 [c9]: una categoría archivada no se renombra ni se mueve de grupo", () => {
    expect(puedeEditarCategoria(true)).toBe("resource_archived");
    expect(puedeEditarCategoria(false)).toBeNull();
  });

  it("RN-21 [c25]: bajo una categoría archivada no se escribe nada; una subcategoría archivada no se renombra", () => {
    expect(puedeEscribirSubcategoria(true)).toBe("resource_archived");
    expect(puedeEscribirSubcategoria(false)).toBeNull();
    expect(puedeRenombrarSubcategoria(true, false)).toBe("resource_archived");
    expect(puedeRenombrarSubcategoria(false, true)).toBe("resource_archived");
    expect(puedeRenombrarSubcategoria(true, true)).toBe("resource_archived");
    expect(puedeRenombrarSubcategoria(false, false)).toBeNull();
  });

  it("RN-21 [c12, c14, c15]: D > 0 devuelve D; D = 0 archiva sin asignación; D < 0 se rechaza", () => {
    expect(decidirArchivoCategoria(7000n, 0n, MAX)).toEqual({ tipo: "devolver", centavos: 7000n });
    expect(decidirArchivoCategoria(1n, 0n, MAX)).toEqual({ tipo: "devolver", centavos: 1n });
    expect(decidirArchivoCategoria(0n, 0n, MAX)).toEqual({ tipo: "sin_asignacion" });
    expect(decidirArchivoCategoria(-1n, 0n, MAX)).toEqual({ tipo: "negativo" });
    expect(decidirArchivoCategoria(-12000n, 0n, MAX)).toEqual({ tipo: "negativo" });
  });

  it("RN-21 + A-1 [c58-cA]: la decisión mira la celda actual: devolver hasta que la celda nueva sea −MAX; más allá, fuera de rango", () => {
    expect(decidirArchivoCategoria(7000n, 0n, MAX)).toEqual({ tipo: "devolver", centavos: 7000n });
    expect(decidirArchivoCategoria(MAX, 0n, MAX)).toEqual({ tipo: "devolver", centavos: MAX });
    expect(decidirArchivoCategoria(MAX + 1n, 1n, MAX)).toEqual({
      tipo: "devolver",
      centavos: MAX + 1n,
    });
    expect(decidirArchivoCategoria(MAX + 1n, 0n, MAX)).toEqual({ tipo: "fuera_de_rango" });
    expect(decidirArchivoCategoria(1n, -MAX, MAX)).toEqual({ tipo: "fuera_de_rango" });
  });

  it("RN-21 [c58-cA]: D = 0 → sin asignación y D < 0 → negativo con cualquier celda (negative_available gana aunque la celda esté en −MAX)", () => {
    expect(decidirArchivoCategoria(0n, 5n, MAX)).toEqual({ tipo: "sin_asignacion" });
    expect(decidirArchivoCategoria(0n, -MAX, MAX)).toEqual({ tipo: "sin_asignacion" });
    expect(decidirArchivoCategoria(-1n, -MAX, MAX)).toEqual({ tipo: "negativo" });
    expect(decidirArchivoCategoria(-MAX, -MAX, MAX)).toEqual({ tipo: "negativo" });
  });
});
