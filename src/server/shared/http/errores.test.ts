import { describe, expect, it } from "vitest";
import { clasificar, ErrorApi } from "./errores";

/** Forma real de Prisma 7 + adapter-pg ante un error de Postgres (leída en el runtime 7.10.1). */
function prismaConSqlstate(code: "P2010" | "P2039", sqlstate: string) {
  return Object.assign(new Error(`Raw query failed. Code: \`${sqlstate}\`. Message: \`secreto\``), {
    name: "PrismaClientKnownRequestError",
    code,
    meta: { driverAdapterError: { cause: { originalCode: sqlstate, kind: "postgres" } } },
  });
}

describe("R68 traducción de errores", () => {
  it.each(["55P03", "57014", "25P03", "40001", "40P01", "53300", "57P01"])(
    "SQLSTATE %s por Prisma → busy",
    (s) => {
      expect(clasificar(prismaConSqlstate("P2010", s))).toMatchObject({
        codigo: "busy",
        errorCode: s,
      });
      expect(clasificar(prismaConSqlstate("P2039", s)).codigo).toBe("busy");
    },
  );

  it("SQLSTATE directo de pg → busy", () => {
    expect(clasificar(Object.assign(new Error("x"), { code: "55P03" })).codigo).toBe("busy");
  });

  it("P2028 (timeout o maxWait) y P2034 → busy", () => {
    for (const code of ["P2028", "P2034"]) {
      expect(clasificar(Object.assign(new Error("x"), { code })).codigo).toBe("busy");
    }
  });

  it("conexión cerrada por el adaptador → busy", () => {
    const e = Object.assign(new Error("x"), {
      code: "P2010",
      meta: { driverAdapterError: { cause: { kind: "ConnectionClosed" } } },
    });
    expect(clasificar(e).codigo).toBe("busy");
  });

  it.each([
    "Client has encountered a connection error and is not queryable",
    "Connection terminated unexpectedly",
    "Connection terminated",
    "Client was closed and is not queryable",
  ])("pg sin código tras perder la conexión («%s») → busy, con errorCode connection_lost", (m) => {
    expect(clasificar(new Error(m))).toMatchObject({
      codigo: "busy",
      errorCode: "connection_lost",
    });
  });

  it("un mensaje parecido pero distinto no se toma como conexión perdida", () => {
    expect(clasificar(new Error("Connection terminated por el usuario Ana")).codigo).toBe(
      "internal",
    );
  });

  it("57014 es reintentable pero se reporta (consulta lenta); 55P03 no se reporta", () => {
    expect(clasificar(prismaConSqlstate("P2010", "57014")).inesperado).toBe(true);
    expect(clasificar(prismaConSqlstate("P2010", "55P03")).inesperado).toBe(false);
  });

  it("una violación de constraint no prevista es un bug: 500", () => {
    expect(clasificar(prismaConSqlstate("P2010", "23514"))).toMatchObject({
      codigo: "internal",
      errorCode: "23514",
      inesperado: true,
    });
  });

  it("ErrorApi conserva código y extensiones y no se reporta", () => {
    const c = clasificar(new ErrorApi("invalid_reference", { field: "accountId" }));
    expect(c).toEqual({
      codigo: "invalid_reference",
      extensiones: { field: "accountId" },
      errorCode: "invalid_reference",
      inesperado: false,
    });
  });

  it("errorCode nunca es un mensaje", () => {
    expect(clasificar(new TypeError("monto 23500 de Ana")).errorCode).toBe("TypeError");
    expect(clasificar("texto suelto").errorCode).toBe("unknown");
    expect(clasificar(Object.assign(new Error(), { name: "nombre con espacios" })).errorCode).toBe(
      "unknown",
    );
  });
});

describe("F5-07d3 [c13] base inalcanzable → busy, y se reporta", () => {
  const delAdaptador = (kind: string, code = "P2010") =>
    Object.assign(new Error("No se pudo conectar a db.proyecto.supabase.co:5432"), {
      name: "PrismaClientKnownRequestError",
      code,
      meta: { driverAdapterError: { cause: { kind } } },
    });

  it("kind DatabaseNotReachable → busy, errorCode del tipo e inesperado: true", () => {
    expect(clasificar(delAdaptador("DatabaseNotReachable"))).toMatchObject({
      codigo: "busy",
      errorCode: "DatabaseNotReachable",
      inesperado: true,
    });
  });

  it.each(["EAI_AGAIN", "ENOTFOUND", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"])(
    "código crudo %s en err.code → busy, con ese código e inesperado: true",
    (code) => {
      const e = Object.assign(new Error(`connect ${code} 10.0.0.7:5432`), { code });
      expect(clasificar(e)).toMatchObject({ codigo: "busy", errorCode: code, inesperado: true });
    },
  );

  it.each([
    "timeout exceeded when trying to connect",
    "Connection terminated due to connection timeout",
  ])("pg-pool sin código («%s») → busy, connect_timeout e inesperado: true", (m) => {
    expect(clasificar(new Error(m))).toMatchObject({
      codigo: "busy",
      errorCode: "connect_timeout",
      inesperado: true,
    });
  });

  it("los mensajes de pg-pool se comparan por igualdad exacta", () => {
    for (const m of [
      "timeout exceeded when trying to connect a 10.0.0.7",
      "xtimeout exceeded when trying to connect",
      "Connection terminated due to connection timeout de Ana",
    ]) {
      expect(clasificar(new Error(m)).codigo, m).toBe("internal");
    }
  });

  it("kind TlsConnectionError → internal (no se arregla reintentando), reportado", () => {
    expect(clasificar(delAdaptador("TlsConnectionError"))).toMatchObject({
      codigo: "internal",
      errorCode: "TlsConnectionError",
      inesperado: true,
    });
  });

  it("el errorCode de los dos kind nuevos gana sobre P2010", () => {
    expect(clasificar(delAdaptador("DatabaseNotReachable", "P2010")).errorCode).toBe(
      "DatabaseNotReachable",
    );
    expect(clasificar(delAdaptador("TlsConnectionError", "P2010")).errorCode).toBe(
      "TlsConnectionError",
    );
  });

  it("ConnectionClosed y SocketTimeout siguen como hoy: busy sin reportar", () => {
    for (const kind of ["ConnectionClosed", "SocketTimeout"]) {
      expect(clasificar(delAdaptador(kind))).toMatchObject({ codigo: "busy", inesperado: false });
    }
  });

  it("el errorCode es el tipo: nunca el host, el puerto ni el mensaje", () => {
    for (const e of [
      delAdaptador("DatabaseNotReachable"),
      Object.assign(new Error("getaddrinfo ENOTFOUND db.proyecto.supabase.co"), {
        code: "ENOTFOUND",
      }),
      new Error("timeout exceeded when trying to connect"),
    ]) {
      const c = clasificar(e);
      expect(JSON.stringify(c)).not.toMatch(/supabase|5432|10.0.0|getaddrinfo/);
    }
  });
});

describe("F5-07d3 [c13b] un fallo de red hacia Supabase Auth no es la base", () => {
  it("TypeError de fetch con cause.code ENOTFOUND sigue en internal", () => {
    const e = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
    expect(clasificar(e)).toMatchObject({
      codigo: "internal",
      errorCode: "TypeError",
      inesperado: true,
    });
  });

  it("un Error genérico con cause.code de red tampoco cuenta (solo err.code)", () => {
    const e = Object.assign(new Error("algo falló"), { cause: { code: "ECONNREFUSED" } });
    expect(clasificar(e)).toMatchObject({ codigo: "internal", inesperado: true });
  });

  it.each(["EAI_AGAIN", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"])(
    "cause.code %s tampoco cuenta",
    (code) => {
      const e = Object.assign(new TypeError("fetch failed"), { cause: { code } });
      expect(clasificar(e).codigo).toBe("internal");
    },
  );
});
