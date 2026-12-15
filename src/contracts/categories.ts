/**
 * Contratos de categorías y subcategorías (ADR-007, `12-diseno-api.md` §2.5, F5-03).
 *
 * - Entradas `strictObject`: un campo desconocido (`archived`, `spaceId`, `version` en crear…) → 400.
 * - Nombre (categoría y subcategoría): se recorta ANTES de validar, 1 a 40 caracteres y sin caracteres de
 *   control (mismo patrón que `NombreEspacio`: un `\u0000` pasaría Zod y Postgres lo rechazaría con un 500).
 * - Los grupos son un enum fijo: no hay forma de crear ni modificar grupos (UC-18).
 * - Salida: `version` y `archived` siempre; la categoría lleva sus subcategorías (activas y archivadas).
 */
import { z } from "zod";
import { Dinero, SoloVersion, Version } from "./accounts";
import { SIN_CONTROL } from "./shared/texto";

export const NombreCategoria = z.string().trim().min(1).max(40).regex(SIN_CONTROL);

export const Grupo = z.enum(["needs", "wants", "savings", "investment"]);

export const Subcategoria = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  archived: z.boolean(),
  version: z.int(),
});
export type SalidaSubcategoria = z.output<typeof Subcategoria>;

export const Categoria = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  group: Grupo,
  archived: z.boolean(),
  version: z.int(),
  subcategories: z.array(Subcategoria),
});
export type SalidaCategoria = z.output<typeof Categoria>;

export const ListaCategorias = z.strictObject({ categories: z.array(Categoria) });
export type SalidaListaCategorias = z.output<typeof ListaCategorias>;

/** E-35: la categoría archivada y lo que volvió a Por asignar. */
export const CategoriaArchivada = Categoria.extend({ returnedToUnassigned: Dinero });
export type SalidaCategoriaArchivada = z.output<typeof CategoriaArchivada>;

/** E-33. */
export const CrearCategoria = z.strictObject({ name: NombreCategoria, group: Grupo });
export type EntradaCrearCategoria = z.output<typeof CrearCategoria>;

/** E-34. Sin al menos un campo no hay nada que cambiar (400). */
export const EditarCategoria = z
  .strictObject({
    name: NombreCategoria.optional(),
    group: Grupo.optional(),
    version: Version,
  })
  .refine((v) => v.name !== undefined || v.group !== undefined, { error: "empty_patch" });
export type EntradaEditarCategoria = z.output<typeof EditarCategoria>;

/** E-37. */
export const CrearSubcategoria = z.strictObject({ name: NombreCategoria });
export type EntradaCrearSubcategoria = z.output<typeof CrearSubcategoria>;

/** E-38. */
export const RenombrarSubcategoria = z.strictObject({ name: NombreCategoria, version: Version });
export type EntradaRenombrarSubcategoria = z.output<typeof RenombrarSubcategoria>;

/** E-35, E-36, E-39 y E-40. */
export { SoloVersion };
