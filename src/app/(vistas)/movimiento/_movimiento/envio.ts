// Las fases de la pantalla y la petición de E-29 (F6-03a). La regla de la que depende no duplicar: la clave nace con el
// formulario y SOLO cambia con «Registrar de nuevo»; y tras una duda no se envía otra cosa que el mismo sobre.
import type { MutationOptions } from "@tanstack/react-query";
import { ErrorCliente, type OpcionesDe, type RespuestaDe } from "../../../_cliente/api";
import { opcionesEscritura } from "../../../_cliente/consultas";
import { esDuda, type Decision } from "./decision-guardar";
import type { Cuerpo } from "./formulario";

/** Lo que se envió, capturado al enviar: la pantalla de duda pinta esto y no lo que E-28 diga después. */
export type Sobre = {
  perfilId: string;
  /** El monto canónico (`"23500.00"`). */
  monto: string;
  titulo: string;
  resumen: string;
  nota: string;
  cuerpo: Cuerpo;
};
export type Fase = "editar" | "enviando" | "duda" | "anulado" | "reusada" | "fin";
export type Pantalla = {
  clave: string;
  fase: Fase;
  /** La duda sigue abierta: mientras se reintenta se ve la pantalla de duda, no el formulario. */
  duda: boolean;
  sobre: Sobre | null;
  texto: string | null;
  movementId?: string;
};
export type AccionPantalla =
  | { tipo: "enviar"; sobre: Sobre }
  | { tipo: "reintentar" }
  | { tipo: "decidido"; decision: Decision }
  | { tipo: "de_nuevo"; clave: string };

export const pantallaInicial = (clave: string): Pantalla => ({
  clave,
  fase: "editar",
  duda: false,
  sobre: null,
  texto: null,
});

export function reducirPantalla(p: Pantalla, a: AccionPantalla): Pantalla {
  switch (a.tipo) {
    case "enviar":
      return p.fase === "editar" ? { ...p, fase: "enviando", sobre: a.sobre, texto: null } : p;
    case "reintentar":
      return p.fase === "duda" ? { ...p, fase: "enviando", texto: null } : p;
    case "de_nuevo":
      return p.fase === "anulado" ? pantallaInicial(a.clave) : p;
    case "decidido":
      return trasDecidir(p, a.decision);
  }
}

function trasDecidir(p: Pantalla, d: Decision): Pantalla {
  const cerrada = { ...p, duda: false, texto: null };
  switch (d.tipo) {
    case "guardado":
    case "guardado_sin_detalle":
    case "sesion":
      return { ...cerrada, fase: "fin" };
    case "anulado":
      return { ...cerrada, fase: "anulado" };
    case "reusada":
      return { ...cerrada, fase: "reusada", movementId: d.movementId };
    case "duda":
      return { ...p, fase: "duda", duda: true, texto: d.texto };
    case "campo":
      return { ...cerrada, fase: "editar" };
    case "error":
      return { ...cerrada, fase: "editar", texto: d.texto };
  }
}

export function peticionDe(spaceId: string, p: Pantalla): OpcionesDe<"E-29"> {
  if (p.sobre === null) throw new Error("no hay nada que enviar");
  return { params: { spaceId }, body: p.sobre.cuerpo, claveIdempotencia: p.clave };
}

/**
 * No se pudo preguntar quién es. El 401 y el `busy` siguen su camino; cualquier otro fallo es «no se sabe» y se puede
 * reintentar: su propio texto («Recarga la página») haría perder la clave.
 */
function sinSaber(error: unknown): false {
  const code = error instanceof ErrorCliente ? error.problema.code : undefined;
  if (code === "unauthenticated" || code === "busy") throw error;
  return false;
}

/**
 * Las opciones de E-29 (con su reintento solo ante `busy`), que además anotan en `dudas` la clave de cada intento dudoso.
 * Se anota en cada intento y no al final: un `busy` reintentado solo, seguido de un 401, también es una duda (c48).
 *
 * `mismaPersona`: antes de REPETIR un envío dudoso se pregunta al servidor quién tiene la sesión. La clave vale por persona:
 * si en otra pestaña entró otra, el servidor no la reconocería y registraría el movimiento por segunda vez.
 */
export function opcionesGuardar(
  dudas: Set<string>,
  mismaPersona: () => Promise<boolean>,
): MutationOptions<RespuestaDe<"E-29">, ErrorCliente, OpcionesDe<"E-29">> {
  const base = opcionesEscritura("E-29");
  return {
    ...base,
    mutationFn: async (peticion, contexto) => {
      if (!base.mutationFn) throw new Error("E-29 sin mutationFn");
      try {
        if (dudas.has(peticion.claveIdempotencia) && !(await mismaPersona().catch(sinSaber))) {
          throw new ErrorCliente({ code: "sin_respuesta", status: 0 });
        }
        return await base.mutationFn(peticion, contexto);
      } catch (error) {
        if (!(error instanceof ErrorCliente) || esDuda(error.problema)) {
          dudas.add(peticion.claveIdempotencia);
        }
        throw error;
      }
    },
  };
}
