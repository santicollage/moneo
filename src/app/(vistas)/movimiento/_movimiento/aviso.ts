// El aviso que queda al volver (F6-03a, c34, c43 a c46). Los montos llegan de la API y se formatean aquí.
import type {
  SalidaCategoryAfter,
  SalidaMovimientoCreado,
  SalidaMovimientoEditado,
} from "@/contracts/movements";
import type { Aviso } from "../../../_avisos/estado";
import { mostrarMonto } from "../../../_cliente/dinero";
import { RUTA_LISTA } from "../../cuentas/movimientos/_movimientos/filtros";
import type { Decision } from "./decision-guardar";
import {
  TEXTO_ANULADO,
  TEXTO_ANULO_SIN_DETALLE,
  TEXTO_REUSADA,
  TEXTO_SIN_DETALLE,
  TEXTO_YA_NO_EDITABLE,
  textoAvisoAnuloDuda,
  textoAvisoDuda,
  textoAvisoEditoDuda,
  textoNoSeAnulo,
  textoNoSeEdito,
  textoNoSeGuardo,
} from "./textos";

export type Contenido = Pick<Aviso, "texto" | "estado" | "fijo" | "enlace">;

/** El detalle por estado de la categoría (F6-03a, c34): lo comparten «Guardado» y «Anulado». */
export function detalleDeCategoria(nombre: string, categoryAfter: SalidaCategoryAfter): string {
  const disponible = mostrarMonto(categoryAfter.available);
  return {
    normal: `${nombre}: quedan ${disponible}`,
    threshold: `${nombre}: quedan ${disponible}, ya casi se acaba`,
    fully_spent: `${nombre}: usado completo`,
    overspent: `${nombre} en sobregiro: ${disponible}`,
    no_funds: `${nombre}: sin fondos este mes`,
  }[categoryAfter.status];
}

/** `status` de `categoryAfter`, que siempre es del mes actual aunque el gasto sea de otro. */
function avisoDe(prefijo: string, { movement, categoryAfter }: SalidaMovimientoCreado): Contenido {
  const listo = (estado: Contenido["estado"], detalle: string): Contenido => ({
    texto: `${prefijo} · ${detalle}`,
    estado,
    fijo: false,
  });
  const monto = mostrarMonto(movement.amount);
  if (movement.kind === "income") return listo("ingreso", `Ingreso de ${monto}`);
  if (movement.kind === "transfer") return listo("transferencia", `Transferencia de ${monto}`);
  if (movement.kind === "balance_adjustment" || movement.kind === "closing_adjustment") {
    return listo("informacion", `Ajuste de saldo de ${monto}`);
  }
  if (!categoryAfter || !movement.category) {
    return listo("gasto", `${movement.kind === "refund" ? "Reembolso" : "Gasto"} de ${monto}`);
  }
  return listo(categoryAfter.status, detalleDeCategoria(movement.category.name, categoryAfter));
}

export const avisoGuardado = (datos: SalidaMovimientoCreado): Contenido =>
  avisoDe("Guardado", datos);

/** F6-03c, c8. */
export const avisoAnulado = (datos: SalidaMovimientoCreado): Contenido => avisoDe("Anulado", datos);

export const avisoDuda = (monto: string): Contenido => ({
  texto: textoAvisoDuda(mostrarMonto(monto)),
  estado: "duda",
  fijo: true,
  enlace: { texto: "Ver movimientos", href: RUTA_LISTA },
});

const informacion = (texto: string): Contenido => ({ texto, estado: "informacion", fijo: true });

/**
 * Lo que se dice si la persona ya no está en el formulario cuando llega el resultado (c43). `null`: se perdió la sesión y
 * habla /entrar.
 */
export function avisoAlSalir(
  d: Decision,
  monto: string,
  datos: SalidaMovimientoCreado | null,
): Contenido | null {
  switch (d.tipo) {
    case "guardado":
      return datos ? avisoGuardado(datos) : informacion(TEXTO_SIN_DETALLE);
    case "guardado_sin_detalle":
      return informacion(TEXTO_SIN_DETALLE);
    case "anulado":
      return informacion(TEXTO_ANULADO);
    case "reusada":
      return informacion(TEXTO_REUSADA);
    case "duda":
      return avisoDuda(monto);
    case "campo":
    case "error":
      return informacion(textoNoSeGuardo(mostrarMonto(monto)));
    case "sesion":
      return null;
  }
}

/** F6-03c, c10: se anuló pero la respuesta no se pudo leer. */
export const avisoAnuladoSinDetalle = (): Contenido => informacion(TEXTO_ANULO_SIN_DETALLE);

/** No se sabe qué pasó con un movimiento que ya existe: fijo, con el enlace a su detalle. */
const dudaDe = (texto: string, movementId: string): Contenido => ({
  texto,
  estado: "duda",
  fijo: true,
  enlace: { texto: "Ver el movimiento", href: `${RUTA_LISTA}/${encodeURIComponent(movementId)}` },
});

/** F6-03c, c16: la persona salió y no se sabe si se anuló. */
export const avisoAnuladoSinSaber = (monto: string, movementId: string): Contenido =>
  dudaDe(textoAvisoAnuloDuda(mostrarMonto(monto)), movementId);

/** F6-03c, c16: la persona salió y se sabe que no se anuló. */
export const avisoNoSeAnulo = (monto: string): Contenido =>
  informacion(textoNoSeAnulo(mostrarMonto(monto)));

/**
 * F6-03c, c32. Si cambió la categoría, primero la nueva y después la anterior; el icono es el de la nueva. `anterior`: el
 * nombre de la categoría que tenía antes (E-30 devuelve sus cifras, no su nombre).
 */
export function avisoEditado(
  datos: SalidaMovimientoEditado,
  anterior: string | undefined,
): Contenido {
  const a = avisoDe("Cambios guardados", datos);
  return datos.previousCategoryAfter && anterior !== undefined
    ? { ...a, texto: `${a.texto} · ${detalleDeCategoria(anterior, datos.previousCategoryAfter)}` }
    : a;
}

/** F6-03c, c34, c35 y c41: los demás avisos de editar. `monto`: el de antes de editar. */
export const avisoEditadoSinDetalle = (): Contenido => informacion(TEXTO_SIN_DETALLE);
export const avisoYaNoEditable = (): Contenido => informacion(TEXTO_YA_NO_EDITABLE);
export const avisoEditadoSinSaber = (monto: string, movementId: string): Contenido =>
  dudaDe(textoAvisoEditoDuda(mostrarMonto(monto)), movementId);
export const avisoNoSeEdito = (monto: string): Contenido =>
  informacion(textoNoSeEdito(mostrarMonto(monto)));
