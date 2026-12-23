"use client";

// Una escritura sobre un movimiento que YA existe (F6-03c): lo que anular y editar comparten. El proceso NO depende de que la
// pantalla siga montada: si la persona sale con el atrás mientras se envía, termina igual y lo dice con un aviso (c16, c41).
// Qué decidir con cada respuesta, y con qué texto, es de cada pantalla.
import { useEffect, useRef, useState } from "react";
import { useAvisos } from "../../../_avisos/proveedor";
import type { Contenido } from "./aviso";
import { useDetalleEnMemoria, useOlvidarListas } from "./consultas";

/** Lo que se envió, tal como estaba al enviarlo. `monto`: el de antes del cambio, para los avisos. */
export type EnvioDeCambio = { id: string; monto: string };

export function useCambioEnVuelo<E extends EnvioDeCambio>({
  spaceId,
  perfilId,
  enVuelo,
  avisoSinSaber,
}: {
  spaceId: string;
  perfilId: string;
  /** La pantalla está enviando o comprobando. */
  enVuelo: boolean;
  /** Lo que se dice si la persona salió y no se sabe qué pasó. */
  avisoSinSaber: (monto: string, id: string) => Contenido;
}) {
  const { avisar } = useAvisos();
  const memoria = useDetalleEnMemoria(spaceId);
  const olvidarListas = useOlvidarListas(spaceId);
  const [clave] = useState(() => crypto.randomUUID());
  const montado = useRef(true);
  /** Freno del doble toque: `disabled` llega después de que React repinta, esto es inmediato. */
  const enCurso = useRef(false);
  const enviado = useRef<E | null>(null);
  /** No se sabe qué pasó: al salir se olvida el detalle guardado (si no, volver mostraría los datos de antes). */
  const sinSaber = useRef(false);

  // Lo que está en vuelo cuenta para /entrar y para el aviso al salir.
  const pendiente = enVuelo ? "cambio" : "nada";
  useEffect(() => {
    avisar({ tipo: "declarar", clave, pendiente });
  }, [avisar, clave, pendiente]);

  const ultimo = useRef({ memoria, avisar, clave, perfilId, avisoSinSaber });
  useEffect(() => {
    ultimo.current = { memoria, avisar, clave, perfilId, avisoSinSaber };
  });
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      const u = ultimo.current;
      const envio = enviado.current;
      if (sinSaber.current && envio) u.memoria.olvidar(envio.id);
      if (enCurso.current && envio) {
        u.avisar({
          tipo: "abandonar",
          clave: u.clave,
          aviso: {
            ...u.avisoSinSaber(envio.monto, envio.id),
            clave: u.clave,
            perfilId: u.perfilId,
          },
          enVuelo: true,
        });
      } else {
        u.avisar({ tipo: "declarar", clave: u.clave, pendiente: "nada" });
      }
    };
  }, []);

  const firmar = (c: Contenido) => ({ ...c, clave, perfilId });
  return {
    memoria,
    estaMontado: () => montado.current,
    /** `false`: ya hay uno en curso y este toque no cuenta. */
    empezar(envio: E): boolean {
      if (enCurso.current) return false;
      enCurso.current = true;
      enviado.current = envio;
      return true;
    },
    /** Para «Comprobar»: lo que se había enviado, o `null` si no hay nada o ya se está comprobando. */
    retomar(): E | null {
      if (enCurso.current || !enviado.current) return null;
      enCurso.current = true;
      return enviado.current;
    },
    /** El proceso terminó y se sabe cómo: se quita lo pendiente y, si hay, queda el aviso. */
    terminar(c: Contenido | null) {
      avisar({ tipo: "resuelto", clave, aviso: c ? firmar(c) : null });
      sinSaber.current = false;
      enCurso.current = false;
    },
    /** 401 en cualquiera de las dos peticiones: habla /entrar. */
    sesionTerminada() {
      avisar({ tipo: "sesion_propia", clave, duda: false, cambio: true });
      enCurso.current = false;
    },
    /** Tampoco se pudo releer: lo que había en memoria ya no se muestra; fuera de la pantalla, queda el aviso fijo. */
    noSeSabe(envio: E) {
      olvidarListas();
      sinSaber.current = true;
      enCurso.current = false;
      if (montado.current) return;
      memoria.olvidar(envio.id);
      avisar({
        tipo: "quedo_en_duda",
        clave,
        aviso: firmar(avisoSinSaber(envio.monto, envio.id)),
      });
    },
  };
}
