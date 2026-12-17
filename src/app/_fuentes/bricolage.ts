import localFont from "next/font/local";

// Fuente display (títulos y cifras grandes): autoalojada, no `next/font/google` (descarga de Google en cada build y un
// fallo de red rompería el CI y el despliegue; RNF-PRI-02). Licencia OFL junto al archivo. Solo el peso 700 latino.
export const bricolage = localFont({
  src: "./bricolage-grotesque-latin-700-normal.woff2",
  weight: "700",
  variable: "--font-bricolage",
  display: "swap",
});
