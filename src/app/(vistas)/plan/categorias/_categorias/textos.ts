// Textos de Categorías (F6-02c). Los que están entre comillas en `casos.md` son literales: no se cambian.
// Los de `name_taken`, `negative_available` y `amount_out_of_range` viven aquí y no en `_cliente/textos.ts` (D9).
export const TEXTO_NO_EXISTE = "Esta categoría no existe."; // c18
export const TEXTO_CAMBIO_AJENO = "Alguien cambió esta categoría. Revisa y vuelve a intentarlo."; // c22
export const TEXTO_NO_SABEMOS_SI_SE_CREO =
  "No sabemos si se creó. Revisa la lista antes de crearla otra vez."; // c15, c36
export const TEXTO_SIN_CAMBIOS = "No hay cambios para guardar."; // c19
export const TEXTO_GUARDADO = "Cambios guardados."; // c20
export const TEXTO_CATEGORIA_CREADA = "Categoría creada."; // c11
export const TEXTO_SUBCATEGORIA_CREADA = "Subcategoría creada."; // c32
export const TEXTO_CATEGORIA_ARCHIVADA = "Categoría archivada."; // c26
export const TEXTO_CATEGORIA_DESARCHIVADA = "Categoría desarchivada."; // c14, c30
export const TEXTO_SUBCATEGORIA_DESARCHIVADA = "Subcategoría desarchivada."; // c33
export const TEXTO_SOBREGIRO =
  "Tiene sobregiro: se gastó más de lo asignado. Cúbrelo en el Plan y vuelve a intentarlo."; // c27
export const TEXTO_ARCHIVAR_FUERA_DE_RANGO =
  "No se puede archivar por los movimientos de esta categoría. Revisa (corrige o anula) sus movimientos."; // c28
export const TEXTO_CAMBIAR_GRUPO = "Cambiar de grupo mueve también su historial."; // c17
export const TEXTO_ARCHIVAR_DIALOGO =
  "Lo que tenga disponible vuelve a Por asignar. Si la desarchivas, no regresa. Ya no aparecerá al registrar ni al asignar."; // c25
export const TEXTO_SIN_CATEGORIAS = "Sin categorías en este grupo."; // c3
export const TEXTO_NO_SE_PUDO_CARGAR = "No pudimos cargar las categorías."; // c8

export const TEXTO_NOMBRE_TOMADO = {
  categoria: "Ya existe una categoría con ese nombre.", // c13, c21
  subcategoria: "Ya existe una subcategoría con ese nombre.", // c33
} as const;
/** «Ya existe «Gatos», archivada.» (c14, c33). */
export const textoYaExisteArchivada = (nombre: string) => `Ya existe «${nombre}», archivada.`;
/** Al editar (c21): el mismo aviso más lo que se puede hacer. */
export const textoYaExisteArchivadaAlEditar = (nombre: string) =>
  `Ya existe «${nombre}», archivada. Desarchívala desde la lista o usa otro nombre.`;
export const textoBotonDesarchivar = (nombre: string) => `Desarchivar «${nombre}»`; // c14, c33
export const textoTituloArchivar = (nombre: string) => `¿Archivar «${nombre}»?`; // c25
