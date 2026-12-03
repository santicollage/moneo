/**
 * Clave de unicidad de un nombre (M-9, RN-22): `lower(btrim(name))`, calculada AQUÍ y no en la base.
 * La base la verifica con el CHECK `*_name_key_normalized` y la hace única con `(space_id, name_key)`
 * en categorías y `(category_id, name_key)` en subcategorías, archivadas incluidas.
 *
 * El nombre que se guarda es el recortado por el contrato (`z.string().trim()`); aquí se recorta de nuevo
 * para que la función sea correcta por sí sola. `toLowerCase` de JS y `lower()` de Postgres coinciden en
 * las letras del español (verificado en staging, caso 2 de F5-03).
 */
export function claveNombre(nombre: string): string {
  return nombre.trim().toLowerCase();
}
