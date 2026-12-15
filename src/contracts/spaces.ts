/**
 * Contratos de espacios (ADR-007, `12-diseno-api.md` §2.2, F5-01).
 *
 * - Nombre: sin espacios a los lados, 1 a 60 caracteres (`space.name` es VARCHAR(60), §1.5).
 *   `"   "` no es un nombre (caso 2 de F5-01).
 * - `seedCategories`: claves de la semilla de categorías (S8, F5-03). Cada clave crea una categoría con sus
 *   subcategorías; el orden de la lista no importa y una clave repetida o desconocida es 400. `[]` crea
 *   un espacio sin categorías. El contenido de la semilla vive en `src/domain/categorias/semilla.ts`.
 * - Los cuerpos son estrictos: `kind`, `id` o cualquier campo desconocido → 400 (§1.3). La clase
 *   del espacio la pone el servidor y no hay ruta que la cambie (UC-03).
 */
import { z } from "zod";
import { SIN_CONTROL } from "./shared/texto";

/** Sin caracteres de control: un `\u0000` pasaría Zod y Postgres lo rechazaría con un 500 (H6). */
export const NombreEspacio = z.string().trim().min(1).max(60).regex(SIN_CONTROL);

/** Las 20 claves de `semilla.ts` (una prueba comprueba que son las mismas). */
export const SeedKey = z.enum([
  "food",
  "housing",
  "transport",
  "health",
  "clothing",
  "education",
  "family_pets",
  "debts",
  "eating_out",
  "shopping",
  "subscriptions",
  "leisure",
  "giving",
  "emergency_fund",
  "short_term_goals",
  "long_term_goals",
  "fixed_income",
  "equities",
  "real_estate",
  "retirement_other",
]);

export const CrearEspacio = z.strictObject({
  name: NombreEspacio,
  seedCategories: z
    .array(SeedKey)
    .refine((claves) => new Set(claves).size === claves.length, { error: "duplicate_keys" }),
});
export type EntradaCrearEspacio = z.output<typeof CrearEspacio>;

export const EspacioCreado = z.strictObject({ spaceId: z.uuid() });

export const Rol = z.enum(["owner", "collaborator"]);

export const Espacio = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  kind: z.enum(["personal", "shared"]),
  members: z.array(z.strictObject({ profileId: z.uuid(), displayName: z.string(), role: Rol })),
});
export type SalidaEspacio = z.output<typeof Espacio>;
