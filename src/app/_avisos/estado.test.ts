// F6-03a · casos 35, 36, 43 y 47 a 50 (U): quién ve qué aviso y qué dice /entrar.
import { describe, expect, it } from "vitest";
import {
  avisosVisibles,
  ESTADO_INICIAL,
  reducirAvisos,
  TEXTO_ENTRAR,
  type AccionAvisos,
  type Aviso,
} from "./estado";

const ANA = "ana";
const BETO = "beto";
const aviso = (clave: string, parcial: Partial<Aviso> = {}): Aviso => ({
  clave,
  perfilId: ANA,
  texto: `texto ${clave}`,
  estado: "normal",
  fijo: false,
  ...parcial,
});
const DUDA = aviso("k1", { texto: "duda", estado: "duda", fijo: true });
const correr = (...acciones: AccionAvisos[]) => acciones.reduce(reducirAvisos, ESTADO_INICIAL);

describe("c36 el aviso es de quien lo generó", () => {
  it("c36 otra persona en la misma pestaña no lo ve; sin persona, nadie", () => {
    const e = correr({ tipo: "resuelto", clave: "k1", aviso: aviso("k1") });
    expect(avisosVisibles(e, ANA)).toHaveLength(1);
    expect(avisosVisibles(e, BETO)).toEqual([]);
    expect(avisosVisibles(e, undefined)).toEqual([]);
  });
  it("c36 salir lo borra todo", () => {
    const e = correr(
      { tipo: "declarar", clave: "k2", pendiente: "duda" },
      { tipo: "resuelto", clave: "k1", aviso: aviso("k1") },
      { tipo: "salio" },
    );
    expect(e).toEqual(ESTADO_INICIAL);
  });
  it("c35 «Cerrar aviso» quita ese y deja los demás", () => {
    const e = correr(
      { tipo: "resuelto", clave: "k1", aviso: DUDA },
      { tipo: "resuelto", clave: "k2", aviso: aviso("k2") },
      { tipo: "cerrar", clave: "k2" },
    );
    expect(e.avisos).toEqual([DUDA]);
  });
});

describe("c43 salir con el envío en vuelo o en duda", () => {
  it("c43 deja el aviso de duda", () => {
    for (const enVuelo of [true, false]) {
      const e = correr(
        { tipo: "declarar", clave: "k1", pendiente: "duda" },
        { tipo: "abandonar", clave: "k1", aviso: DUDA, enVuelo },
      );
      expect(e.avisos).toEqual([DUDA]);
    }
  });
  it("c43 si el envío termina bien después, queda solo el de guardado", () => {
    const guardado = aviso("k1");
    const e = correr(
      { tipo: "declarar", clave: "k1", pendiente: "duda" },
      { tipo: "abandonar", clave: "k1", aviso: DUDA, enVuelo: true },
      { tipo: "resuelto", clave: "k1", aviso: guardado },
    );
    expect(e.avisos).toEqual([guardado]);
    expect(e.pendientes).toEqual({});
  });
  it("c43 guardar otro movimiento no calla la duda del anterior", () => {
    const e = correr(
      { tipo: "declarar", clave: "k1", pendiente: "duda" },
      { tipo: "abandonar", clave: "k1", aviso: DUDA, enVuelo: false },
      { tipo: "resuelto", clave: "k2", aviso: aviso("k2") },
    );
    expect(e.avisos.map((a) => a.clave)).toEqual(["k1", "k2"]);
  });
  it("salir sin haber enviado no deja aviso ni pendiente", () => {
    const e = correr(
      { tipo: "declarar", clave: "k1", pendiente: "sin_enviar" },
      { tipo: "abandonar", clave: "k1", aviso: DUDA, enVuelo: false },
    );
    expect(e).toEqual(ESTADO_INICIAL);
  });
});

describe("c47 a c50 lo que dice /entrar", () => {
  const PERDIDA: AccionAvisos = { tipo: "sesion_perdida" };
  it("c49 un 401 ajeno con algo sin enviar: no se guardó; con el formulario vacío, nada", () => {
    expect(correr({ tipo: "declarar", clave: "k1", pendiente: "sin_enviar" }, PERDIDA).entrar).toBe(
      "no_guardado",
    );
    expect(correr(PERDIDA).entrar).toBeNull();
    expect(
      correr(
        { tipo: "declarar", clave: "k1", pendiente: "sin_enviar" },
        { tipo: "declarar", clave: "k1", pendiente: "nada" },
        PERDIDA,
      ).entrar,
    ).toBeNull();
  });
  it("un 401 ajeno con un envío en vuelo o en duda: no se sabe; un segundo 401 no lo cambia", () => {
    const e = correr({ tipo: "declarar", clave: "k1", pendiente: "duda" }, PERDIDA, PERDIDA);
    expect(e.entrar).toBe("duda");
  });
  it("c50 perder la sesión desmonta el formulario y eso no deja un aviso con montos", () => {
    const e = correr({ tipo: "declarar", clave: "k1", pendiente: "duda" }, PERDIDA, {
      tipo: "abandonar",
      clave: "k1",
      aviso: DUDA,
      enVuelo: true,
    });
    expect(e.avisos).toEqual([]);
    expect(e.entrar).toBe("duda");
  });
  it("c47 y c48 el 401 propio de E-29 manda sobre lo que se dedujo", () => {
    const antes: AccionAvisos[] = [{ tipo: "declarar", clave: "k1", pendiente: "duda" }, PERDIDA];
    expect(correr(...antes, { tipo: "sesion_propia", clave: "k1", duda: false }).entrar).toBe(
      "no_guardado",
    );
    expect(correr(...antes, { tipo: "sesion_propia", clave: "k1", duda: true }).entrar).toBe(
      "duda",
    );
  });
  it("c47 si ya había salido del formulario, el 401 propio reemplaza su aviso de duda", () => {
    const e = correr(
      { tipo: "declarar", clave: "k1", pendiente: "duda" },
      { tipo: "abandonar", clave: "k1", aviso: DUDA, enVuelo: true },
      PERDIDA,
      { tipo: "sesion_propia", clave: "k1", duda: false },
    );
    expect(e.avisos).toEqual([]);
    expect(e.entrar).toBe("no_guardado");
  });
  it("si E-29 termina bien después de perder la sesión, /entrar deja de decir que no se sabe", () => {
    const e = correr({ tipo: "declarar", clave: "k1", pendiente: "duda" }, PERDIDA, {
      tipo: "resuelto",
      clave: "k1",
      aviso: aviso("k1"),
    });
    expect(e.entrar).toBeNull();
    expect(e.avisos).toHaveLength(1);
  });
  it("si E-29 termina en duda después de perder la sesión, /entrar lo sigue diciendo y no hay montos", () => {
    const e = correr({ tipo: "declarar", clave: "k1", pendiente: "duda" }, PERDIDA, {
      tipo: "quedo_en_duda",
      clave: "k1",
      aviso: DUDA,
    });
    expect(e.entrar).toBe("duda");
    expect(e.avisos).toEqual([]);
  });
  it("si salió y luego quedó en duda, su aviso sigue y ya no hay nada pendiente", () => {
    const e = correr(
      { tipo: "declarar", clave: "k1", pendiente: "duda" },
      { tipo: "abandonar", clave: "k1", aviso: DUDA, enVuelo: true },
      { tipo: "quedo_en_duda", clave: "k1", aviso: DUDA },
    );
    expect(e.avisos).toEqual([DUDA]);
    expect(e.pendientes).toEqual({});
  });
  it("c43 un aviso que ya estaba no se borra solo al terminar en duda, ni antes ni después de entrar", () => {
    for (const entro of [[], [{ tipo: "entro" }]] as AccionAvisos[][]) {
      const e = correr(
        { tipo: "declarar", clave: "k1", pendiente: "duda" },
        { tipo: "abandonar", clave: "k1", aviso: DUDA, enVuelo: true },
        PERDIDA,
        ...entro,
        { tipo: "quedo_en_duda", clave: "k1", aviso: DUDA },
      );
      expect(e.avisos).toEqual([DUDA]);
      expect(e.entrar).toBe(entro.length === 0 ? "duda" : null);
      expect(e.perdidas).toEqual([]);
    }
  });
  it("c48 con dos formularios, saber de uno no calla la duda del otro", () => {
    const enVuelo = (clave: string): AccionAvisos[] => [
      { tipo: "declarar", clave, pendiente: "duda" },
      { tipo: "abandonar", clave, aviso: aviso(clave), enVuelo: true },
    ];
    const dos = [...enVuelo("k1"), ...enVuelo("k2"), PERDIDA];
    // El 401 propio de k2 dice «no se guardó», pero de k1 no se sabe.
    const propia: AccionAvisos = { tipo: "sesion_propia", clave: "k2", duda: false };
    expect(correr(...dos, propia).entrar).toBe("duda");
    expect(correr(...enVuelo("k1"), ...enVuelo("k2"), propia, PERDIDA).entrar).toBe("duda");
    const k1: AccionAvisos = { tipo: "resuelto", clave: "k1", aviso: aviso("k1") };
    expect(correr(...dos, propia, k1).entrar).toBe("no_guardado");
    expect(correr(...dos, k1).entrar).toBe("duda");
    // k2 terminó sin que se sepa: que k1 se resuelva después no lo borra.
    expect(
      correr(...dos, { tipo: "quedo_en_duda", clave: "k2", aviso: aviso("k2") }, k1).entrar,
    ).toBe("duda");
    expect(correr(...dos, { ...propia, duda: true }, k1).entrar).toBe("duda");
  });
  it("c49 lo que no se envió se sigue diciendo cuando el otro termina bien", () => {
    const e = correr(
      { tipo: "declarar", clave: "k1", pendiente: "duda" },
      { tipo: "abandonar", clave: "k1", aviso: DUDA, enVuelo: true },
      { tipo: "declarar", clave: "k2", pendiente: "sin_enviar" },
      PERDIDA,
      { tipo: "resuelto", clave: "k1", aviso: aviso("k1") },
    );
    expect(e.entrar).toBe("no_guardado");
  });
  it("c49 una duda vieja ya dicha no se mezcla con la siguiente vez que se pierde la sesión", () => {
    const e = correr(
      { tipo: "declarar", clave: "k1", pendiente: "duda" },
      PERDIDA,
      { tipo: "abandonar", clave: "k1", aviso: DUDA, enVuelo: false },
      { tipo: "entro" },
      { tipo: "declarar", clave: "k2", pendiente: "sin_enviar" },
      PERDIDA,
    );
    expect(e.entrar).toBe("no_guardado");
  });
  it("c43 y c48 el 401 propio con duda no borra el aviso que ya estaba", () => {
    const e = correr(
      { tipo: "declarar", clave: "k1", pendiente: "duda" },
      { tipo: "abandonar", clave: "k1", aviso: DUDA, enVuelo: true },
      PERDIDA,
      { tipo: "sesion_propia", clave: "k1", duda: true },
    );
    expect(e.avisos).toEqual([DUDA]);
    expect(e.entrar).toBe("duda");
  });
  it("c49 si el rechazo llega justo tras perder la sesión, se sabe que no se guardó y no queda nada pendiente", () => {
    const e = correr(
      { tipo: "declarar", clave: "k1", pendiente: "duda" },
      PERDIDA,
      { tipo: "declarar", clave: "k1", pendiente: "sin_enviar" },
      { tipo: "abandonar", clave: "k1", aviso: DUDA, enVuelo: false },
    );
    expect(e.entrar).toBe("no_guardado");
    expect(e.avisos).toEqual([]);
    expect([{ tipo: "entro" } as const, PERDIDA].reduce(reducirAvisos, e).entrar).toBeNull();
  });
  it("c49 perder la sesión y desmontar con el envío en vuelo no deja nada pendiente", () => {
    const duda: AccionAvisos = { tipo: "declarar", clave: "k1", pendiente: "duda" };
    const e = correr(duda, PERDIDA, duda, {
      tipo: "abandonar",
      clave: "k1",
      aviso: DUDA,
      enVuelo: true,
    });
    expect(e.pendientes).toEqual({});
    expect(e.entrar).toBe("duda");
  });
  it("c50 entrar borra el aviso de /entrar", () => {
    const e = correr({ tipo: "declarar", clave: "k1", pendiente: "sin_enviar" }, PERDIDA, {
      tipo: "entro",
    });
    expect(e.entrar).toBeNull();
  });
});

describe("F6-03c c17 /entrar tras un 401 al anular o al comprobar", () => {
  it("c17 el 401 propio de una escritura sobre algo que ya existía deja el texto de «cambio»", () => {
    const e = correr(
      { tipo: "declarar", clave: "a1", pendiente: "cambio" },
      { tipo: "sesion_propia", clave: "a1", duda: false, cambio: true },
    );
    expect(e.entrar).toBe("cambio");
    expect(TEXTO_ENTRAR.cambio).toBe(
      "Tu sesión terminó. Revisa el movimiento: puede que el cambio no se haya guardado.",
    );
    // Nunca lleva montos ni nombres: la clave es la única huella y no se muestra.
    expect(TEXTO_ENTRAR.cambio).not.toMatch(/\$|\d/);
  });
  it("c17 un 401 ajeno con un cambio en vuelo también dice «cambio» (no «no se guardó»)", () => {
    const e = correr(
      { tipo: "declarar", clave: "a1", pendiente: "cambio" },
      { tipo: "sesion_perdida" },
    );
    expect(e.entrar).toBe("cambio");
  });
  it("c17 salir de la pantalla con el cambio en vuelo deja el aviso de que no se sabe", () => {
    const e = correr(
      { tipo: "declarar", clave: "a1", pendiente: "cambio" },
      {
        tipo: "abandonar",
        clave: "a1",
        aviso: aviso("a1", { estado: "duda", fijo: true }),
        enVuelo: true,
      },
    );
    expect(avisosVisibles(e, ANA)).toHaveLength(1);
    expect(e.pendientes).toEqual({ a1: "cambio" });
  });
  it("c17 con un registro en duda, manda el texto de la duda; con uno sin guardar, el de «no se guardó»", () => {
    const conDuda = correr(
      { tipo: "declarar", clave: "k1", pendiente: "duda" },
      { tipo: "declarar", clave: "a1", pendiente: "cambio" },
      { tipo: "sesion_perdida" },
    );
    expect(conDuda.entrar).toBe("duda");
    const sinGuardar = correr(
      { tipo: "declarar", clave: "k1", pendiente: "sin_enviar" },
      { tipo: "declarar", clave: "a1", pendiente: "cambio" },
      { tipo: "sesion_perdida" },
    );
    expect(sinGuardar.entrar).toBe("no_guardado");
    // También si el 401 propio llega después de que el registro ya se había dado por perdido.
    const propio = correr(
      { tipo: "declarar", clave: "k1", pendiente: "duda" },
      { tipo: "sesion_propia", clave: "a1", duda: false, cambio: true },
      { tipo: "sesion_propia", clave: "k1", duda: true },
    );
    expect(propio.entrar).toBe("duda");
  });
  it("c17 al entrar, desaparece y no vuelve a la próxima pérdida de sesión", () => {
    const e = correr(
      { tipo: "sesion_propia", clave: "a1", duda: false, cambio: true },
      { tipo: "entro" },
    );
    expect(e.entrar).toBeNull();
    expect(
      correr(
        { tipo: "sesion_propia", clave: "a1", duda: false, cambio: true },
        { tipo: "entro" },
        { tipo: "sesion_perdida" },
      ).entrar,
    ).toBeNull();
  });
});
