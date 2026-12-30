// Textos del Plan (F6-04a). Los que están entre comillas en `casos.md` son literales: no se cambian.
export const TEXTO_NO_CARGO = "No pudimos cargar el plan."; // c5
export const TEXTO_REVISA_CONEXION = "Revisa tu conexión e intenta de nuevo."; // c5
export const TEXTO_FUERA_DE_RANGO = "Ese mes está fuera del rango permitido. Elige otro.";
export const TEXTO_TODO_ASIGNADO = "✓ Todo asignado"; // c8
export const TEXTO_ASIGNALOS = "Asígnalos a una categoría"; // c7
export const textoDeMas = (monto: string) => `⊘ Asignaste ${monto} más de lo que tienes`; // c9
export const TEXTO_DESLIZA = "Desliza para ver más ↓"; // c19
export const textoDescuadre = (monto: string) =>
  `⊘ Las cuentas y el plan no cuadran por ${monto}. Es un error de Moneo, no tuyo. Repórtalo.`; // c12
export const textoMesPasado = (mes: string, siguiente: string) =>
  `Estás viendo ${mes}. Los cambios aquí se arrastran a ${siguiente}.`; // c27
