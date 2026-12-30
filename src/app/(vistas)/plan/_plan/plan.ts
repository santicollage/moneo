// Ver el Plan como datos (F6-04a). Puro: las cifras y el orden son los de E-41; aquí solo se decide qué se dice.
import type { SalidaPlan } from "@/contracts/plan";
import { Mes } from "@/contracts/movements";
import { mostrarMonto } from "../../../_cliente/dinero";
import { periodoAnterior, periodoSiguiente } from "../../../_cliente/fechas";
import { RUTA_NUEVO } from "../../../_marco/activa";
import { rutaCon, SIN_FILTROS } from "../../cuentas/movimientos/_movimientos/filtros";
import { TEXTO_ASIGNALOS, textoDeMas, textoDescuadre, TEXTO_TODO_ASIGNADO } from "./textos";

export type GrupoDelPlan = SalidaPlan["groups"][number];
export type CategoriaDelPlan = GrupoDelPlan["categories"][number];

const PRIMER_MES = "2000-01";

/** `?mes=`: uno solo y bien formado; si no, manda el mes actual (c2). El rango lo decide el servidor. */
export function leerMes(p: URLSearchParams): string | null {
  const valores = p.getAll("mes");
  const r = Mes.safeParse(valores[0]);
  return valores.length === 1 && r.success ? r.data : null;
}

/** c3 y c4: el mes anterior o el siguiente, sin salir de `2000-01` … mes de `hoy`. */
export function mesVecino(periodo: string, hoy: string, dir: -1 | 1): string | null {
  const vecino = dir === 1 ? periodoSiguiente(periodo) : periodoAnterior(periodo);
  return vecino < PRIMER_MES || vecino > hoy.slice(0, 7) ? null : vecino;
}

export type Franja = { tipo: "sin_asignar" | "todo" | "negativo"; texto: string };
export type Sobregiro = { id: string; nombre: string };

function franjaDe(sinAsignar: string): Franja {
  if (sinAsignar === "0.00") return { tipo: "todo", texto: TEXTO_TODO_ASIGNADO };
  // c9: en negativo se dice de cuánto es el exceso, sin signo.
  if (sinAsignar.startsWith("-")) {
    return { tipo: "negativo", texto: textoDeMas(mostrarMonto(sinAsignar.slice(1))) };
  }
  return {
    tipo: "sin_asignar",
    texto: `${mostrarMonto(sinAsignar)} sin asignar · ${TEXTO_ASIGNALOS}`,
  };
}

/** c7 a c14. El descuadre es solo del mes actual, venga lo que venga en `consistency`. */
export function resumenDelPlan(plan: SalidaPlan): {
  franja: Franja;
  sobregiros: Sobregiro[];
  descuadre: string | null;
} {
  const diferencia = plan.isCurrent ? plan.consistency?.difference : undefined;
  return {
    franja: franjaDe(plan.unassigned),
    sobregiros:
      plan.overspentCount === 0
        ? []
        : plan.groups
            .flatMap((g) => g.categories)
            .filter((c) => c.status === "overspent")
            .map((c) => ({ id: c.id, nombre: c.name })),
    descuadre:
      diferencia === undefined || diferencia === "0.00"
        ? null
        : textoDescuadre(mostrarMonto(diferencia)),
  };
}

/** c16: un grupo sin categorías no sale. No reordena nada (c15). */
export const gruposConCategorias = (plan: SalidaPlan): GrupoDelPlan[] =>
  plan.groups.filter((g) => g.categories.length > 0);

/** c17: el texto de la fila y de la hoja, según el estado. */
export function textoDeFila(c: CategoriaDelPlan): string {
  return {
    normal: `quedan ${mostrarMonto(c.available)}`,
    threshold: `⚠ Queda ${mostrarMonto(c.available)}`,
    fully_spent: "✓ Usado completo",
    overspent: `⊘ Sobregiro ${mostrarMonto(c.available)}`,
    no_funds: "Sin fondos este mes",
  }[c.status];
}

export type Barra = { porcentaje: number; tono: "normal" | "umbral" | "completa" | "sobregiro" };
const centavos = (monto: string) => BigInt(monto.replace(".", ""));

/** c17: gastado sobre fondos. Sin fondos no hay barra, aunque el disponible sea cero. */
export function barraDe(c: CategoriaDelPlan): Barra | null {
  if (c.status === "no_funds") return null;
  if (c.status === "overspent") return { porcentaje: 100, tono: "sobregiro" };
  if (c.status === "fully_spent") return { porcentaje: 100, tono: "completa" };
  const fondos = centavos(c.funds);
  const parte = fondos > 0n ? (centavos(c.spent) * 100n) / fondos : 0n;
  return {
    porcentaje: Number(parte < 0n ? 0n : parte > 100n ? 100n : parte),
    tono: c.status === "threshold" ? "umbral" : "normal",
  };
}

export function buscarCategoria(
  plan: SalidaPlan,
  id: string | null,
): { group: GrupoDelPlan["group"]; categoria: CategoriaDelPlan } | null {
  for (const g of plan.groups) {
    const categoria = g.categories.find((c) => c.id === id);
    if (categoria) return { group: g.group, categoria };
  }
  return null;
}

/** c21, c23 y c24: ni en meses pasados ni en archivadas. */
export const puedeRegistrar = (plan: SalidaPlan, c: CategoriaDelPlan): boolean =>
  plan.isCurrent && !c.archived;

export const enlaceRegistrarGasto = (id: string): string =>
  `${RUTA_NUEVO}?tipo=gasto&categoria=${encodeURIComponent(id)}`;

export const enlaceVerMovimientos = (periodo: string, id: string): string =>
  rutaCon({ ...SIN_FILTROS, mes: periodo, categoria: id });

export type Paso = { nombre: string; hecho: boolean; nota: string | null };

/**
 * c30 a c32: los cinco pasos de F2-02. `null`: no hay lista (sin `setup`, o ya están los cuatro obligatorios;
 * invitar a la pareja no la retiene).
 */
export function primerosPasos(s: SalidaPlan["setup"]): Paso[] | null {
  if (s === null) return null;
  const paso = (nombre: string, hecho: boolean, nota: string | null = null) => ({
    nombre,
    hecho,
    nota,
  });
  const obligatorios = [
    paso("Crear las cuentas", s.accounts >= 1),
    paso("Revisar categorías", s.categories >= 1),
    paso("Registrar el ingreso del mes", s.hasIncome),
    paso("Asignar el ingreso", s.hasAllocations, s.hasAllocations ? null : "después del ingreso"),
  ];
  if (obligatorios.every((p) => p.hecho)) return null;
  return [paso("Invitar a tu pareja", s.members >= 2), ...obligatorios];
}
