/**
 * F5-07a · Las piezas puras de la matriz contra staging (sin red). Si una de estas mintiera, un 401 o un 404 «bueno» de staging
 * no probaría nada: la cookie manipulada estaría mal armada, o la comparación aceptaría cualquier cuerpo.
 */
import { describe, expect, it } from "vitest";
import { RUTAS, type IdRuta } from "../../src/contracts/shared/routes";
import { leerTokens } from "../../src/server/shared/auth/cookie-sesion";
import { CUERPO_404, cuerpoProblema } from "../../src/server/shared/http/problem";
import {
  cabeceraCookie,
  esClavePublicable,
  esDenegadoExacto,
  expandir,
  mismaRespuesta,
  Recolector,
  SesionStaging,
  sinRequestId,
  type Respuesta,
} from "./_cliente";
import type { EstadoRecursosY } from "./_mundo";
import { debeRefrescar } from "../../src/server/shared/auth/refresco";
import { cuerpoValidoSobreY, parametrosDeRecurso } from "./_rutas";
import { conFirmaAlterada, cookieFalsaVencida, cookieSoloConAcceso, sinAlgoritmo } from "./_jwt";

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const JWT = `${b64({ alg: "ES256", typ: "JWT" })}.${b64({ sub: "x", exp: 1 })}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;

const resp = (status: number, texto: string, requestId: string | null = "r-1"): Respuesta => ({
  status,
  headers: new Headers(),
  texto,
  requestId,
  code: null,
  json: () => undefined,
});

describe("_jwt: cookie y manipulaciones (c11)", () => {
  it("la cookie reconstruida se lee con `leerTokens` y devuelve el mismo token de acceso, sin refresh", async () => {
    const cookie = cookieSoloConAcceso(JWT);
    const t = await leerTokens([...cookie].map(([name, value]) => ({ name, value })));
    expect(t).toEqual({ tokenAcceso: JWT, tokenRefresco: undefined });
  });

  it("cambia solo el último carácter de la firma, y el cambio es en un bit que sí cuenta", () => {
    const alterado = conFirmaAlterada(JWT);
    expect(alterado).not.toBe(JWT);
    expect(alterado.slice(0, -1)).toBe(JWT.slice(0, -1));
    // 'A' (índice 0) pasa a 'g' (índice 32): cambia el bit más alto.
    expect(alterado.at(-1)).toBe("g");
  });

  it("alg:none lleva los mismos claims, el encabezado none y la firma vacía", () => {
    const sin = sinAlgoritmo(JWT);
    const [h, p, s] = sin.split(".");
    expect(JSON.parse(Buffer.from(h ?? "", "base64url").toString())).toEqual({
      alg: "none",
      typ: "JWT",
    });
    expect(p).toBe(JWT.split(".")[1]);
    expect(s).toBe("");
  });

  it("un JWT que no tiene tres partes lanza", () => {
    expect(() => conFirmaAlterada("a.b")).toThrow();
    expect(() => sinAlgoritmo("a")).toThrow();
  });
});

describe("_cliente: la cookie de sesión con todos sus trozos", () => {
  it("guarda los trozos, ignora otras cookies y manda todo en orden", () => {
    const s = new SesionStaging("Pr");
    s.aplicar([
      "moneo-sesion.1=BBB; Path=/; HttpOnly",
      "moneo-sesion.0=AAA; Path=/; HttpOnly; SameSite=lax",
      "otra=zzz; Path=/",
    ]);
    expect(cabeceraCookie(s.cookies)).toBe("moneo-sesion.0=AAA; moneo-sesion.1=BBB");
  });

  it("un valor vacío o Max-Age=0 borra el trozo", () => {
    const s = new SesionStaging("Pr");
    s.aplicar(["moneo-sesion.0=AAA; Path=/", "moneo-sesion.1=BBB; Path=/"]);
    s.aplicar(["moneo-sesion.0=; Path=/; Max-Age=0", "moneo-sesion.1=X; Max-Age=0"]);
    expect(s.cookies.size).toBe(0);
  });

  it("`copia` no se altera con las respuestas siguientes", () => {
    const s = new SesionStaging("Pr");
    s.aplicar(["moneo-sesion=AAA; Path=/"]);
    const copia = s.copia();
    s.aplicar(["moneo-sesion=; Max-Age=0"]);
    expect(copia.get("moneo-sesion")).toBe("AAA");
  });
});

describe("_cliente: comparar respuestas", () => {
  it("el 404 se compara byte a byte con CUERPO_404 y con el estado", () => {
    expect(esDenegadoExacto(resp(404, CUERPO_404), 404)).toBe(true);
    expect(
      esDenegadoExacto(resp(404, CUERPO_404.replace("No encontrado", "No encontrada")), 404),
    ).toBe(false);
    expect(esDenegadoExacto(resp(403, CUERPO_404), 404)).toBe(false);
  });

  it("un 401, 403 o 409 exige el cuerpo del código que toca, con el requestId de la cabecera", () => {
    const cuerpo = (codigo: Parameters<typeof cuerpoProblema>[0]) => cuerpoProblema(codigo, "r-1");
    expect(esDenegadoExacto(resp(401, cuerpo("unauthenticated")), 401)).toBe(true);
    expect(esDenegadoExacto(resp(403, cuerpo("forbidden")), 403)).toBe(true);
    expect(esDenegadoExacto(resp(409, cuerpo("already_in_space")), 409)).toBe(true);
    // Otro código con el mismo estado no vale.
    expect(esDenegadoExacto(resp(409, cuerpo("already_member")), 409)).toBe(false);
    expect(esDenegadoExacto(resp(403, cuerpo("origin_mismatch")), 403)).toBe(false);
    // El requestId del cuerpo tiene que ser el de la cabecera.
    expect(esDenegadoExacto(resp(401, cuerpo("unauthenticated"), "otro"), 401)).toBe(false);
    expect(esDenegadoExacto(resp(401, cuerpo("unauthenticated"), null), 401)).toBe(false);
  });

  it("dos respuestas son la misma si difieren solo en el requestId, y no si difiere el estado o el cuerpo", () => {
    const a = resp(422, cuerpoProblema("invalid_reference", "r-1"));
    expect(mismaRespuesta(a, resp(422, cuerpoProblema("invalid_reference", "r-2")))).toBe(true);
    expect(mismaRespuesta(a, resp(409, cuerpoProblema("invalid_reference", "r-1")))).toBe(false);
    expect(mismaRespuesta(a, resp(422, cuerpoProblema("invalid_request", "r-1")))).toBe(false);
  });

  it("`sinRequestId` solo quita esa clave y deja pasar lo que no es JSON", () => {
    expect(sinRequestId('{"a":1,"requestId":"x"}')).toBe('{"a":1}');
    expect(sinRequestId("no es json")).toBe("no es json");
  });

  it("el recolector junta los fallos y lanza todos juntos", () => {
    const r = new Recolector();
    r.comprobar(true, "no");
    r.comprobar(false, "uno");
    r.agregar("dos");
    expect(() => r.lanzar("t")).toThrow(/2 fallo\(s\)[\s\S]*uno[\s\S]*dos/);
    expect(() => new Recolector().lanzar("t")).not.toThrow();
  });
});

describe("_cliente: utilidades", () => {
  it("expande los parámetros de la ruta y falla si falta uno", () => {
    expect(expandir("/a/:x/b/:y", { x: "1", y: "2" })).toBe("/a/1/b/2");
    expect(() => expandir("/a/:x", {})).toThrow(/x/);
  });

  it("solo una clave publicable pasa; la secreta y un JWT de service_role no", () => {
    const jwt = (rol: string) => `${b64({ alg: "HS256" })}.${b64({ role: rol })}.firma`;
    expect(esClavePublicable("sb_publishable_abc")).toBe(true);
    expect(esClavePublicable(jwt("anon"))).toBe(true);
    expect(esClavePublicable("sb_secret_abc")).toBe(false);
    expect(esClavePublicable(jwt("service_role"))).toBe(false);
    expect(esClavePublicable("cualquier cosa")).toBe(false);
  });
});

describe("_rutas: el cuerpo válido sobre un recurso de Y (caso 6)", () => {
  const y: EstadoRecursosY = {
    versionCuenta: 7,
    saldoCuenta: "-1.00",
    versionMovimiento: 8,
    versionCategoria: 9,
    versionSubcategoria: 10,
    versionCelda: null,
  };
  const ESCRITURAS = Object.values(RUTAS).filter(
    (d) => d.method !== "GET" && parametrosDeRecurso(d).length > 0,
  );

  it("son las 16 escrituras con un id de recurso", () => {
    expect(ESCRITURAS.map((d) => d.id)).toEqual([
      "E-15",
      "E-21",
      "E-22",
      "E-23",
      "E-24",
      "E-25",
      "E-30",
      "E-31",
      "E-34",
      "E-35",
      "E-36",
      "E-37",
      "E-38",
      "E-39",
      "E-40",
      "E-42",
    ]);
  });

  it.each(ESCRITURAS.map((d) => [d.id, d] as const))(
    "%s: el cuerpo pasa el esquema de la ruta (la escritura entraría de verdad)",
    (_id, def) => {
      const esquema = (def as { input: { safeParse: (v: unknown) => { success: boolean } } }).input;
      expect(esquema.safeParse(cuerpoValidoSobreY(def, y)).success).toBe(true);
    },
  );

  it("lleva la version y el saldo reales de Y, no los del example", () => {
    const de = (id: IdRuta) => cuerpoValidoSobreY(RUTAS[id], y) as Record<string, unknown>;
    expect(de("E-21").version).toBe(7);
    expect(de("E-24").version).toBe(7);
    expect(de("E-25").expectedBalance).toBe("-1.00");
    expect(de("E-30").version).toBe(8);
    expect(de("E-35").version).toBe(9);
    expect(de("E-40").version).toBe(10);
    expect(de("E-42").version).toBeNull();
    expect(de("E-15")).toEqual({});
  });
});

describe("_rutas: el cuerpo válido sobre Y no lleva ids de otros recursos (pasada 3)", () => {
  const y: EstadoRecursosY = {
    versionCuenta: 7,
    saldoCuenta: "-1.00",
    versionMovimiento: 8,
    versionCategoria: 9,
    versionSubcategoria: 10,
    versionCelda: 11,
  };
  const ESCRITURAS = Object.values(RUTAS).filter(
    (d) => d.method !== "GET" && parametrosDeRecurso(d).length > 0,
  );

  it.each(ESCRITURAS.map((d) => [d.id, d] as const))(
    "%s: el cuerpo no trae ningún UUID (un id del example fijo podría dar otro 404 por referencia)",
    (_id, def) => {
      const texto = JSON.stringify(cuerpoValidoSobreY(def, y));
      expect(texto).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    },
  );

  it("las rutas que llevan version la ponen real (E-22, E-23, E-31, E-36, E-38, E-39 incluidas) y E-37 no la lleva", () => {
    const de = (id: IdRuta) => cuerpoValidoSobreY(RUTAS[id], y) as Record<string, unknown>;
    for (const id of ["E-22", "E-23"] as const) expect(de(id).version).toBe(7);
    expect(de("E-31").version).toBe(8);
    for (const id of ["E-34", "E-36"] as const) expect(de(id).version).toBe(9);
    for (const id of ["E-38", "E-39"] as const) expect(de(id).version).toBe(10);
    expect(de("E-42").version).toBe(11);
    expect("version" in de("E-37")).toBe(false);
  });

  it("todas las escrituras con recurso, salvo E-15, tienen `input` (el cast de arriba no lanza)", () => {
    for (const d of ESCRITURAS.filter((x) => x.id !== "E-15")) expect("input" in d).toBe(true);
  });
});

/**
 * F5-07d2 · caso 16 (invierte la 4b de F5-07d1). Un sustituto suelto en un texto libre ya no pasa la validación: los
 * esquemas lo rechazan (400) y nada llega a la base. Se comprueba contra los esquemas; nunca contra staging.
 */
describe("F5-07d2 [16] un sustituto suelto en un texto libre se rechaza", () => {
  const TEXTOS_LIBRES = ["name", "displayName", "note"];
  const conTextoLibre = Object.values(RUTAS).flatMap((def) => {
    const cuerpo = (def.example as { body?: Record<string, unknown> }).body;
    if (cuerpo === undefined || !("input" in def)) return [];
    return TEXTOS_LIBRES.filter((campo) => typeof cuerpo[campo] === "string").map((campo) => ({
      id: def.id,
      campo,
      def,
      cuerpo,
    }));
  });

  it("no vacuidad: hay textos libres en varias escrituras, y E-04 (nombre) entre ellas", () => {
    expect(conTextoLibre.length).toBeGreaterThanOrEqual(6);
    expect(conTextoLibre.some((c) => c.id === "E-04" && c.campo === "displayName")).toBe(true);
  });

  it.each(conTextoLibre.map((c) => [c.id, c.campo, c] as const))(
    "%s · %s: con un sustituto suelto el esquema lo rechaza",
    (_id, campo, c) => {
      const esquema = (
        c.def as unknown as { input: { safeParse: (v: unknown) => { success: boolean } } }
      ).input;
      // Control: el cuerpo de ejemplo es válido, así que el rechazo de abajo se debe al sustituto y no a otra cosa.
      expect(esquema.safeParse(c.cuerpo).success, "el ejemplo debe ser válido").toBe(true);
      expect(esquema.safeParse({ ...c.cuerpo, [campo]: "a\ud800b" }).success).toBe(false);
      expect(esquema.safeParse({ ...c.cuerpo, [campo]: "a\u0000b" }).success).toBe(false);
      expect(esquema.safeParse({ ...c.cuerpo, [campo]: "Niño 😀" }).success).toBe(true);
    },
  );
});

/** F5-07d1 · control de c4: el 400 del `\u0000` en staging viene del NUL y de nada más (el mismo cuerpo sin NUL es válido). */
describe("F5-07d1 [c4 control] los cuerpos con `\u0000` solo se distinguen de los válidos por el NUL", () => {
  const casos = [
    ["E-20", "name"],
    ["E-33", "name"],
    ["E-29", "note"],
  ] as const;
  it.each(casos)("%s · %s", (id, campo) => {
    const ejemplo = (RUTAS[id].example as { body: Record<string, unknown> }).body;
    const esquema = (
      RUTAS[id] as unknown as { input: { safeParse: (v: unknown) => { success: boolean } } }
    ).input;
    expect(
      esquema.safeParse({ ...ejemplo, [campo]: "ab" }).success,
      "sin NUL debe ser válido",
    ).toBe(true);
    expect(
      esquema.safeParse({ ...ejemplo, [campo]: "a\u0000b" }).success,
      "con NUL debe fallar",
    ).toBe(false);
  });
});

/** F5-07d2 · caso 28: la cookie falsa es de verdad una de las que el proxy intenta refrescar (si no, el 401 no probaría nada). */
describe("F5-07d2 [c28] la cookie falsa vencida", () => {
  it("se lee como sesión, trae refresh token y el proxy decidiría refrescarla; no es verificable", async () => {
    const ahora = Math.floor(Date.now() / 1000);
    const jarra = cookieFalsaVencida(ahora);
    const tokens = await leerTokens([...jarra].map(([name, value]) => ({ name, value })));
    expect(tokens?.tokenRefresco).toMatch(/^r-/);
    expect(debeRefrescar(tokens?.tokenAcceso ?? "", ahora)).toBe(true);
    const [h, , firma] = (tokens?.tokenAcceso ?? "").split(".");
    expect(JSON.parse(Buffer.from(h ?? "", "base64url").toString())).toMatchObject({
      alg: "ES256",
    });
    expect(Buffer.from(firma ?? "", "base64url")).toHaveLength(64);
    expect(cookieFalsaVencida(ahora).get("moneo-sesion")).not.toBe(jarra.get("moneo-sesion"));
  });
});
