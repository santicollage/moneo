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
};
export type EstadoAvisos = {
  avisos: Aviso[];
  entrar: "no_guardado" | "duda" | null;
  pendientes: Record<string, "sin_enviar" | "duda">;
  /** Claves en duda o en vuelo cuando se perdió la sesión: su resultado corrige `entrar` y no deja montos. */
  perdidas: string[];
};
export type AccionAvisos =
  | { tipo: "declarar"; clave: string; pendiente: "nada" | "sin_enviar" | "duda" }
  /** Salió del formulario (atrás, «Descartar», otra vista). `enVuelo`: E-29 aún no responde. */
  | { tipo: "abandonar"; clave: string; aviso: Aviso; enVuelo: boolean }
  /** Se supo qué pasó con esa clave. */
  | { tipo: "resuelto"; clave: string; aviso: Aviso | null }
  /** E-29 terminó sin que se sepa, con la persona ya fuera del formulario. */
  | { tipo: "quedo_en_duda"; clave: string; aviso: Aviso }
  /** Un 401 de cualquier consulta. */
  | { tipo: "sesion_perdida" }
  /** El 401 fue la respuesta de E-29: manda sobre lo que se dedujo. */
  | { tipo: "sesion_propia"; clave: string; duda: boolean }
  | { tipo: "entro" }
  | { tipo: "salio" }
  | { tipo: "cerrar"; clave: string };

export const ESTADO_INICIAL: EstadoAvisos = {
  avisos: [],
  entrar: null,
  pendientes: {},
  perdidas: [],
};

const sinAviso = (e: EstadoAvisos, clave: string) => e.avisos.filter((a) => a.clave !== clave);
const sinPendiente = (e: EstadoAvisos, clave: string) =>
  Object.fromEntries(Object.entries(e.pendientes).filter(([k]) => k !== clave));
const con = (e: EstadoAvisos, aviso: Aviso | null, clave: string) =>
  aviso ? [...sinAviso(e, clave), aviso] : sinAviso(e, clave);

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
      // Sin pendiente, la sesión ya se perdió y habla /entrar: un aviso aquí llevaría montos a la próxima persona.
      const enDuda = e.pendientes[a.clave] === "duda";
      return {
        ...e,
        avisos: enDuda ? con(e, a.aviso, a.clave) : e.avisos,
        pendientes: enDuda && a.enVuelo ? e.pendientes : sinPendiente(e, a.clave),
      };
    }
    case "resuelto": {
      const perdida = e.perdidas.includes(a.clave);
      return {
        avisos: con(e, a.aviso, a.clave),
        entrar: perdida ? null : e.entrar,
        pendientes: sinPendiente(e, a.clave),
        perdidas: e.perdidas.filter((k) => k !== a.clave),
      };
    }
    case "quedo_en_duda": {
      const perdida = e.perdidas.includes(a.clave);
      return {
        ...e,
        avisos: perdida ? sinAviso(e, a.clave) : con(e, a.aviso, a.clave),
        pendientes: sinPendiente(e, a.clave),
        perdidas: e.perdidas.filter((k) => k !== a.clave),
      };
    }
    case "sesion_perdida": {
      const claves = Object.keys(e.pendientes);
      if (claves.length === 0) return e;
      const enDuda = claves.filter((k) => e.pendientes[k] === "duda");
      return {
        ...e,
        entrar: enDuda.length > 0 ? "duda" : "no_guardado",
        pendientes: {},
        perdidas: [...e.perdidas, ...enDuda],
      };
    }
    case "sesion_propia":
      return {
        avisos: sinAviso(e, a.clave),
        entrar: a.duda ? "duda" : "no_guardado",
        pendientes: sinPendiente(e, a.clave),
        perdidas: e.perdidas.filter((k) => k !== a.clave),
      };
    case "entro":
      return { ...e, entrar: null };
    case "salio":
      return ESTADO_INICIAL;
    case "cerrar":
      return { ...e, avisos: sinAviso(e, a.clave) };
  }
}

/** Solo los de quien tiene la sesión (E-10): si en la misma pestaña entra otra persona, no los ve. */
export const avisosVisibles = (e: EstadoAvisos, perfilId: string | undefined): Aviso[] =>
  e.avisos.filter((a) => a.perfilId === perfilId);

export const TEXTO_ENTRAR = {
  no_guardado: "Tu sesión terminó. El movimiento no se guardó.", // c47, c49
  duda: "Tu sesión terminó y no sabemos si el movimiento se guardó. Revísalo al entrar.", // c48
} as const;
