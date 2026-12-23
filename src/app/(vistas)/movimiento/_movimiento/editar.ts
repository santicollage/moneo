// Editar un movimiento (F6-03c, PR 2): qué se puede editar, el formulario con lo guardado, el cuerpo de E-30 y lo que se
// decide con cada respuesta. Todo puro. `base` es siempre el movimiento tal como estaba al abrir (o tras un conflicto).
import type { z } from "zod";
import {
  esquemaEdicionDe,
  type EditarMovimiento,
  type SalidaMovimiento,
  type TipoEditable,
} from "@/contracts/movements";
import type { Problema } from "../../../_cliente/api";
import { leerMonto, montoParaEscribir } from "../../../_cliente/dinero";
import type { Lectura } from "./anular";
import { decidirGuardar, esDuda } from "./decision-guardar";
import type { CampoRechazado, Contexto, Estado, Tipo } from "./formulario";
import { TEXTO_CONFLICTO, TEXTO_NO_APARECEN_GUARDADOS } from "./textos";

export type MovimientoEditable = SalidaMovimiento & { kind: TipoEditable };
/** `version` y solo lo que cambió. `note: ""` la borra: el contrato no acepta `null` en la entrada. */
export type CuerpoEdicion = z.input<typeof EditarMovimiento>;

const TIPO_DE: Record<TipoEditable, Tipo> = {
  expense: "gasto",
  income: "ingreso",
  refund: "reembolso",
  transfer: "transferir",
};
const TITULO: Record<TipoEditable, string> = {
  expense: "Editar gasto",
  income: "Editar ingreso",
  refund: "Editar reembolso",
  transfer: "Editar transferencia",
};
export const tituloEditar = (kind: TipoEditable): string => TITULO[kind];

/** c22: un ajuste llega con `editable: true` (se puede anular), pero E-30 lo rechaza: por eso también mira `kind`. */
export const sePuedeEditar = (m: SalidaMovimiento): m is MovimientoEditable =>
  m.editable && !m.voided && m.kind in TIPO_DE;

// ───────── El formulario (c25 y c26) ─────────
export const estadoDe = (m: MovimientoEditable): Estado => ({
  tipo: TIPO_DE[m.kind],
  monto: montoParaEscribir(m.amount),
  categoria: m.category ? { id: m.category.id, sub: m.subcategory?.id ?? null } : null,
  cuenta: m.account.id,
  hacia: m.toAccount?.id ?? null,
  fecha: m.occurredOn,
  nota: m.note ?? "",
});

/**
 * E-28 solo trae lo activo. La subcategoría archivada que el movimiento YA tiene sigue valiendo mientras no se cambie: se
 * añade esa, y solo en su categoría. Sin ella, «Guardar cambios» quedaría inactivo sin decir por qué.
 */
export function contextoDeEdicion(ctx: Contexto, base: SalidaMovimiento): Contexto {
  const { category, subcategory } = base;
  if (!category || !subcategory) return ctx;
  return {
    ...ctx,
    categories: ctx.categories.map((c) =>
      c.id !== category.id || c.subcategories.some((s) => s.id === subcategory.id)
        ? c
        : {
            ...c,
            subcategories: [
              ...c.subcategories,
              { id: subcategory.id, name: `${subcategory.name} (archivada)` },
            ],
          },
    ),
  };
}

// ───────── El cuerpo de E-30 (c27) ─────────
/** `null`: no cambió nada. Se pide con el formulario completo; lanza si no cumple el contrato: es un error nuestro. */
export function cuerpoEdicion(e: Estado, base: MovimientoEditable): CuerpoEdicion | null {
  const antes = estadoDe(base);
  const monto = leerMonto(e.monto);
  if (!monto.ok || e.tipo !== antes.tipo) throw new Error("formulario de edición no válido");
  const nota = e.nota.trim();
  const cambios: Omit<CuerpoEdicion, "version"> = {};
  if (monto.monto !== base.amount) cambios.amount = monto.monto;
  if (e.fecha !== null && e.fecha !== antes.fecha) cambios.occurredOn = e.fecha;
  if (nota !== antes.nota) cambios.note = nota;
  if (e.cuenta !== null && e.cuenta !== antes.cuenta) {
    cambios[base.kind === "transfer" ? "fromAccountId" : "accountId"] = e.cuenta;
  }
  if (e.hacia !== null && e.hacia !== antes.hacia) cambios.toAccountId = e.hacia;
  if (e.categoria !== null) {
    if (e.categoria.id !== antes.categoria?.id) cambios.categoryId = e.categoria.id;
    // Al cambiar de categoría la elección queda sin subcategoría: si había una guardada, aquí sale el `null` que E-30 pide.
    const sub = antes.categoria?.sub ?? null;
    if (e.categoria.sub !== sub) cambios.subcategoryId = e.categoria.sub;
  }
  if (Object.keys(cambios).length === 0) return null;
  const cuerpo = { version: base.version, ...cambios };
  if (!esquemaEdicionDe(base.kind).safeParse(cuerpo).success) {
    throw new Error("cuerpo de edición no válido");
  }
  return cuerpo;
}

/** c35: ¿todo lo enviado está en lo leído? Lo que no se envió no importa. */
export function coincide(c: CuerpoEdicion, m: SalidaMovimiento): boolean {
  const pares: [string | null | undefined, string | null][] = [
    [c.amount, m.amount],
    [c.occurredOn, m.occurredOn],
    [c.note, m.note ?? ""],
    [c.accountId, m.account.id],
    [c.fromAccountId, m.account.id],
    [c.toAccountId, m.toAccount?.id ?? null],
    [c.categoryId, m.category?.id ?? null],
    [c.subcategoryId, m.subcategory?.id ?? null],
  ];
  return pares.every(([enviado, leido]) => enviado === undefined || enviado === leido);
}

// ───────── Tras E-30 (c34) ─────────
export type ResultadoEditar = { ok: true } | { ok: false; problema: Problema };
export type DecisionEditar =
  | { tipo: "guardado" }
  | { tipo: "guardado_sin_detalle" }
  | { tipo: "comprobar" }
  | { tipo: "sesion" }
  | { tipo: "campo"; campo: CampoRechazado; texto: string }
  | { tipo: "error"; texto: string };

const COMPRUEBAN = new Set([
  "version_conflict",
  "already_voided",
  "resource_archived",
  "not_editable",
  "not_found",
]);

export function decidirEditar(r: ResultadoEditar): DecisionEditar {
  if (r.ok) return { tipo: "guardado" };
  const p = r.problema;
  if (esDuda(p) || COMPRUEBAN.has(p.code)) return { tipo: "comprobar" };
  // Lo demás se dice igual que al registrar: el campo rechazado, la sesión o el texto global.
  const d = decidirGuardar(r, false);
  switch (d.tipo) {
    case "guardado_sin_detalle":
    case "campo":
    case "error":
      return d;
    case "sesion":
      return { tipo: "sesion" };
    default:
      return { tipo: "comprobar" };
  }
}

// ───────── Tras releer con E-27 (c35) ─────────
export type DecisionReleerEdicion =
  | { tipo: "sesion" }
  | { tipo: "no_existe" }
  | { tipo: "no_se_sabe" }
  | { tipo: "ya_no_editable" }
  | { tipo: "guardado" }
  | { tipo: "igual"; texto: string }
  | { tipo: "conflicto"; texto: string };

export function decidirTrasReleerEdicion(
  l: Lectura,
  enviado: CuerpoEdicion,
): DecisionReleerEdicion {
  if (!l.ok) {
    if (l.problema.code === "unauthenticated") return { tipo: "sesion" };
    if (l.problema.code === "not_found") return { tipo: "no_existe" };
    return { tipo: "no_se_sabe" };
  }
  const m = l.movimiento;
  if (!sePuedeEditar(m)) return { tipo: "ya_no_editable" };
  // La misma `version` prueba que no se guardó: va antes de comparar.
  if (m.version === enviado.version) return { tipo: "igual", texto: TEXTO_NO_APARECEN_GUARDADOS };
  return coincide(enviado, m)
    ? { tipo: "guardado" }
    : { tipo: "conflicto", texto: TEXTO_CONFLICTO };
}
