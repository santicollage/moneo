/**
 * Contratos de espacios (ADR-007, `12-diseno-api.md` §2.2, F5-01).
 *
 * - Nombre: sin espacios a los lados, 1 a 60 caracteres (`space.name` es VARCHAR(60), §1.5).
 *   `"   "` no es un nombre (caso 2 de F5-01).
 * - `seedCategories`: la lista de `SeedKey` se llena en F5-03 (S8). Hasta entonces el campo existe
 *   y solo acepta `[]`: un espacio creado antes de F5-03 queda sin categorías sugeridas (decidido
 *   por el autor el 2026-11-28).
 * - Los cuerpos son estrictos: `kind`, `id` o cualquier campo desconocido → 400 (§1.3). La clase
 *   del espacio la pone el servidor y no hay ruta que la cambie (UC-03).
 */
import { z } from "zod";

/** Sin caracteres de control: un `\u0000` pasaría Zod y Postgres lo rechazaría con un 500 (H6). */
export const NombreEspacio = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^\p{Cc}]*$/u);

/** F5-03 reemplaza esto por `z.enum([...])` con las claves de la semilla corta (S8). */
export const SeedKey = z.string().max(0);

export const CrearEspacio = z.strictObject({
  name: NombreEspacio,
  seedCategories: z.array(SeedKey).max(0),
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
