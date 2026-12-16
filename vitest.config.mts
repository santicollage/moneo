// Vitest 5 con dos proyectos (ADR-008; T-1 y T-5 de la estrategia de testing):
//   unit        → rápidas, sin red ni base de datos. Es lo que corre `pnpm test` y el pre-push.
//   integration → contra Postgres real como `moneo_app` (F4-03b: tests/integration/db). `pnpm test:integration`.
//   pooler-real → MANUAL contra el pooler de Supabase real, solo staging (F4-03d). `pnpm test:pooler-real`.
//   medicion    → MANUAL contra Supabase LOCAL (F5-05d): DR, p95 de E-41, R68 y R63. `pnpm test:medicion`; ni `pnpm test` ni el CI.
//   staging     → MANUAL contra staging real (F5-07a): matriz de autorización con sesiones reales. `pnpm test:staging` (vía scripts-local/staging.mjs); ni `pnpm test` ni el CI.
//   auth-local  → contra Supabase Auth LOCAL (F4-05a, R49). `pnpm test:auth-local`; en el CI, job `e2e` (F4-05c).
// Cada proyecto declara su propio include: nada se "descubre" por accidente.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Mismo alias que tsconfig.json ("@/*" → "./src/*").
const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

export default defineConfig({
  test: {
    // T-11 (F5-02 C3): cobertura de `src/domain` ≥ 90 % en líneas y ramas. Solo la mide `pnpm test`
    // (`--coverage`); el umbral es global a la corrida, así que `test:integration` no la activa.
    coverage: {
      provider: "v8",
      include: ["src/domain/**"],
      exclude: ["**/*.test.ts"],
      reporter: ["text"],
      thresholds: { lines: 90, branches: 90, perFile: true },
    },
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          environment: "node",
          // F5-07d3 (c22): con `PROP_NUM_RUNS` > 200 las propiedades de fast-check tardan más que los 5 s por defecto y
          // fallarían por el reloj, no por un bug. Con 200 o menos sigue siendo 5 s: atrapa un bucle colgado.
          testTimeout: Number(process.env.PROP_NUM_RUNS ?? 200) > 200 ? 60_000 : 5_000,
          include: [
            "src/**/*.test.ts",
            "tests/lint/**/*.test.ts",
            "tests/politicas/**/*.test.ts",
            "tests/autorizacion/**/*.test.ts",
            "tests/medicion/**/*.test.ts",
            "tests/staging/**/*.test.ts",
          ],
        },
      },
      {
        resolve: { alias },
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          // D2 de F5-02: la comprobación de saldos dentro de la transacción (CT-08) va encendida en toda
          // escritura de las pruebas. En producción está apagada; en staging la enciende Santiago.
          env: { MONEO_INVARIANTE_TX: "1" },
          // Comparten una base de datos: un archivo a la vez.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
      {
        // F4-03d: MANUAL contra Supabase real (staging). `pnpm test:pooler-real`; ni `pnpm test` ni el CI.
        resolve: { alias },
        test: {
          name: "pooler-real",
          environment: "node",
          include: ["tests/pooler-real/**/*.test.ts"],
          fileParallelism: false,
          testTimeout: 150_000,
          hookTimeout: 60_000,
        },
      },
      {
        // F5-07a: MANUAL contra staging real (guardia de tests/staging/_guardia.ts). Plazos como pooler-real.
        resolve: { alias },
        test: {
          name: "staging",
          environment: "node",
          include: ["tests/staging/**/*.staging.ts"],
          fileParallelism: false,
          testTimeout: 150_000,
          hookTimeout: 60_000,
        },
      },
      {
        // F4-05a: contra Supabase local (Auth y JWKS reales). No entra en `pnpm test`; desde F4-05c
        // sí en el CI, en el job `e2e` (que levanta Supabase con la CLI).
        resolve: { alias },
        test: {
          name: "auth-local",
          environment: "node",
          include: ["tests/auth-local/**/*.test.ts"],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
      {
        // F5-05d: MANUAL, solo contra la base local (la guardia de tests/medicion lo exige). No fija MONEO_INVARIANTE_TX:
        // R68 la enciende y apaga por su cuenta. Plazos de 1 h: la carga del DR dura decenas de minutos.
        resolve: { alias },
        test: {
          name: "medicion",
          environment: "node",
          include: ["tests/medicion/**/*.medicion.ts"],
          fileParallelism: false,
          testTimeout: 3_600_000,
          hookTimeout: 3_600_000,
        },
      },
    ],
  },
});
