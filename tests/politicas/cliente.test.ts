// F6-01a · casos 23, 24 y 34 (políticas del cliente de la interfaz)
// 23: todo código de CATALOGO tiene su texto. 24: nada de src/app (salvo la API) importa el servidor
// ni llama a fetch fuera del cliente. 34: nada en src/app guarda datos en el navegador.
// Las reglas ARQ-12, ARQ-13 y ARQ-14 de eslint hacen lo mismo con su propia prueba; esta lee el repo real.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CATALOGO } from "@/server/shared/http/problem";
import { TEXTOS } from "../../src/app/_cliente/textos";

/** Archivos de src/app (sin src/app/api) según git, no según las carpetas (lo local no cuenta). */
function archivosDeLaInterfaz(): string[] {
  const lista = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "src/app"],
    { encoding: "utf8" },
  );
  return lista.split(/\r?\n/).filter((f) => /\.(ts|tsx)$/.test(f) && !f.startsWith("src/app/api/"));
}
function sinComentarios(codigo: string): string {
  return codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
}
const leidos = () =>
  archivosDeLaInterfaz().map((f) => ({ f, codigo: sinComentarios(readFileSync(f, "utf8")) }));

describe("c23 textos en español", () => {
  it("c23 todo código de CATALOGO tiene su texto en el cliente", () => {
    const sinTexto = Object.keys(CATALOGO).filter((c) => !TEXTOS[c]);
    expect(sinTexto).toEqual([]);
  });

  it("c23 los códigos propios del cliente también", () => {
    for (const c of ["network", "sin_respuesta", "respuesta_inesperada"]) {
      expect(TEXTOS[c], c).toBeTruthy();
    }
  });

  it("c23 son frases cortas, de tú, sin tecnicismos ni promesas de que algo se guardó", () => {
    for (const [codigo, texto] of Object.entries(TEXTOS)) {
      expect(texto, codigo).toMatch(/[.!?]$/);
      expect(texto.length, codigo).toBeLessThanOrEqual(140);
      expect(texto, codigo).not.toMatch(
        /\b(HTTP|JSON|API|token|idempoten|Zod|SQL|null|undefined)\b/i,
      );
      if (!["respuesta_inesperada", "sin_respuesta"].includes(codigo))
        expect(texto, codigo).not.toMatch(/se guard/i);
    }
  });

  it("c23 no sobran textos de códigos que no existen (salvo los del cliente)", () => {
    const propios = new Set(["network", "sin_respuesta", "respuesta_inesperada"]);
    const sobran = Object.keys(TEXTOS).filter((c) => !(c in CATALOGO) && !propios.has(c));
    expect(sobran).toEqual([]);
  });
});

describe("c24 la interfaz no toca el servidor ni usa fetch directo", () => {
  it("c24 nada de src/app importa @/server", () => {
    const malos = leidos().filter(({ codigo }) =>
      /from\s+["'](@\/server|(\.\.?\/)+([\w-]+\/)*server)(\/|["'])/.test(codigo),
    );
    expect(malos.map((m) => m.f)).toEqual([]);
  });

  it("c24 solo el cliente (api.ts) llama a fetch", () => {
    const malos = leidos().filter(
      ({ f, codigo }) =>
        f !== "src/app/_cliente/api.ts" &&
        /(^|[^.\w])fetch\s*\(|\b(window|globalThis|self)\s*\.\s*fetch\b/.test(codigo),
    );
    expect(malos.map((m) => m.f)).toEqual([]);
  });

  it("c24 api.ts sí existe y es el único con fetch", () => {
    const api = leidos().find((l) => l.f === "src/app/_cliente/api.ts");
    expect(api?.codigo).toMatch(/fetch\s*\(/);
  });

  it("c24 `llamar` ya no existe en ninguna parte de src/app", () => {
    const malos = leidos().filter(({ codigo }) => /\bllamar\b/.test(codigo));
    expect(malos.map((m) => m.f)).toEqual([]);
  });
});

describe("c34 nada se guarda en el navegador", () => {
  it("c34 sin localStorage, sessionStorage ni indexedDB", () => {
    const malos = leidos().filter(({ codigo }) =>
      /\b(localStorage|sessionStorage|indexedDB)\b/.test(codigo),
    );
    expect(malos.map((m) => m.f)).toEqual([]);
  });

  it("c34 sin la persistencia de TanStack Query", () => {
    const malos = leidos().filter(({ codigo }) => /@tanstack\/[\w-]*persist/.test(codigo));
    expect(malos.map((m) => m.f)).toEqual([]);
  });
});

// ───────── F6-01b ─────────
describe("c39 nada se pinta como HTML", () => {
  it("c39 sin dangerouslySetInnerHTML en src/app (y la prueba sí leyó archivos)", () => {
    const todos = leidos();
    expect(todos.length).toBeGreaterThan(15);
    expect(todos.some(({ f }) => f.endsWith(".tsx"))).toBe(true);
    const malos = todos.filter(({ codigo }) => /dangerouslySetInnerHTML/.test(codigo));
    expect(malos.map((m) => m.f)).toEqual([]);
  });
});

describe("c45 al entrar se vacía la caché antes de navegar", () => {
  const casos = [
    ["src/app/entrar/formulario.tsx", "E-05"],
    ["src/app/confirmar/confirmar.tsx", "E-04"],
  ] as const;

  it.each(casos)(
    "c45 %s: vaciarAlEntrar va dentro de `if (r.ok)` y antes de router.replace",
    (f, id) => {
      const codigo = sinComentarios(readFileSync(f, "utf8"));
      expect(codigo).toContain(`"${id}"`);
      expect(codigo.match(/vaciarAlEntrar\(/g)).toHaveLength(1);
      const ok = codigo.indexOf("if (r.ok)");
      const vaciar = codigo.indexOf("vaciarAlEntrar(");
      const navegar = codigo.indexOf("router.replace(", ok);
      expect(ok).toBeGreaterThan(-1);
      expect(vaciar).toBeGreaterThan(ok);
      expect(navegar).toBeGreaterThan(vaciar);
    },
  );
});

describe("c41 la menta es relleno, nunca texto, borde ni trazo (regla 1)", () => {
  const MENTA_MALA =
    /(?<![\w-])(?:[\w-]+:)*(?:text|border|ring|stroke|outline|fill|decoration|divide|accent|caret|from|to|via|shadow|placeholder)-highlight(?![\w-])/;
  it("la regla distingue lo prohibido de lo permitido", () => {
    for (const mala of [
      "text-highlight",
      "hover:text-highlight",
      "border-highlight",
      "ring-highlight",
      "stroke-highlight",
      "from-highlight",
      "via-highlight",
      "to-highlight",
      "shadow-highlight",
      "placeholder-highlight",
    ]) {
      expect(MENTA_MALA.test(mala), mala).toBe(true);
    }
    for (const buena of [
      "text-highlight-foreground",
      "bg-highlight",
      "bg-highlight/50",
      "fill-highlight-foreground",
    ]) {
      expect(MENTA_MALA.test(buena), buena).toBe(false);
    }
  });
  it("c41 ningún archivo de src/app la usa mal", () => {
    const todos = leidos();
    expect(todos.length).toBeGreaterThan(15);
    const malos = todos.filter(({ codigo }) => MENTA_MALA.test(codigo));
    expect(malos.map((m) => m.f)).toEqual([]);
  });
  it("c41 el literal de la menta (#3fffdc) solo vive en globals.css", () => {
    const sueltos = leidos().filter(({ codigo }) => /#3fffdc/i.test(codigo));
    expect(sueltos.map((m) => m.f)).toEqual([]);
  });
});

// ───────── F6-02a ─────────
describe("c31 solo /invitacion lee el fragmento `t` y el token no va en ninguna URL", () => {
  const LEE_HASH = /\blocation\s*\.\s*hash\b|\bhash\s*\.\s*slice\b/;
  const LEE_T = /\.get\(\s*["']t["']\s*\)/;
  const LEEN_HASH = ["src/app/confirmar/", "src/app/restablecer/", "src/app/invitacion/"];
  const LEEN_T = ["src/app/invitacion/", "src/app/_invitacion/fragmento.ts"];
  const empieza = (f: string, lista: string[]) => lista.some((p) => f.startsWith(p));

  it("c31 la prueba leyó archivos y la regla distingue lo prohibido", () => {
    expect(leidos().length).toBeGreaterThan(15);
    expect(LEE_HASH.test("const a = window.location.hash.slice(1)")).toBe(true);
    expect(LEE_HASH.test("const a = ubicacion")).toBe(false);
    expect(LEE_T.test('params.get("t")')).toBe(true);
    expect(LEE_T.test('params.get("type")')).toBe(false);
    const confirmar = leidos().find((l) => l.f === "src/app/confirmar/confirmar.tsx");
    expect(confirmar?.codigo).toMatch(LEE_HASH);
  });

  it("c31 solo confirmar, restablecer e invitacion leen location.hash", () => {
    const malos = leidos().filter(
      ({ f, codigo }) => LEE_HASH.test(codigo) && !empieza(f, LEEN_HASH),
    );
    expect(malos.map((m) => m.f)).toEqual([]);
  });

  it("c31 el parámetro `t` lo lee solo invitacion", () => {
    const quienes = leidos().filter(({ codigo }) => LEE_T.test(codigo));
    expect(quienes.length).toBeGreaterThan(0);
    expect(quienes.filter(({ f }) => !empieza(f, LEEN_T)).map((m) => m.f)).toEqual([]);
  });

  it("c31 ningún href, push ni replace lleva el token", () => {
    const LLEVA = /(\bhref\s*=|\.push\s*\(|\.replace\s*\()[^\n]*\b(token|invitationToken)\b/i;
    expect(LLEVA.test("router.push(`/x?t=${token}`)")).toBe(true);
    expect(LLEVA.test('router.replace("/plan")')).toBe(false);
    const navegan = leidos().filter(({ codigo }) => /router\.replace\s*\(/.test(codigo));
    expect(navegan.length).toBeGreaterThan(3);
    const malos = leidos().filter(({ codigo }) => LLEVA.test(codigo));
    expect(malos.map((m) => m.f)).toEqual([]);
  });
});

describe("c32 el token pendiente vive en el estado de React, no en el módulo", () => {
  const ARCHIVO = "src/app/_invitacion/token.tsx";
  const MUTABLE =
    /^(?:export\s+)?(?:let|var)\b|^(?:export\s+)?const\s+\w+\s*(?::[^=\n]+)?=\s*(?:\[|\{|new\s|Object\.|Array\.|createContext\([^)]*\{)/m;
  it("la regla distingue lo prohibido y el archivo existe con su useState", () => {
    expect(MUTABLE.test("let pendiente = null;")).toBe(true);
    expect(MUTABLE.test("const memoria = {};")).toBe(true);
    expect(MUTABLE.test("const cola = new Map();")).toBe(true);
    expect(MUTABLE.test("const MAXIMO = 128;")).toBe(false);
    const modulo = leidos().find((l) => l.f === ARCHIVO);
    expect(modulo?.codigo).toMatch(/\buseState\b/);
  });
  it("c32 sin let, var ni objetos mutables a nivel de módulo", () => {
    const modulo = leidos().find((l) => l.f === ARCHIVO);
    expect(modulo).toBeDefined();
    expect(MUTABLE.test(modulo?.codigo ?? "")).toBe(false);
  });
  it("c32 el layout monta el provider junto a Proveedor", () => {
    const layout = readFileSync("src/app/layout.tsx", "utf8");
    expect(layout).toMatch(/TokenPendiente/);
  });
});

describe("c21 salir borra el token pendiente", () => {
  it("c21 salir.tsx llama limpiar() antes de navegar, y entrar vuelve a /invitacion con un pendiente", () => {
    const salir = sinComentarios(readFileSync("src/app/_sesion/salir.tsx", "utf8"));
    expect(salir).toMatch(/limpiar\(\)/);
    expect(salir.indexOf("limpiar()")).toBeLessThan(salir.indexOf("router.replace("));
    const entrar = sinComentarios(readFileSync("src/app/entrar/formulario.tsx", "utf8"));
    expect(entrar).toMatch(
      /router\.replace\(\s*hayPendiente\s*\?\s*"\/invitacion"\s*:\s*"\/plan"\s*\)/,
    );
  });
});

// ───────── F6-02b ─────────
describe("c45 las claves de consulta de Cuentas empiezan por el spaceId", () => {
  const CLAVES = "src/app/(vistas)/cuentas/_cuentas/claves.ts";
  const CARPETA = "src/app/(vistas)/cuentas/";
  // `nombre: (spaceId: string, …) => [spaceId, "cuentas", …] as const`
  const FILAS = /^\s*(\w+):\s*\(([^)]*)\)\s*=>\s*\[([^\]]*)\]/gm;
  const primerElemento = (lista: string) => lista.split(",")[0]?.trim();

  it("la regla distingue una clave buena de una mala", () => {
    const buena = 'lista: (spaceId: string) => [spaceId, "cuentas", "lista"] as const,';
    const mala = 'lista: (spaceId: string) => ["cuentas", "lista"] as const,';
    expect([...buena.matchAll(FILAS)].map((m) => primerElemento(m[3] ?? ""))).toEqual(["spaceId"]);
    expect([...mala.matchAll(FILAS)].map((m) => primerElemento(m[3] ?? ""))).toEqual(['"cuentas"']);
  });

  it("c45 cada clave de claves.ts arranca con spaceId (y la prueba sí leyó claves)", () => {
    const codigo = sinComentarios(readFileSync(CLAVES, "utf8"));
    const filas = [...codigo.matchAll(FILAS)];
    expect(filas.length).toBeGreaterThanOrEqual(3);
    const malas = filas.filter((m) => primerElemento(m[3] ?? "") !== "spaceId").map((m) => m[1]);
    expect(malas).toEqual([]);
    // el spaceId es además el primer parámetro de la función
    const sinParametro = filas.filter((m) => !/^\s*spaceId\b/.test(m[2] ?? "")).map((m) => m[1]);
    expect(sinParametro).toEqual([]);
  });

  it("c45 ninguna pantalla de Cuentas escribe una clave a mano: todas salen de `claves.`", () => {
    const delModulo = leidos().filter(({ f }) => f.startsWith(CARPETA) && f !== CLAVES);
    const usos = delModulo.flatMap(({ f, codigo }) =>
      [...codigo.matchAll(/queryKey\s*:\s*([^\n,}]*)/g)].map((m) => ({ f, valor: m[1]?.trim() })),
    );
    expect(usos.length).toBeGreaterThanOrEqual(4);
    expect(usos.filter((u) => !u.valor?.startsWith("claves.")).map((u) => u.f)).toEqual([]);
  });
});

// ───────── F6-02b · correcciones de textos largos ─────────
describe("c49 ningún correo ni nombre de persona se muestra sin pasar por <Correo>", () => {
  // Una expresión de JSX con un correo o un nombre de persona (`displayName`, titular) debe ser el `valor` de <Correo>.
  const SENSIBLE =
    /\.email\b|\bdecision\.correo\b|\bdecision\.invitadoPor\b|\.displayName\b|\betiquetaTitular\(/;
  const EXPRESION = /(<Correo valor=)?\{([^{}\n]*)\}/g;
  const violaciones = (codigo: string) =>
    codigo
      .split("\n")
      .filter((l) => !/^\s*(import\s|\w+:\s)/.test(l))
      .flatMap((l) => [...l.matchAll(EXPRESION)])
      .filter((m) => SENSIBLE.test(m[2] ?? "") && m[1] === undefined)
      .map((m) => m[2]);

  it("la regla distingue lo prohibido de lo permitido", () => {
    expect(violaciones("<p>{datos?.profile.email}</p>")).toHaveLength(1);
    expect(violaciones("<p>Hola {m.displayName}</p>")).toHaveLength(1);
    expect(violaciones("<Correo valor={datos?.profile.email} />")).toHaveLength(0);
    expect(violaciones("  nombre: m.displayName,")).toHaveLength(0);
  });

  it("c49 en src/app (tsx) no queda ninguno, y la prueba sí vio <Correo> en varios archivos", () => {
    const tsx = leidos().filter(({ f }) => f.endsWith(".tsx"));
    const conCorreo = tsx.filter(({ codigo }) => /<Correo valor=/.test(codigo));
    expect(conCorreo.length).toBeGreaterThanOrEqual(5);
    const malos = tsx.filter(({ codigo }) => violaciones(codigo).length > 0);
    expect(malos.map((m) => m.f)).toEqual([]);
  });
});

describe("EN-38 nada se corta con «…»", () => {
  const CORTA = /\b(truncate|text-ellipsis|line-clamp-\d+)\b|overflow-ellipsis/;
  it("la regla distingue lo prohibido", () => {
    expect(CORTA.test("min-w-0 truncate")).toBe(true);
    expect(CORTA.test("text-ellipsis")).toBe(true);
    expect(CORTA.test("break-words")).toBe(false);
  });
  it("ningún archivo de src/app corta texto con puntos suspensivos", () => {
    expect(leidos().length).toBeGreaterThan(15);
    expect(
      leidos()
        .filter(({ codigo }) => CORTA.test(codigo))
        .map((l) => l.f),
    ).toEqual([]);
  });
});

// ───────── F6-02c ─────────
describe("c37 las claves de consulta de Categorías empiezan por el spaceId y lista y detalle comparten E-32", () => {
  const CARPETA = "src/app/(vistas)/plan/categorias/";
  const CLAVES = `${CARPETA}_categorias/claves.ts`;
  const LISTA = `${CARPETA}categorias.tsx`;
  const DETALLE = `${CARPETA}[id]/detalle.tsx`;
  // `nombre: (spaceId: string, …) => [spaceId, "categorias", …] as const`
  const FILAS = /^\s*(\w+):\s*\(([^)]*)\)\s*=>\s*\[([^\]]*)\]/gm;
  const primerElemento = (lista: string) => lista.split(",")[0]?.trim();
  const delModulo = () => leidos().filter(({ f }) => f.startsWith(CARPETA) && f !== CLAVES);

  it("la regla distingue una clave buena de una mala", () => {
    const buena = 'lista: (spaceId: string) => [spaceId, "categorias"] as const,';
    const mala = 'lista: () => ["categorias"] as const,';
    expect([...buena.matchAll(FILAS)].map((m) => primerElemento(m[3] ?? ""))).toEqual(["spaceId"]);
    expect([...mala.matchAll(FILAS)].map((m) => primerElemento(m[3] ?? ""))).toEqual([
      '"categorias"',
    ]);
  });

  it("c37 cada clave de claves.ts arranca con spaceId y la prueba sí leyó claves", () => {
    const codigo = sinComentarios(readFileSync(CLAVES, "utf8"));
    const filas = [...codigo.matchAll(FILAS)];
    expect(filas.length).toBeGreaterThanOrEqual(1);
    expect(filas.filter((m) => primerElemento(m[3] ?? "") !== "spaceId").map((m) => m[1])).toEqual(
      [],
    );
    expect(filas.filter((m) => !/^\s*spaceId\b/.test(m[2] ?? "")).map((m) => m[1])).toEqual([]);
  });

  it("c37 ninguna pantalla escribe una clave a mano: todas salen de `claves.` (y la prueba sí vio usos)", () => {
    const usos = delModulo().flatMap(({ f, codigo }) =>
      [...codigo.matchAll(/queryKey\s*:\s*([^\n,}]*)/g)].map((m) => ({ f, valor: m[1]?.trim() })),
    );
    expect(usos.length).toBeGreaterThanOrEqual(2);
    expect(usos.filter((u) => !u.valor?.startsWith("claves.")).map((u) => u.f)).toEqual([]);
  });

  it("c37 tampoco se lee ni se escribe la caché con una clave escrita a mano", () => {
    const usos = delModulo().flatMap(({ f, codigo }) =>
      [
        ...codigo.matchAll(/(?:setQueryData|getQueryData|removeQueries)(?:<[^>]*>)?\(\s*([^\n]*)/g),
      ].map((m) => ({ f, valor: m[1] ?? "" })),
    );
    expect(usos.length).toBeGreaterThanOrEqual(3);
    const malos = usos.filter((u) => !/^(\{\s*queryKey:\s*)?claves\./.test(u.valor));
    expect(malos).toEqual([]);
  });

  it("c37 lista y detalle leen E-32 por el mismo `useCategorias` y ninguno arma su propia consulta", () => {
    const lista = leidos().find((l) => l.f === LISTA);
    const detalle = leidos().find((l) => l.f === DETALLE);
    expect(lista?.codigo).toMatch(/\buseCategorias\(/);
    expect(detalle?.codigo).toMatch(/\buseCategorias\(/);
    expect(lista?.codigo).not.toMatch(/\buseQuery\(/);
    expect(detalle?.codigo).not.toMatch(/\buseQuery\(/);
    // y `useCategorias` es la única consulta de E-32: una sola llamada a `pedir("E-32"`
    const llamadas = delModulo().flatMap(({ codigo }) => [...codigo.matchAll(/pedir\(\s*"E-32"/g)]);
    expect(llamadas).toHaveLength(1);
  });
});

// ───────── F6-03a ─────────
describe("c51 las claves de consulta de Movimientos empiezan por el spaceId", () => {
  const CARPETA = "src/app/(vistas)/movimiento/";
  const CLAVES = `${CARPETA}_movimiento/claves.ts`;
  // `nombre: (spaceId: string, …) => [spaceId, …] as const`
  const FILAS = /^\s*(\w+):\s*\(([^)]*)\)\s*=>\s*\[([^\]]*)\]/gm;
  const primerElemento = (lista: string) => lista.split(",")[0]?.trim();
  const delModulo = () => leidos().filter(({ f }) => f.startsWith(CARPETA) && f !== CLAVES);

  it("la regla distingue una clave buena de una mala", () => {
    const buena = 'contexto: (spaceId: string) => [spaceId, "movimientos", "registro"] as const,';
    const mala = 'contexto: (spaceId: string) => ["movimientos", "registro"] as const,';
    expect([...buena.matchAll(FILAS)].map((m) => primerElemento(m[3] ?? ""))).toEqual(["spaceId"]);
    expect([...mala.matchAll(FILAS)].map((m) => primerElemento(m[3] ?? ""))).toEqual([
      '"movimientos"',
    ]);
  });

  it("c51 cada clave de claves.ts arranca con spaceId, y la prueba leyó TODAS las claves", () => {
    const codigo = sinComentarios(readFileSync(CLAVES, "utf8"));
    const filas = [...codigo.matchAll(FILAS)];
    expect(filas.length).toBeGreaterThanOrEqual(3);
    expect(filas).toHaveLength([...codigo.matchAll(/=>/g)].length);
    expect(filas.filter((m) => primerElemento(m[3] ?? "") !== "spaceId").map((m) => m[1])).toEqual(
      [],
    );
    expect(filas.filter((m) => !/^\s*spaceId\b/.test(m[2] ?? "")).map((m) => m[1])).toEqual([]);
  });

  it("c51 ninguna pantalla escribe una clave a mano: todas salen de `claves.`", () => {
    const usos = delModulo().flatMap(({ f, codigo }) =>
      [...codigo.matchAll(/queryKey\s*:\s*([^\n,}]*)/g)].map((m) => ({ f, valor: m[1]?.trim() })),
    );
    expect(usos.length).toBeGreaterThanOrEqual(3);
    expect(usos.filter((u) => !u.valor?.startsWith("claves.")).map((u) => u.f)).toEqual([]);
  });
});

// ───────── F6-03b ─────────
describe("F6-03b c45 las claves de la lista de movimientos", () => {
  const CLAVES = "src/app/(vistas)/movimiento/_movimiento/claves.ts";
  const CARPETAS = ["src/app/(vistas)/movimiento/", "src/app/(vistas)/cuentas/"];
  const pantallas = () =>
    leidos().filter(
      ({ f }) =>
        CARPETAS.some((c) => f.startsWith(c)) && !f.endsWith("claves.ts") && !/\.test\.ts$/.test(f),
    );

  it("c45 la lista, el bloque de la cuenta y el prefijo están en claves.ts y empiezan por el spaceId", () => {
    const codigo = sinComentarios(readFileSync(CLAVES, "utf8"));
    for (const nombre of ["todos", "lista", "deCuenta"]) {
      expect(codigo, nombre).toMatch(
        new RegExp(
          `^\\s*${nombre}:\\s*\\(\\s*spaceId: string[^)]*\\)\\s*=>\\s*\\[\\s*spaceId,\\s*"movimientos"`,
          "m",
        ),
      );
    }
  });

  it("c45 E-26 se pide en un solo archivo y ninguna pantalla nueva arma su consulta", () => {
    const conE26 = pantallas().filter(({ codigo }) => /pedir\(\s*"E-26"/.test(codigo));
    expect(conE26.map((l) => l.f)).toEqual([
      "src/app/(vistas)/movimiento/_movimiento/consultas.ts",
    ]);
    const nuevas = pantallas().filter(({ f }) =>
      f.startsWith("src/app/(vistas)/cuentas/movimientos/"),
    );
    // La lista, el detalle y editar (F6-03c).
    expect(nuevas.filter(({ f }) => f.endsWith("/page.tsx"))).toHaveLength(3);
    const deCuenta = pantallas().filter(({ f }) => f.startsWith("src/app/(vistas)/cuentas/[id]/"));
    expect(deCuenta.map((l) => l.f)).toContain("src/app/(vistas)/cuentas/[id]/ultimos.tsx");
    expect(
      [...nuevas, ...deCuenta]
        .filter(({ codigo }) => /\buse(Infinite)?Query\(|\bqueryKey\b/.test(codigo))
        .map((l) => l.f),
    ).toEqual([]);
  });

  it("c45 ninguna pantalla escribe el prefijo «movimientos» en una clave a mano", () => {
    const aMano = /\[\s*(?:spaceId|id)\b[^\]\n]*"movimientos"/;
    expect(aMano.test('queryKey: [spaceId, "movimientos"]')).toBe(true);
    expect(pantallas().length).toBeGreaterThan(20);
    expect(
      pantallas()
        .filter(({ codigo }) => aMano.test(codigo))
        .map((l) => l.f),
    ).toEqual([]);
  });
});

describe("c36 y c50 salir y entrar limpian los avisos antes de navegar", () => {
  it.each([
    ["src/app/_sesion/salir.tsx", 'tipo: "salio"'],
    ["src/app/entrar/formulario.tsx", 'tipo: "entro"'],
    ["src/app/confirmar/confirmar.tsx", 'tipo: "entro"'],
  ])("%s", (f, accion) => {
    const codigo = sinComentarios(readFileSync(f, "utf8"));
    expect(codigo).toContain(accion);
    expect(codigo.indexOf(accion)).toBeLessThan(codigo.indexOf("router.replace("));
  });
});
