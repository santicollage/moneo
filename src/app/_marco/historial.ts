export type Historial = { rutas: string[]; actual: number };
export const historialVacio = (): Historial => ({ rutas: [], actual: -1 });
export const alCambiarRuta: (h: Historial, arg: string) => Historial = (h) => h;
export const alVolverDelNavegador: (h: Historial, arg: string) => Historial = (h) => h;
export const puedeVolver: (arg: Historial) => boolean = () => true;
