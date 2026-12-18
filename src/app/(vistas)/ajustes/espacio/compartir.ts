// Compartir y copiar el enlace de invitación (caso 18). El enlace nunca se pierde: si nada funciona queda visible.
type Compartidor = { share?: (datos: { url: string }) => Promise<void> };

export async function compartirEnlace(
  nav: Compartidor,
  url: string,
): Promise<"compartido" | "cancelado" | "no_disponible" | "error"> {
  if (typeof nav.share !== "function") return "no_disponible";
  try {
    await nav.share({ url });
    return "compartido";
  } catch (e) {
    // Cerrar la hoja de Android sin elegir app lanza AbortError: no es un error.
    return e instanceof Error && e.name === "AbortError" ? "cancelado" : "error";
  }
}

export async function copiarEnlace(
  portapapeles: { writeText: (texto: string) => Promise<void> } | undefined,
  url: string,
): Promise<boolean> {
  if (!portapapeles) return false;
  try {
    await portapapeles.writeText(url);
    return true;
  } catch {
    return false;
  }
}
