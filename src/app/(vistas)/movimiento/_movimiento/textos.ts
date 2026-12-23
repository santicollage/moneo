// Textos de Registrar movimientos (F6-03a). Los que están entre comillas en `casos.md` son literales: no se cambian.
export const TEXTO_SIN_CUENTAS = "Primero crea una cuenta."; // c19
export const TEXTO_UNA_CUENTA = "Para transferir necesitas dos cuentas."; // c19
export const TEXTO_SIN_CATEGORIAS = "Aún no hay categorías."; // c16
export const TEXTO_SIN_RESULTADOS = "Ninguna categoría se llama así."; // c15
export const TEXTO_NOTA_LARGA = "Usa 140 caracteres o menos."; // c11
export const TEXTO_NOTA_CARACTERES = "La nota tiene caracteres que no se pueden usar.";
export const TEXTO_FECHA_FUTURA = "La fecha no puede ser después de hoy."; // c21
export const TEXTO_FECHA_VIEJA = "La fecha no puede ser antes del 01/01/2000.";
export const TEXTO_FECHA_INVALIDA = "Escribe una fecha válida.";
export const TEXTO_FECHA_RANGO = "La fecha tiene que estar entre la apertura de la cuenta y hoy."; // c38
export const TEXTO_CUENTA_NO = "Esa cuenta ya no está disponible. Elige otra."; // c37
export const TEXTO_CATEGORIA_NO = "Esa categoría ya no está disponible. Elige otra."; // c37
export const TEXTO_SUBCATEGORIA_NO = "Esa subcategoría ya no está disponible. Elige otra."; // c37
export const TEXTO_DUDA =
  "No sabemos si se guardó. Reintentar es seguro: no lo registra dos veces."; // c39
export const TEXTO_ANULADO = "Este movimiento ya se había guardado y después fue anulado."; // c45
export const TEXTO_REUSADA = "El primer intento sí se guardó."; // c44
export const TEXTO_SIN_DETALLE = "Se guardó, pero Moneo se actualizó. Recarga la página."; // c46

export const TEXTO_MONTO = {
  formato: "Escribe un monto válido, por ejemplo 23.500.",
  no_positivo: "Debe ser mayor que cero.",
  muy_grande: "Supera el máximo permitido.",
} as const; // c10

export const textoReusadaCon = (monto: string) => `El primer intento sí se guardó con ${monto}.`; // c44
export const textoAvisoDuda = (monto: string) =>
  `No sabemos si se guardó el movimiento de ${monto}. Búscalo en Movimientos antes de repetirlo.`; // c43 y F6-03b c12
/** Salió del formulario y el servidor rechazó el envío: se sabe que no quedó. */
export const textoNoSeGuardo = (monto: string) => `El movimiento de ${monto} no se guardó.`;

// F6-03c (PR 1): anular un movimiento.
export const TEXTO_ANULO_SIN_DETALLE = "Se anuló, pero Moneo se actualizó. Recarga la página."; // c10
export const TEXTO_NO_SABEMOS_ANULO = "No sabemos si se anuló."; // c15
export const TEXTO_NO_APARECE_ANULADO =
  "No aparece anulado. Puedes intentarlo otra vez: no se anula dos veces."; // c11
export const TEXTO_CAMBIO =
  "Este movimiento cambió. Revisa los datos de ahora y vuelve a intentarlo."; // c11
export const TEXTO_DEFINITIVO = "Es definitivo: para recuperarlo tendrás que registrarlo de nuevo."; // c5
export const textoAvisoAnuloDuda = (monto: string) =>
  `No sabemos si se anuló el movimiento de ${monto}.`; // c16
export const textoNoSeAnulo = (monto: string) => `El movimiento de ${monto} no se anuló.`; // c16

// F6-03c (PR 2): editar un movimiento.
export const TEXTO_TIPO_FIJO =
  "El tipo no se cambia. Si te equivocaste de tipo, anúlalo y regístralo de nuevo."; // c24
export const TEXTO_SIN_CAMBIOS = "No hay cambios para guardar."; // c28
export const TEXTO_YA_NO_EDITABLE = "Este movimiento ya no se puede editar."; // c35
export const TEXTO_NO_APARECEN_GUARDADOS =
  "Los cambios no aparecen guardados. Puedes guardar otra vez: no se aplican dos veces."; // c35
export const TEXTO_CONFLICTO =
  "Este movimiento cambió mientras lo editabas. Estos son los datos de ahora; tus cambios no se guardaron."; // c36
export const TEXTO_NO_SABEMOS_EDITO =
  "No sabemos si se guardaron los cambios. Comprobarlo no cambia nada."; // c40
export const textoAvisoEditoDuda = (monto: string) =>
  `No sabemos si se guardaron los cambios del movimiento de ${monto}.`; // c41
export const textoNoSeEdito = (monto: string) =>
  `Los cambios del movimiento de ${monto} no se guardaron.`; // c41
