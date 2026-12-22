// El aviso que queda al volver (F6-03a, c34, c43 a c46). Los montos llegan de la API y se formatean aquí.
import type { SalidaMovimientoCreado } from "@/contracts/movements";
import type { Aviso } from "../../../_avisos/estado";
import { mostrarMonto } from "../../../_cliente/dinero";
import { RUTA_LISTA } from "../../cuentas/movimientos/_movimientos/filtros";
import type { Decision } from "./decision-guardar";
import {
  TEXTO_ANULADO,
  TEXTO_REUSADA,
  TEXTO_SIN_DETALLE,
  textoAvisoDuda,
  textoNoSeGuardo,
} from "./textos";

export type Contenido = Pick<Aviso, "texto" | "estado" | "fijo" | "enlace">;

/** `status` de `categoryAfter`, que siempre es del mes actual aunque el gasto sea de otro. */
export function avisoGuardado({ movement, categoryAfter }: SalidaMovimientoCreado): Contenido {
  const listo = (estado: Contenido["estado"], detalle: string): Contenido => ({
    texto: `Guardado · ${detalle}`,
    estado,
    fijo: false,
  });
  const monto = mostrarMonto(movement.amount);
  if (movement.kind === "income") return listo("ingreso", `Ingreso de ${monto}`);
  if (movement.kind === "transfer") return listo("transferencia", `Transferencia de ${monto}`);
  if (!categoryAfter || !movement.category) {
    return listo("gasto", `${movement.kind === "refund" ? "Reembolso" : "Gasto"} de ${monto}`);
  }
  const nombre = movement.category.name;
  const disponible = mostrarMonto(categoryAfter.available);
  const detalle = {
    normal: `${nombre}: quedan ${disponible}`,
    threshold: `${nombre}: quedan ${disponible}, ya casi se acaba`,
    fully_spent: `${nombre}: usado completo`,
    overspent: `${nombre} en sobregiro: ${disponible}`,
    no_funds: `${nombre}: sin fondos este mes`,
  }[categoryAfter.status];
  return listo(categoryAfter.status, detalle);
}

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
