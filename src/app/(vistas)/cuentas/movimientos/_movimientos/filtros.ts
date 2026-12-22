// Los filtros de la lista de movimientos (F6-03b, c24 a c26, c30 y c33): URL ↔ filtros ↔ consulta de E-26. Puro.
import { z } from "zod";
import type { SalidaCuenta } from "@/contracts/accounts";
import type { SalidaCategoria } from "@/contracts/categories";
import { Mes, type ConsultaMovimientos } from "@/contracts/movements";
import { mostrarPeriodo, periodoAnterior } from "../../../../_cliente/fechas";
import { cuentaConTitular, etiquetaTitular } from "../../_cuentas/etiquetas";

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
export const COMPARTIDA = "compartida";
export const SIN_FILTROS: Filtros = {
  mes: null,
  tipos: [],
  titular: null,
  cuenta: null,
  categoria: null,
  subcategoria: null,
  sinAnulados: false,
};

const ETIQUETA: Record<TipoFiltro, string> = {
  gasto: "Gasto",
  ingreso: "Ingreso",
  transferencia: "Transferencia",
  reembolso: "Reembolso",
  ajuste: "Ajuste",
};
export const etiquetaTipo = (t: TipoFiltro): string => ETIQUETA[t];
const KINDS: Record<TipoFiltro, NonNullable<Consulta["kind"]>> = {
  gasto: ["expense"],
  ingreso: ["income"],
  transferencia: ["transfer"],
  reembolso: ["refund"],
  ajuste: ["balance_adjustment", "closing_adjustment"],
};

const uuid = z.uuid().transform((v) => v.toLowerCase());
const valido = <T>(esquema: z.ZodType<T>, valor: string | null): T | null => {
  const r = esquema.safeParse(valor);
  return r.success ? r.data : null;
};

/** Lo que no vale, o se repite sin poder repetirse, se ignora solo; lo demás sigue (c25). */
export function leerFiltros(p: URLSearchParams): Filtros {
  const unico = (nombre: string) => {
    const valores = p.getAll(nombre);
    return valores.length === 1 ? (valores[0] ?? null) : null;
  };
  const tipos = p.getAll("tipo");
  const titular = unico("titular");
  const categoria = valido(uuid, unico("categoria"));
  return {
    mes: valido(Mes, unico("mes")),
    tipos: TIPOS_FILTRO.filter((t) => tipos.includes(t)),
    titular: titular === COMPARTIDA ? titular : valido(uuid, titular),
    cuenta: valido(uuid, unico("cuenta")),
    categoria,
    subcategoria: categoria === null ? null : valido(uuid, unico("subcategoria")),
    sinAnulados: unico("anulados") === "no",
  };
}

/** La lista con esos filtros. Siempre en el mismo orden: los mismos filtros dan la misma URL. */
export function rutaCon(f: Filtros): string {
  const p = new URLSearchParams();
  const poner = (nombre: string, valor: string | null) => {
    if (valor !== null) p.append(nombre, valor);
  };
  poner("mes", f.mes);
  for (const t of f.tipos) p.append("tipo", t);
  poner("titular", f.titular);
  poner("cuenta", f.cuenta);
  poner("categoria", f.categoria);
  poner("subcategoria", f.subcategoria);
  poner("anulados", f.sinAnulados ? "no" : null);
  const texto = p.toString();
  return texto ? `${RUTA_LISTA}?${texto}` : RUTA_LISTA;
}

/** Los parámetros de E-26 (c26). Lo que no filtra no va. */
export function consultaDe(f: Filtros): Consulta {
  return {
    ...(f.mes === null ? {} : { from: f.mes, to: f.mes }),
    ...(f.tipos.length === 0 ? {} : { kind: f.tipos.flatMap((t) => KINDS[t]) }),
    ...(f.titular === null ? {} : { holder: f.titular === COMPARTIDA ? "shared" : f.titular }),
    ...(f.cuenta === null ? {} : { accountId: f.cuenta }),
    ...(f.categoria === null ? {} : { categoryId: f.categoria }),
    ...(f.subcategoria === null ? {} : { subcategoryId: f.subcategoria }),
    ...(f.sinAnulados ? { includeVoided: "false" as const } : {}),
  };
}

/** Cambiar de categoría borra la subcategoría, que era de la otra (c32). */
export const elegirCategoria = (f: Filtros, id: string | null): Filtros =>
  id === f.categoria ? f : { ...f, categoria: id, subcategoria: null };

/** Del mes actual hacia atrás, hasta el de la apertura más antigua (c33). */
export function mesesOfrecidos(actual: string, aperturas: string[]): string[] {
  const desde = aperturas.map((a) => a.slice(0, 7)).reduce((a, b) => (b < a ? b : a), actual);
  const meses: string[] = [];
  for (let mes = actual; mes >= desde; mes = periodoAnterior(mes)) meses.push(mes);
  return meses;
}

/** `2026-12` → «Diciembre 2026». */
export function nombreDeMes(mes: string): string {
  const texto = mostrarPeriodo(mes);
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** El valor de `titular` en la URL para un titular de E-18. */
export const valorDeTitular = (t: SalidaCuenta["holder"]): string =>
  t.kind === "shared" ? COMPARTIDA : t.profileId;

/** Un chip por filtro (c30). Sin su nombre (E-18 o E-32 no llegaron, o ya no existe), dice qué es (c34). */
export function chipsDe(f: Filtros, n: Nombres): Chip[] {
  const chips: Chip[] = [];
  const poner = (clave: string, nombre: string, sin: Partial<Filtros>) =>
    chips.push({ clave, nombre, sin: { ...f, ...sin } });
  if (f.mes !== null) poner("mes", nombreDeMes(f.mes), { mes: null });
  for (const t of f.tipos) {
    poner(`tipo-${t}`, etiquetaTipo(t), { tipos: f.tipos.filter((x) => x !== t) });
  }
  if (f.titular !== null) {
    const titular = n.titulares?.find((t) => valorDeTitular(t) === f.titular);
    const nombre =
      f.titular === COMPARTIDA
        ? etiquetaTitular({ kind: "shared" })
        : titular
          ? etiquetaTitular(titular)
          : "Titular";
    poner("titular", nombre, { titular: null });
  }
  if (f.cuenta !== null) {
    const c = n.cuentas?.find((x) => x.id === f.cuenta);
    poner("cuenta", c ? cuentaConTitular(c.name, c.holder) : "Cuenta", { cuenta: null });
  }
  const categoria = n.categorias?.find((c) => c.id === f.categoria);
  if (f.categoria !== null) {
    poner("categoria", categoria?.name ?? "Categoría", { categoria: null, subcategoria: null });
  }
  if (f.subcategoria !== null) {
    const sub = categoria?.subcategories.find((s) => s.id === f.subcategoria);
    poner("subcategoria", sub?.name ?? "Subcategoría", { subcategoria: null });
  }
  if (f.sinAnulados) poner("anulados", "Sin anulados", { sinAnulados: false });
  return chips;
}
