/**
 * Tiempos de los E2E en el resumen del job de GitHub Actions (R89): cada archivo y las diez pruebas más lentas.
 *
 * «Fuera de las pruebas» es el tiempo entre una prueba y la siguiente (sobre todo `beforeAll` y `afterAll`), que
 * Playwright no incluye en la duración de ninguna. Vale porque el CI corre con un solo worker: las pruebas van una tras
 * otra. Es un informe: si no se puede escribir, avisa y no cambia el resultado.
 */
import { appendFileSync } from "node:fs";
import { basename } from "node:path";
import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

const seg = (ms: number) => (ms / 1000).toFixed(1);
/** Un `|` partiría la fila de la tabla. */
const celda = (texto: string) => texto.replaceAll("|", "\\|");

export default class Tiempos implements Reporter {
  private readonly archivos = new Map<string, { n: number; fuera: number; pruebas: number }>();
  private readonly pruebas: { archivo: string; titulo: string; ms: number }[] = [];
  private finAnterior = Date.now();

  onBegin() {
    this.finAnterior = Date.now();
  }

  onTestEnd(prueba: TestCase, resultado: TestResult) {
    const ahora = Date.now();
    const archivo = basename(prueba.location.file);
    const a = this.archivos.get(archivo) ?? { n: 0, fuera: 0, pruebas: 0 };
    a.fuera += Math.max(0, ahora - this.finAnterior - resultado.duration);
    a.n += 1;
    a.pruebas += resultado.duration;
    this.archivos.set(archivo, a);
    this.pruebas.push({ archivo, titulo: prueba.title, ms: resultado.duration });
    this.finAnterior = ahora;
  }

  onEnd() {
    const resumen = process.env.GITHUB_STEP_SUMMARY;
    if (!resumen) return;
    const porArchivo = [...this.archivos]
      .sort(([, a], [, b]) => b.fuera + b.pruebas - (a.fuera + a.pruebas))
      .map(
        ([archivo, a]) =>
          `| ${archivo} | ${a.n} | ${seg(a.fuera)} | ${seg(a.pruebas)} | ${seg(a.fuera + a.pruebas)} |`,
      );
    const lentas = this.pruebas
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 10)
      .map((p) => `| ${seg(p.ms)} | ${p.archivo} | ${celda(p.titulo)} |`);
    try {
      appendFileSync(
        resumen,
        [
          "### Tiempos de los E2E (segundos)",
          "",
          "| Archivo | Pruebas | Fuera de las pruebas | En pruebas | Total |",
          "|---|---|---|---|---|",
          ...porArchivo,
          "",
          "| Segundos | Archivo | Las diez más lentas |",
          "|---|---|---|",
          ...lentas,
          "",
          "",
        ].join("\n"),
      );
    } catch (e) {
      console.warn("No se pudo escribir la tabla de tiempos:", e);
    }
  }
}
