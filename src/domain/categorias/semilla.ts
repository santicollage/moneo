/**
 * Semilla de categorías de E-11 (S8, aprobada el 2026-12-03). El contenido vive SOLO aquí: el repositorio
 * la inserta y una prueba comprueba que las claves de `SeedKey` (`src/contracts/spaces.ts`) son estas.
 * Una `SeedKey` por categoría (clave en inglés, ADR-014; nombres en español). Las subcategorías vienen
 * fijas con su categoría y en este orden. Todos los nombres caben en 40 caracteres. Sin «Tarjeta de
 * crédito» (pagar la tarjeta es una transferencia, RN-14) y sin subcategorías en Inversión.
 */

export type GrupoCategoria = "needs" | "wants" | "savings" | "investment";

export type CategoriaSemilla = {
  readonly clave: string;
  readonly grupo: GrupoCategoria;
  readonly nombre: string;
  readonly subcategorias: readonly string[];
};

export const SEMILLA: readonly CategoriaSemilla[] = [
  {
    clave: "food",
    grupo: "needs",
    nombre: "Alimentación",
    subcategorias: [
      "Mercado básico",
      "Frutas y verduras",
      "Proteínas",
      "Panadería y lácteos",
      "Aseo y limpieza del hogar",
      "Almuerzos por trabajo o estudio",
    ],
  },
  {
    clave: "housing",
    grupo: "needs",
    nombre: "Vivienda",
    subcategorias: [
      "Arriendo o cuota de vivienda",
      "Administración",
      "Servicios públicos",
      "Internet y celular",
      "Mantenimiento y reparaciones",
      "Muebles y enseres",
    ],
  },
  {
    clave: "transport",
    grupo: "needs",
    nombre: "Transporte",
    subcategorias: [
      "Combustible",
      "Transporte público",
      "Taxi y apps",
      "Peajes y parqueadero",
      "Mantenimiento y reparaciones",
      "Equipamiento y accesorios",
      "Impuestos y seguros del vehículo",
    ],
  },
  {
    clave: "health",
    grupo: "needs",
    nombre: "Salud y cuidado personal",
    subcategorias: [
      "Medicamentos",
      "Consultas y exámenes",
      "Odontología y óptica",
      "Salud mental",
      "Seguro médico",
      "Higiene y cuidado de la piel",
    ],
  },
  {
    clave: "clothing",
    grupo: "needs",
    nombre: "Ropa y calzado básico",
    subcategorias: ["Ropa", "Calzado", "Uniformes o dotación", "Arreglos y lavandería"],
  },
  {
    clave: "education",
    grupo: "needs",
    nombre: "Educación",
    subcategorias: ["Matrícula y pensión", "Útiles y materiales", "Cursos y certificaciones"],
  },
  {
    clave: "family_pets",
    grupo: "needs",
    nombre: "Familia y mascotas",
    subcategorias: [
      "Hijos y dependientes",
      "Cuidado de niños",
      "Mascotas: alimento",
      "Mascotas: veterinaria y aseo",
    ],
  },
  {
    clave: "debts",
    grupo: "needs",
    nombre: "Deudas y obligaciones",
    subcategorias: [
      "Crédito educativo",
      "Crédito de consumo o libranza",
      "Préstamos personales",
      "Impuestos personales",
      "Seguros (vida, hogar)",
      "Comisiones bancarias",
    ],
  },
  {
    clave: "eating_out",
    grupo: "wants",
    nombre: "Salidas y comida fuera",
    subcategorias: [
      "Restaurantes y cafés",
      "Domicilios",
      "Bares y fiestas",
      "Citas y planes en pareja",
      "Cine, eventos y conciertos",
    ],
  },
  {
    clave: "shopping",
    grupo: "wants",
    nombre: "Compras personales",
    subcategorias: [
      "Ropa y accesorios por gusto",
      "Tecnología y gadgets",
      "Hogar y decoración",
      "Belleza y estética",
      "Compras en línea",
      "Otros antojos",
    ],
  },
  {
    clave: "subscriptions",
    grupo: "wants",
    nombre: "Suscripciones y digital",
    subcategorias: ["Streaming y música", "Software, IA y nube", "Videojuegos y apps"],
  },
  {
    clave: "leisure",
    grupo: "wants",
    nombre: "Ocio y bienestar",
    subcategorias: ["Gimnasio y deporte", "Hobbies", "Viajes y escapadas", "Cursos por gusto"],
  },
  {
    clave: "giving",
    grupo: "wants",
    nombre: "Dar y compartir",
    subcategorias: ["Regalos", "Celebraciones", "Ayuda a familiares", "Donaciones"],
  },
  {
    clave: "emergency_fund",
    grupo: "savings",
    nombre: "Fondo de emergencia",
    subcategorias: ["Colchón de emergencia"],
  },
  {
    clave: "short_term_goals",
    grupo: "savings",
    nombre: "Metas a corto plazo (menos de 1 año)",
    subcategorias: ["Viajes", "Fechas especiales", "Compras grandes", "Gastos anuales"],
  },
  {
    clave: "long_term_goals",
    grupo: "savings",
    nombre: "Metas a largo plazo",
    subcategorias: ["Vivienda o cuota inicial", "Vehículo", "Educación", "Otras metas"],
  },
  { clave: "fixed_income", grupo: "investment", nombre: "Renta fija", subcategorias: [] },
  { clave: "equities", grupo: "investment", nombre: "Renta variable", subcategorias: [] },
  { clave: "real_estate", grupo: "investment", nombre: "Bienes raíces", subcategorias: [] },
  { clave: "retirement_other", grupo: "investment", nombre: "Retiro y otros", subcategorias: [] },
];
