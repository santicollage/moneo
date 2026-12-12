/**
 * F5-07a · c15 · La guardia de la matriz contra staging (D1). Con un `STAGING_ORIGIN` que no es EXACTAMENTE el de staging, el
 * script termina antes de cualquier `fetch`: aquí se comprueba con un `fetch` espía. Corre en `unit` (sin red).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crearCliente } from "./_cliente";
import { exigirStaging, ORIGEN_STAGING } from "./_guardia";

const PRODUCCION = "https://moneo.vercel.app";

let espia: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  espia = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => Promise.resolve(new Response("{}", { status: 200 })));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const PROHIBIDOS: ReadonlyArray<readonly [string, string]> = [
  ["la URL de producción", PRODUCCION],
  ["la URL de producción con barra final", `${PRODUCCION}/`],
  ["la URL de producción en mayúsculas", PRODUCCION.toUpperCase()],
  ["localhost", "http://localhost:3000"],
  ["otra URL de staging con una ruta añadida", `${ORIGEN_STAGING}/api/v1/health`],
  ["staging con barra final", `${ORIGEN_STAGING}/`],
  ["staging por http", ORIGEN_STAGING.replace("https://", "http://")],
  ["un host que solo empieza igual", `${ORIGEN_STAGING}.otro.example`],
  ["una cadena vacía", ""],
];

describe("c15 [guardia] el script termina antes de cualquier fetch", () => {
  it.each(PROHIBIDOS)("%s → lanza y no hace ninguna petición", (_nombre, origen) => {
    expect(() => crearCliente({ STAGING_ORIGIN: origen })).toThrow(/Guardia de staging/);
    expect(() => exigirStaging({ STAGING_ORIGIN: origen })).toThrow(/Guardia de staging/);
    expect(espia).not.toHaveBeenCalled();
  });

  it("sin STAGING_ORIGIN → lanza y no hace ninguna petición", () => {
    expect(() => crearCliente({})).toThrow(/Guardia de staging/);
    expect(espia).not.toHaveBeenCalled();
  });

  it("producción se rechaza con motivo explícito, aunque alguien cambie la constante del origen esperado", () => {
    for (const origen of [PRODUCCION, `${PRODUCCION}/`, PRODUCCION.toUpperCase()]) {
      expect(() => exigirStaging({ STAGING_ORIGIN: origen }, origen)).toThrow(/producci/i);
    }
    expect(espia).not.toHaveBeenCalled();
  });

  it("el origen exacto de staging pasa, y crear el cliente tampoco hace peticiones", () => {
    expect(exigirStaging({ STAGING_ORIGIN: ORIGEN_STAGING })).toBe(ORIGEN_STAGING);
    crearCliente({ STAGING_ORIGIN: ORIGEN_STAGING });
    expect(espia).not.toHaveBeenCalled();
  });

  it("control: el espía sí ve un fetch del cliente válido (si no, las pruebas de arriba no probarían nada)", async () => {
    const cliente = crearCliente({ STAGING_ORIGIN: ORIGEN_STAGING });
    await cliente.llamar("/api/v1/health");
    expect(espia).toHaveBeenCalledTimes(1);
  });

  it("el mensaje de error no repite lo que había en la variable", () => {
    const raro = "https://usuario:clave-larga@moneo.example";
    let mensaje = "";
    try {
      exigirStaging({ STAGING_ORIGIN: raro });
    } catch (e) {
      mensaje = e instanceof Error ? e.message : "";
    }
    expect(mensaje).not.toBe("");
    expect(mensaje).not.toContain("clave-larga");
    expect(mensaje).not.toContain("usuario");
  });
});
