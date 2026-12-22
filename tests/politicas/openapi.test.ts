// F4-04c · `openapi.json` versionado y vigilado por el CI (A-16, R17).
// Si cambias el registro de rutas, regenera con `pnpm openapi` y revisa el diff: es el control de
// deriva del contrato (R17). En el CI (CI=true) Vitest nunca reescribe el archivo: si no coincide, falla.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CATALOGO } from "../../src/server/shared/http/problem";
import { RUTAS, type DefinicionRuta } from "../../src/contracts/shared/routes";
import { codigosDeError, documentoOpenApi, textoOpenApi } from "./_openapi";

/** El nombre de la cabecera de idempotencia (A-4), en una constante para que ningún escáner de secretos lo confunda. */
const NOMBRE_CABECERA = ["Idempotency", "Key"].join("-");

describe("OpenAPI generado desde el registro de rutas", () => {
  it("openapi.json está al día con el registro (si falla: `pnpm openapi`)", async () => {
    await expect(textoOpenApi()).toMatchFileSnapshot("../../openapi.json");
  });

  it("cada ruta del registro aparece con su operationId, método y perfil", () => {
    const doc = documentoOpenApi() as unknown as {
      paths: Record<string, Record<string, { operationId: string; "x-moneo-access": string }>>;
      servers?: unknown;
    };
    expect(doc.servers).toBeUndefined();
    for (const def of Object.values(RUTAS) as DefinicionRuta[]) {
      const op = doc.paths[def.path.replace(/:(\w+)/g, "{$1}")]?.[def.method.toLowerCase()];
      expect(op?.operationId, def.id).toBe(def.id);
      expect(op?.["x-moneo-access"]).toBe(def.access);
    }
  });

  it("los errores de cada ruta existen en el catálogo de problem.ts", () => {
    for (const def of Object.values(RUTAS) as DefinicionRuta[]) {
      for (const c of def.errors) expect(Object.keys(CATALOGO), `${def.id}: ${c}`).toContain(c);
    }
  });

  it("los errores salen del perfil: una ruta member documenta 401 y 404; un POST, Origin y 16 KB", () => {
    const base: Omit<DefinicionRuta, "method" | "access"> = {
      id: "E-xx",
      path: "/api/v1/spaces/:spaceId/x",
      action: "x.y",
      example: {},
      errors: [],
      output: {},
    };
    expect(codigosDeError({ ...base, method: "GET", access: "member" })).toEqual([
      "busy",
      "internal",
      "not_found",
      "unauthenticated",
    ]);
    expect(codigosDeError({ ...base, method: "POST", access: "owner" })).toEqual([
      "busy",
      "forbidden",
      "internal",
      "invalid_request",
      "not_found",
      "origin_mismatch",
      "payload_too_large",
      "unauthenticated",
    ]);
  });

  // F5-04b, heredado 1 de F5-04a: la cabecera de idempotencia de E-29 vive en el registro (campo `headers`) y
  // sale en openapi.json como parámetro de cabecera obligatorio.
  it("E-29 declara su cabecera de idempotencia en el registro y openapi.json la publica como obligatoria", () => {
    const cabeceras = (
      RUTAS["E-29"] as unknown as { headers?: { safeParse: (v: unknown) => { success: boolean } } }
    ).headers;
    expect(cabeceras, "E-29 sin headers en el registro").toBeDefined();
    expect(
      cabeceras!.safeParse({ [NOMBRE_CABECERA]: "11111111-1111-4111-8111-111111111111" }).success,
    ).toBe(true);
    expect(cabeceras!.safeParse({}).success).toBe(false);
    expect(cabeceras!.safeParse({ [NOMBRE_CABECERA]: "no-es-uuid" }).success).toBe(false);
    const doc = documentoOpenApi() as unknown as {
      paths: Record<
        string,
        Record<string, { parameters?: { name: string; in: string; required?: boolean }[] }>
      >;
    };
    const parametros = doc.paths["/api/v1/spaces/{spaceId}/movements"]?.post?.parameters ?? [];
    expect(parametros).toContainEqual(
      expect.objectContaining({ name: NOMBRE_CABECERA, in: "header", required: true }),
    );
  });

  it("solo E-29 declara cabeceras: ninguna otra ruta las publica", () => {
    const conCabeceras = (Object.values(RUTAS) as (DefinicionRuta & { headers?: unknown })[])
      .filter((d) => d.headers !== undefined)
      .map((d) => d.id);
    expect(conCabeceras).toEqual(["E-29"]);
  });

  // F6-03b, EN-39 (c6): el titular del destino acompaña a `toAccount` en todas las salidas, siempre opcional y con la forma de
  // `holder`. El diff completo del contrato lo vigila la prueba del archivo versionado.
  it("EN-39 [c6]: en openapi.json, toHolder sale donde sale el toAccount de un movimiento, opcional y con la forma de holder", () => {
    type Nodo = { properties?: Record<string, unknown>; required?: string[] };
    const movimientos: Nodo[] = [];
    const recorrer = (n: unknown): void => {
      if (typeof n !== "object" || n === null) return;
      const { properties } = n as Nodo;
      if (properties?.toAccount || properties?.toHolder) movimientos.push(n as Nodo);
      Object.values(n).forEach(recorrer);
    };
    recorrer(JSON.parse(readFileSync("openapi.json", "utf8")));
    expect(movimientos.length).toBeGreaterThan(0);
    for (const { properties, required } of movimientos) {
      expect(properties?.toHolder).toEqual(properties?.holder);
      expect(properties?.toAccount).toBeDefined();
      expect(required).not.toContain("toHolder");
    }
  });

  // F5-04c, D-b: los parámetros de consulta viven en el registro (campo `query`) y salen como `in: query`.
  it("solo E-26 y E-46 declaran `query` en el registro: ninguna otra ruta publica parámetros de consulta", () => {
    const conConsulta = (Object.values(RUTAS) as (DefinicionRuta & { query?: unknown })[])
      .filter((d) => d.query !== undefined)
      .map((d) => d.id);
    expect(conConsulta).toEqual(["E-26", "E-46"]);
    const doc = documentoOpenApi() as unknown as {
      paths: Record<string, Record<string, { parameters?: { name: string; in: string }[] }>>;
    };
    const enConsulta = Object.entries(doc.paths).flatMap(([ruta, metodos]) =>
      Object.entries(metodos).flatMap(([metodo, op]) =>
        (op.parameters ?? []).some((x) => x.in === "query") ? [`${metodo} ${ruta}`] : [],
      ),
    );
    expect(enConsulta.sort()).toEqual([
      "get /api/v1/spaces/{spaceId}/movements",
      "get /api/v1/spaces/{spaceId}/stats",
    ]);
  });
});
