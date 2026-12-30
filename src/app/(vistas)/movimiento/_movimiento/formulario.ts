// El formulario de registro como datos (F6-03a): qué hay elegido, qué falta, qué pasa al cambiar de tipo y el cuerpo de E-29.
// `cuenta` es también la cuenta «Desde» de una transferencia: por eso cambiar de tipo la conserva sin copiarla (c9).
import { z } from "zod";
import { NuevoMovimiento, Nota, type SalidaEntryContext } from "@/contracts/movements";
import { leerMonto } from "../../../_cliente/dinero";
import { diaAnterior, mostrarFecha, mostrarPeriodo } from "../../../_cliente/fechas";
import { cuentaConTitular } from "../../cuentas/_cuentas/etiquetas";
import { etiquetaCategoria } from "./buscar";
import {
  TEXTO_FECHA_FUTURA,
  TEXTO_FECHA_INVALIDA,
  TEXTO_FECHA_VIEJA,
  TEXTO_MONTO,
  TEXTO_NOTA_CARACTERES,
  TEXTO_NOTA_LARGA,
} from "./textos";

export type Contexto = SalidaEntryContext;
export type Tipo = "gasto" | "ingreso" | "transferir" | "reembolso";
export type Estado = {
  tipo: Tipo;
  /** Lo que escribió la persona. */
  monto: string;
  categoria: { id: string; sub: string | null } | null;
  /** La cuenta; en una transferencia, «Desde». */
  cuenta: string | null;
  hacia: string | null;
  /** `AAAA-MM-DD`, nunca «hoy»: si cambia el día, la fecha no se mueve. `null` hasta que llega E-28. */
  fecha: string | null;
  nota: string;
};
export type CampoRechazado =
  "accountId" | "fromAccountId" | "toAccountId" | "categoryId" | "subcategoryId" | "occurredOn";
export type Cuerpo = z.input<typeof NuevoMovimiento>;

export const FECHA_MINIMA = "2000-01-01";
export const TIPOS_EN_ORDEN = ["gasto", "ingreso", "transferir", "reembolso"] as const;
export const ETIQUETA_TIPO: Record<Tipo, string> = {
  gasto: "Gasto",
  ingreso: "Ingreso",
  transferir: "Transferir",
  reembolso: "Reembolso",
};
export const pideCategoria = (tipo: Tipo) => tipo === "gasto" || tipo === "reembolso";

export function estadoInicial(tipo: Tipo, cuenta: string | null): Estado {
  return { tipo, monto: "", categoria: null, cuenta, hacia: null, fecha: null, nota: "" };
}

/** `?tipo=`, `?cuenta=` y `?categoria=`: un valor desconocido se ignora. Que existan se comprueba con E-28. */
export function leerParametros(p: URLSearchParams): {
  tipo: Tipo;
  cuenta: string | null;
  categoria: string | null;
} {
  const tipo = TIPOS_EN_ORDEN.find((t) => t === p.get("tipo")) ?? "gasto";
  const cuenta = z.uuid().safeParse(p.get("cuenta"));
  const categoria = z.uuid().safeParse(p.get("categoria"));
  return {
    tipo,
    cuenta: cuenta.success ? cuenta.data.toLowerCase() : null,
    categoria: categoria.success ? categoria.data.toLowerCase() : null,
  };
}

/** F6-04a, c22: la categoría del enlace, solo si está activa en E-28 y el tipo la pide. */
export function categoriaDelEnlace(
  ctx: Contexto,
  tipo: Tipo,
  id: string | null,
): Estado["categoria"] {
  return pideCategoria(tipo) && ctx.categories.some((c) => c.id === id) && id !== null
    ? { id, sub: null }
    : null;
}

/** c9: `hacia` y la categoría se quitan (no se guardan aparte): así no reaparecen al volver. */
export function cambiarTipo(e: Estado, tipo: Tipo): Estado {
  return {
    ...e,
    tipo,
    hacia: tipo === "transferir" ? e.hacia : null,
    categoria: pideCategoria(e.tipo) && pideCategoria(tipo) ? e.categoria : null,
  };
}

/** c18: la misma cuenta no puede estar en los dos lados. */
export function elegirDesde(e: Estado, id: string): Estado {
  return { ...e, cuenta: id, hacia: e.hacia === id ? null : e.hacia };
}

const hayCuenta = (ctx: Contexto, id: string | null) =>
  id !== null && ctx.accounts.some((c) => c.id === id);
const hayCategoria = (ctx: Contexto, id: string | undefined) =>
  id !== undefined && ctx.categories.some((c) => c.id === id);

/** Lo que falta, en el orden del formulario. Algo elegido que E-28 ya no trae también falta: no está a la vista. */
export function faltantes(e: Estado, ctx: Contexto): string[] {
  const falta: string[] = [];
  if (e.monto.trim() === "") falta.push("monto");
  if (pideCategoria(e.tipo) && !hayCategoria(ctx, e.categoria?.id)) falta.push("categoría");
  const transferir = e.tipo === "transferir";
  if (!hayCuenta(ctx, e.cuenta)) falta.push(transferir ? "cuenta de origen" : "cuenta");
  if (transferir && !hayCuenta(ctx, e.hacia)) falta.push("cuenta de destino");
  return falta;
}
export const textoFalta = (falta: string[]): string | null =>
  falta.length === 0 ? null : `Falta: ${falta.join(", ")}`;

export function errorMonto(texto: string): string | null {
  if (texto.trim() === "") return null;
  const r = leerMonto(texto);
  return r.ok ? null : TEXTO_MONTO[r.error];
}

export function errorNota(texto: string): string | null {
  if (Nota.safeParse(texto).success) return null;
  return texto.trim().length > 140 ? TEXTO_NOTA_LARGA : TEXTO_NOTA_CARACTERES;
}

const fechaValida = z.iso.date();
export function errorFecha(fecha: string | null, today: string): string | null {
  if (fecha === null) return null;
  if (!fechaValida.safeParse(fecha).success) return TEXTO_FECHA_INVALIDA;
  if (fecha > today) return TEXTO_FECHA_FUTURA;
  return fecha < FECHA_MINIMA ? TEXTO_FECHA_VIEJA : null;
}

export function sePuedeGuardar(e: Estado, ctx: Contexto | undefined): boolean {
  if (!ctx || e.fecha === null) return false;
  // Una subcategoría que ya no está no se muestra: enviarla en silencio daría un rechazo que nadie entiende.
  const subVisible =
    !pideCategoria(e.tipo) ||
    e.categoria === null ||
    etiquetaCategoria(ctx.categories, e.categoria.id, e.categoria.sub) !== null;
  return (
    faltantes(e, ctx).length === 0 &&
    subVisible &&
    errorMonto(e.monto) === null &&
    errorNota(e.nota) === null &&
    errorFecha(e.fecha, ctx.today) === null
  );
}

/** La fecha que pone cada chip. El «hoy» es el del servidor: el reloj del teléfono puede ir en otro día (c20). */
export const fechaDeOpcion = (opcion: "hoy" | "ayer", today: string): string =>
  opcion === "hoy" ? today : diaAnterior(today);

export function opcionFecha(fecha: string, today: string): "hoy" | "ayer" | "otra" {
  if (fecha === today) return "hoy";
  return fecha === diaAnterior(today) ? "ayer" : "otra";
}

/** c22: solo si la fecha es válida y cae en otro mes que `today`. */
export function textoOtroMes(fecha: string, today: string): string | null {
  if (errorFecha(fecha, today) !== null) return null;
  const mes = fecha.slice(0, 7);
  return mes === today.slice(0, 7) ? null : `Quedará en ${mostrarPeriodo(mes)}.`;
}

/** c23: «Mercado › Aseo · Nequi (Ana) · Ayer, 20/12/2026». Se pide solo con todo listo. */
export function resumen(e: Estado, ctx: Contexto): string {
  const cuenta = (id: string | null) => {
    const c = ctx.accounts.find((x) => x.id === id);
    return c ? cuentaConTitular(c.name, c.holder) : "";
  };
  const fecha = e.fecha ?? ctx.today;
  const dia = { hoy: "Hoy, ", ayer: "Ayer, ", otra: "" }[opcionFecha(fecha, ctx.today)];
  const categoria =
    pideCategoria(e.tipo) && e.categoria
      ? etiquetaCategoria(ctx.categories, e.categoria.id, e.categoria.sub)
      : null;
  return [
    ...(categoria === null ? [] : [categoria]),
    e.tipo === "transferir" ? `${cuenta(e.cuenta)} → ${cuenta(e.hacia)}` : cuenta(e.cuenta),
    `${dia}${mostrarFecha(fecha)}`,
  ].join(" · ");
}

/** El cuerpo de E-29 (c27). Lanza si no cumple el contrato: es un error nuestro y no debe salir. */
export function cuerpoDe(e: Estado): Cuerpo {
  const monto = leerMonto(e.monto);
  if (!monto.ok) throw new Error("monto no válido");
  const nota = e.nota.trim();
  const comun = {
    amount: monto.monto,
    occurredOn: e.fecha ?? "",
    ...(nota === "" ? {} : { note: nota }),
  };
  const conCategoria = {
    accountId: e.cuenta ?? "",
    categoryId: e.categoria?.id ?? "",
    ...(e.categoria?.sub ? { subcategoryId: e.categoria.sub } : {}),
  };
  const cuerpos: Record<Tipo, () => Cuerpo> = {
    gasto: () => ({ kind: "expense", ...comun, ...conCategoria }),
    reembolso: () => ({ kind: "refund", ...comun, ...conCategoria }),
    ingreso: () => ({ kind: "income", ...comun, accountId: e.cuenta ?? "" }),
    transferir: () => ({
      kind: "transfer",
      ...comun,
      fromAccountId: e.cuenta ?? "",
      toAccountId: e.hacia ?? "",
    }),
  };
  const cuerpo = cuerpos[e.tipo]();
  if (!NuevoMovimiento.safeParse(cuerpo).success) throw new Error("cuerpo de movimiento no válido");
  return cuerpo;
}

/** c37: quita SOLO lo que dice `field`. La fecha se deja (c38): se corrige, no se vuelve a escribir. */
export function quitarCampo(e: Estado, campo: CampoRechazado): Estado {
  switch (campo) {
    case "accountId":
    case "fromAccountId":
      return { ...e, cuenta: null };
    case "toAccountId":
      return { ...e, hacia: null };
    case "categoryId":
      return { ...e, categoria: null };
    case "subcategoryId":
      return { ...e, categoria: e.categoria && { ...e.categoria, sub: null } };
    case "occurredOn":
      return e;
  }
}

/** c49: ¿hay algo que se perdería? Lo que vino puesto al abrir (la cuenta y la categoría del enlace, hoy) no cuenta. */
export function hayAlgoEscrito(
  e: Estado,
  alAbrir: { cuenta: string | null; fecha: string | null; categoria?: string | null },
): boolean {
  return (
    e.monto.trim() !== "" ||
    e.nota.trim() !== "" ||
    (e.categoria?.id ?? null) !== (alAbrir.categoria ?? null) ||
    (e.categoria?.sub ?? null) !== null ||
    e.hacia !== null ||
    e.cuenta !== alAbrir.cuenta ||
    e.fecha !== alAbrir.fecha
  );
}
