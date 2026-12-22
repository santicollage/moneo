// Los filtros de la lista de movimientos (F6-03b, c24 a c26, c30 y c33): URL ↔ filtros ↔ consulta de E-26. Puro.
import type { z } from "zod";
import type { SalidaCuenta } from "@/contracts/accounts";
import type { SalidaCategoria } from "@/contracts/categories";
import type { ConsultaMovimientos } from "@/contracts/movements";

export const TIPOS_FILTRO = ["gasto", "ingreso", "transferencia", "reembolso", "ajuste"] as const;
export type TipoFiltro = (typeof TIPOS_FILTRO)[number];
export type Filtros = {
  /** `AAAA-MM`. */
  mes: string | null;
  /** Sin repetidos y en el orden de `TIPOS_FILTRO`. Vacío: todos. */
  tipos: TipoFiltro[];
  /** «compartida» o el id de la persona. */
  titular: string | null;
  cuenta: string | null;
  categoria: string | null;
  /** Solo con `categoria`. */
  subcategoria: string | null;
  sinAnulados: boolean;
};
/** De dónde salen los nombres de los chips (E-18 y E-32). Lo que no haya llegado, falta. */
export type Nombres = {
  cuentas?: Pick<SalidaCuenta, "id" | "name" | "holder">[];
  titulares?: SalidaCuenta["holder"][];
  categorias?: Pick<SalidaCategoria, "id" | "name" | "subcategories">[];
};
/** Un filtro puesto: su nombre y cómo quedan los filtros al quitarlo. */
export type Chip = { clave: string; nombre: string; sin: Filtros };
export type Consulta = z.input<typeof ConsultaMovimientos>;

export const RUTA_LISTA = "/cuentas/movimientos";
export const SIN_FILTROS: Filtros = {
  mes: null,
  tipos: [],
  titular: null,
  cuenta: null,
  categoria: null,
  subcategoria: null,
  sinAnulados: false,
};

export const leerFiltros: (p: URLSearchParams) => Filtros = () => SIN_FILTROS;
export const rutaCon: (f: Filtros) => string = () => RUTA_LISTA;
export const consultaDe: (f: Filtros) => Consulta = () => ({});
export const elegirCategoria: (f: Filtros, id: string | null) => Filtros = (f) => f;
export const mesesOfrecidos: (actual: string, aperturas: string[]) => string[] = () => [];
export const chipsDe: (f: Filtros, n: Nombres) => Chip[] = () => [];
