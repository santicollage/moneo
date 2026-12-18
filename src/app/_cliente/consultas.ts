// TanStack Query para la interfaz (F6-01a): la fábrica del cliente y las opciones de escritura.
// Reglas (tabla de comportamiento de la orden):
//  - Solo se reintentan solas las lecturas y E-29 (con los mismos datos y la misma clave), y solo ante 503 `busy`.
//  - `networkMode: "always"` en lecturas y escrituras: con el valor por defecto una escritura sin conexión se
//    queda en pausa y SE ENVÍA SOLA al volver la señal. Aquí falla de inmediato y no se reenvía (RNF-DIS-PWA-04).
//  - 401 `unauthenticated` (por `code`, no por estado: `invalid_credentials` también es 401) vacía la caché y va a /entrar.
//  - Salvo una consulta con `meta: { irAEntrarSi401: false }` (solo /invitacion): esa no redirige ni vacía.
//  - Tras `version_conflict`, `balance_changed` o `sin_respuesta` se recargan las consultas; nunca se reenvía.
import {
  MutationCache,
  QueryCache,
  QueryClient,
  type MutationOptions,
} from "@tanstack/react-query";
import {
  ErrorCliente,
  pedir,
  type IdRuta,
  type OpcionesDe,
  type Problema,
  type RespuestaDe,
} from "./api";

const REINTENTOS_MAXIMOS = 2;
/** Un `Retry-After` enorme no deja la pantalla colgada: se espera como mucho esto. */
const ESPERA_MAXIMA_S = 10;
const RECARGAN = new Set(["version_conflict", "balance_changed", "sin_respuesta", "busy"]);

const problemaDe = (error: unknown): Problema | undefined =>
  error instanceof ErrorCliente ? error.problema : undefined;

const esBusy = (error: unknown) => problemaDe(error)?.code === "busy";

function esperaDe(_fallos: number, error: unknown): number {
  const segundos = problemaDe(error)?.retryAfter ?? 1;
  return Math.min(segundos, ESPERA_MAXIMA_S) * 1000;
}

export function crearQueryClient({ irA }: { irA: (ruta: "/entrar") => void }): QueryClient {
  const sesionPerdida = () => {
    cliente.getQueryCache().clear();
    irA("/entrar");
  };
  const cliente: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, consulta) => {
        // Salida explícita y única (F6-02a): /invitacion pide E-10 sin sesión y no debe ir sola a /entrar.
        if (consulta.meta?.irAEntrarSi401 === false) return;
        if (problemaDe(error)?.code === "unauthenticated") sesionPerdida();
      },
    }),
    mutationCache: new MutationCache({
      onError: (error) => {
        const codigo = problemaDe(error)?.code;
        if (codigo === "unauthenticated") sesionPerdida();
        else if (codigo !== undefined && RECARGAN.has(codigo)) void cliente.invalidateQueries();
      },
    }),
    defaultOptions: {
      queries: {
        networkMode: "always",
        refetchOnReconnect: true,
        retry: (fallos, error) => esBusy(error) && fallos < REINTENTOS_MAXIMOS,
        retryDelay: esperaDe,
      },
      mutations: { networkMode: "always", retry: false },
    },
  });
  return cliente;
}

/** Opciones de `useMutation` para una ruta de escritura. Solo E-29 reintenta ante `busy`. */
export function opcionesEscritura<I extends IdRuta>(
  id: I,
): MutationOptions<RespuestaDe<I>, ErrorCliente, OpcionesDe<I>> {
  return {
    mutationFn: (opciones) => pedir(id, opciones),
    retry: id === "E-29" ? (fallos, error) => esBusy(error) && fallos < REINTENTOS_MAXIMOS : false,
    retryDelay: esperaDe,
  };
}

/**
 * Al iniciar sesión (E-05) o confirmar la cuenta (E-04): vacía TODA la caché de consultas, antes de navegar (caso 45).
 * Si no, la pantalla siguiente podría mostrar un instante lo de la persona anterior.
 */
export function vaciarAlEntrar(cliente: QueryClient): void {
  cliente.clear();
}
