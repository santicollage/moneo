// Los avisos que sobreviven a una navegación (F6-03a), como un reductor puro. Vive en el estado de React del provider.
//
// - Un aviso lleva montos: guarda de quién es (`perfilId`) y solo esa persona lo ve (c36).
// - Hay una lista, no uno solo: guardar otro movimiento no puede callar la duda del anterior.
// - `entrar` es lo que dice /entrar cuando la sesión terminó con algo a medias. Nunca lleva montos ni nombres.
// - `pendientes` lo declara cada formulario por su clave; con eso se decide `entrar` ante un 401 de cualquier consulta.
export type EstadoAviso =
  | "normal"
  | "threshold"
  | "fully_spent"
  | "overspent"
  | "no_funds"
  | "ingreso"
  | "transferencia"
  | "gasto"
  | "informacion"
  | "duda";
export type Aviso = {
  /** La clave de idempotencia del formulario: un aviso por movimiento. */
  clave: string;
  perfilId: string;
  texto: string;
  estado: EstadoAviso;
  /** No se cierra solo. */
  fijo: boolean;
  /** A dónde ir a comprobarlo (F6-03b, c12). La ruta va aquí y nunca dentro del texto. */
  enlace?: { texto: string; href: string };
};
export type EstadoAvisos = {
  avisos: Aviso[];
  entrar: "no_guardado" | "duda" | "cambio" | null;
  /** `cambio`: una escritura sobre un movimiento que ya existía (anular) está en vuelo o sin resolver. */
  pendientes: Record<string, "sin_enviar" | "duda" | "cambio">;
  /** Claves en duda o en vuelo cuando se perdió la sesión: aún se puede saber qué pasó con ellas. */
  perdidas: string[];
  /** Lo que ya es seguro de esa pérdida: una duda que nadie va a resolver, o algo que no se guardó. */
  dudaFirme: boolean;
  noGuardado: boolean;
  /** Se perdió la sesión con un cambio a un movimiento existente sin resolver (F6-03c, c17). */
  cambio: boolean;
};
export type AccionAvisos =
  | { tipo: "declarar"; clave: string; pendiente: "nada" | "sin_enviar" | "duda" | "cambio" }
  /** Salió del formulario (atrás, «Descartar», otra vista). `enVuelo`: E-29 aún no responde. */
  | { tipo: "abandonar"; clave: string; aviso: Aviso; enVuelo: boolean }
  /** Se supo qué pasó con esa clave. */
  | { tipo: "resuelto"; clave: string; aviso: Aviso | null }
  /** E-29 terminó sin que se sepa, con la persona ya fuera del formulario. */
  | { tipo: "quedo_en_duda"; clave: string; aviso: Aviso }
  /** Un 401 de cualquier consulta. */
  | { tipo: "sesion_perdida" }
  /** El 401 fue la respuesta de E-29: manda sobre lo que se dedujo. */
  | { tipo: "sesion_propia"; clave: string; duda: boolean; cambio?: boolean }
  | { tipo: "entro" }
  | { tipo: "salio" }
  | { tipo: "cerrar"; clave: string };

export const ESTADO_INICIAL: EstadoAvisos = {
  avisos: [],
  entrar: null,
  pendientes: {},
  perdidas: [],
  dudaFirme: false,
  noGuardado: false,
  cambio: false,
};

const sinAviso = (e: EstadoAvisos, clave: string) => e.avisos.filter((a) => a.clave !== clave);
const sinPendiente = (e: EstadoAvisos, clave: string) =>
  Object.fromEntries(Object.entries(e.pendientes).filter(([k]) => k !== clave));
const con = (e: EstadoAvisos, aviso: Aviso | null, clave: string) =>
  aviso ? [...sinAviso(e, clave), aviso] : sinAviso(e, clave);

const sinPerdida = (e: EstadoAvisos, clave: string) => e.perdidas.filter((k) => k !== clave);

/** Lo que dice /entrar, en este orden: una duda, algo que no se guardó y, al final, un cambio sin resolver. */
const conEntrar = (e: EstadoAvisos): EstadoAvisos => ({
  ...e,
  entrar:
    e.dudaFirme || e.perdidas.length > 0
      ? "duda"
      : e.noGuardado
        ? "no_guardado"
        : e.cambio
          ? "cambio"
          : null,
});
/** Corrige el texto si se está mostrando; si ya entró (o nunca se perdió la sesión), no lo hace aparecer. */
const corregirEntrar = (e: EstadoAvisos): EstadoAvisos => (e.entrar === null ? e : conEntrar(e));

export function reducirAvisos(e: EstadoAvisos, a: AccionAvisos): EstadoAvisos {
  switch (a.tipo) {
    case "declarar":
      return {
        ...e,
        pendientes:
          a.pendiente === "nada"
            ? sinPendiente(e, a.clave)
            : { ...e.pendientes, [a.clave]: a.pendiente },
      };
    case "abandonar": {
      if (e.perdidas.includes(a.clave)) {
        // La sesión ya se perdió y habla /entrar: un aviso aquí llevaría montos a la próxima persona.
        const sin = { ...e, pendientes: sinPendiente(e, a.clave) };
        if (a.enVuelo) return sin;
        // Un rechazo que llegó antes de desmontar la dejó editable: se sabe que no se guardó.
        return e.pendientes[a.clave] === "sin_enviar"
          ? corregirEntrar({ ...sin, perdidas: sinPerdida(e, a.clave), noGuardado: true })
          : dudaSinRespuesta(sin, a.clave);
      }
      const enDuda = e.pendientes[a.clave] === "duda" || e.pendientes[a.clave] === "cambio";
      return {
        ...e,
        avisos: enDuda ? con(e, a.aviso, a.clave) : e.avisos,
        pendientes: enDuda && a.enVuelo ? e.pendientes : sinPendiente(e, a.clave),
      };
    }
    case "resuelto":
      return corregirEntrar({
        ...e,
        avisos: con(e, a.aviso, a.clave),
        pendientes: sinPendiente(e, a.clave),
        perdidas: sinPerdida(e, a.clave),
      });
    case "quedo_en_duda":
      // Si la sesión se perdió, no nace un aviso; pero uno que ya estaba (salió antes con el atrás) nunca se borra solo.
      return e.perdidas.includes(a.clave)
        ? dudaSinRespuesta(e, a.clave)
        : {
            ...e,
            avisos: con(e, a.aviso, a.clave),
            pendientes: sinPendiente(e, a.clave),
          };
    case "sesion_perdida": {
      const claves = Object.keys(e.pendientes);
      if (claves.length === 0) return e;
      return conEntrar({
        ...e,
        pendientes: {},
        perdidas: [...e.perdidas, ...claves.filter((k) => e.pendientes[k] === "duda")],
        noGuardado: e.noGuardado || claves.some((k) => e.pendientes[k] === "sin_enviar"),
        cambio: e.cambio || claves.some((k) => e.pendientes[k] === "cambio"),
      });
    }
    case "sesion_propia":
      return conEntrar({
        ...e,
        // Con duda, el aviso que ya estaba (salió antes con el atrás) sigue siendo cierto.
        avisos: a.duda ? e.avisos : sinAviso(e, a.clave),
        pendientes: sinPendiente(e, a.clave),
        perdidas: sinPerdida(e, a.clave),
        dudaFirme: e.dudaFirme || a.duda,
        noGuardado: e.noGuardado || (!a.duda && a.cambio !== true),
        cambio: e.cambio || a.cambio === true,
      });
    case "entro":
      return { ...e, entrar: null, dudaFirme: false, noGuardado: false, cambio: false };
    case "salio":
      return ESTADO_INICIAL;
    case "cerrar":
      return { ...e, avisos: sinAviso(e, a.clave) };
  }
}

/** Ya no llegará nada de esa clave: si /entrar lo está diciendo, lo sigue diciendo aunque lo demás se resuelva. */
const dudaSinRespuesta = (e: EstadoAvisos, clave: string): EstadoAvisos =>
  corregirEntrar({
    ...e,
    perdidas: sinPerdida(e, clave),
    dudaFirme: e.dudaFirme || e.entrar !== null,
  });

/** Solo los de quien tiene la sesión (E-10): si en la misma pestaña entra otra persona, no los ve. */
export const avisosVisibles = (e: EstadoAvisos, perfilId: string | undefined): Aviso[] =>
  e.avisos.filter((a) => a.perfilId === perfilId);

export const TEXTO_ENTRAR = {
  no_guardado: "Tu sesión terminó. El movimiento no se guardó.", // c47, c49
  duda: "Tu sesión terminó y no sabemos si el movimiento se guardó. Revísalo al entrar.", // c48
  /** F6-03c c17: anular o comprobar. No dice «no se guardó»: invitaría a repetirlo. */
  cambio: "Tu sesión terminó. Revisa el movimiento: puede que el cambio no se haya guardado.",
} as const;
