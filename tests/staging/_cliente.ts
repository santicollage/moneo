// Pendiente (F5-07a): el cliente real llega en el commit del código.
import { exigirStaging } from "./_guardia";

export type ClienteStaging = {
  origen: string;
  llamar: (ruta: string) => Promise<Response>;
};

export function crearCliente(
  env: Record<string, string | undefined> = process.env,
): ClienteStaging {
  const origen = exigirStaging(env);
  return { origen, llamar: (ruta) => fetch(`${origen}${ruta}`) };
}
