export async function compartirEnlace(
  nav: { share?: (datos: { url: string }) => Promise<void> },
  url: string,
): Promise<"compartido" | "cancelado" | "no_disponible" | "error"> {
  void nav;
  void url;
  return "compartido";
}
export async function copiarEnlace(
  portapapeles: { writeText: (texto: string) => Promise<void> } | undefined,
  url: string,
): Promise<boolean> {
  void portapapeles;
  void url;
  return true;
}
