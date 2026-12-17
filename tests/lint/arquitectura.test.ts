/**
 * Pruebas de las reglas de arquitectura de eslint.config.mjs (ADR-001, ADR-013, EN-14).
 *
 * Una regla de lint sin una prueba que demuestre que FALLA cuando debe no protege nada.
 * Cada caso lintea un texto como si fuera el archivo `ruta` (el archivo no tiene que existir):
 * lo que decide qué reglas aplican es la ruta.
 *
 * - "debe fallar":  el lint tiene que reportar la regla [ARQ-xx].
 * - "debe pasar":   el lint NO debe reportar ninguna regla [ARQ-xx] (otras reglas, como estilo, no cuentan).
 */
import { ESLint } from "eslint";
import { describe, expect, it, vi } from "vitest";

// El primer lint con tipos arranca el servicio de proyecto de TypeScript: en frío tarda varios
// segundos (5,5 s medidos en Windows). Solo este archivo necesita más margen que el valor por
// defecto (5 s); el resto de las pruebas unitarias conserva el suyo.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

// Para las reglas ARQ-xx las rutas son simuladas (el archivo no existe), así que no hay tipos
// que leer: se apagan solo las reglas que los necesitan. Esas reglas tienen su propio bloque
// más abajo, sobre archivos reales (tests/lint/_tipos.ts y _tipos-jsx.tsx).
const eslint = new ESLint({
  overrideConfigFile: "eslint.config.mjs",
  cwd: process.cwd(),
  ignore: false,
  overrideConfig: [
    {
      files: ["**/*.{ts,tsx}"],
      languageOptions: { parserOptions: { projectService: false } },
      rules: {
        "@typescript-eslint/no-floating-promises": "off",
        "@typescript-eslint/no-misused-promises": "off",
      },
    },
  ],
});

const eslintConTipos = new ESLint({
  overrideConfigFile: "eslint.config.mjs",
  cwd: process.cwd(),
  ignore: false,
});

/** Reglas de lint (por nombre) que se reportan para ese texto, con los tipos del proyecto. */
async function reglasConTipos(codigo: string, ruta = "tests/lint/_tipos.ts"): Promise<string[]> {
  const [resultado] = await eslintConTipos.lintText(codigo, { filePath: ruta });
  expect(resultado, `el lint no devolvió resultado para ${ruta}`).toBeDefined();
  const fatales = resultado!.messages.filter((m) => m.fatal);
  expect(
    fatales,
    `error de parseo en ${ruta}: ${fatales.map((m) => m.message).join(" | ")}`,
  ).toEqual([]);
  return resultado!.messages.map((m) => m.ruleId).filter((r): r is string => r !== null);
}

/** Devuelve los identificadores [ARQ-xx] que el lint reportó para ese texto en esa ruta. */
async function reglasDeArquitectura(ruta: string, codigo: string): Promise<string[]> {
  const [resultado] = await eslint.lintText(codigo, { filePath: ruta });
  expect(resultado, `el lint no devolvió resultado para ${ruta}`).toBeDefined();
  const fatales = resultado!.messages.filter((m) => m.fatal);
  expect(
    fatales,
    `error de parseo en ${ruta}: ${fatales.map((m) => m.message).join(" | ")}`,
  ).toEqual([]);
  return resultado!.messages
    .map((m) => /\[(ARQ-\d{2})\]/.exec(m.message)?.[1])
    .filter((id): id is string => id !== undefined);
}

type Caso = { nombre: string; ruta: string; codigo: string };

function pruebaDe(id: string, titulo: string, fallan: Caso[], pasan: Caso[]) {
  describe(`${id} ${titulo}`, () => {
    for (const c of fallan) {
      it(`debe fallar: ${c.nombre}`, async () => {
        expect(await reglasDeArquitectura(c.ruta, c.codigo)).toContain(id);
      });
    }
    for (const c of pasan) {
      it(`debe pasar: ${c.nombre}`, async () => {
        expect(await reglasDeArquitectura(c.ruta, c.codigo)).not.toContain(id);
      });
    }
  });
}

pruebaDe(
  "ARQ-01",
  "src/domain no importa framework",
  [
    {
      nombre: "importa next",
      ruta: "src/domain/a.ts",
      codigo: 'import { NextResponse } from "next/server";\nexport const x = NextResponse;',
    },
    {
      nombre: "importa next (raíz)",
      ruta: "src/domain/a.ts",
      codigo: 'import next from "next";\nexport const x = next;',
    },
    {
      nombre: "importa react",
      ruta: "src/domain/a.ts",
      codigo: 'import { useState } from "react";\nexport const x = useState;',
    },
    {
      nombre: "importa @prisma/client",
      ruta: "src/domain/a.ts",
      codigo: 'import { PrismaClient } from "@prisma/client";\nexport const x = PrismaClient;',
    },
    {
      nombre: "importa supabase",
      ruta: "src/domain/a.ts",
      codigo:
        'import { createClient } from "@supabase/supabase-js";\nexport const x = createClient;',
    },
    {
      nombre: "importa supabase/ssr",
      ruta: "src/domain/a.ts",
      codigo:
        'import { createServerClient } from "@supabase/ssr";\nexport const x = createServerClient;',
    },
  ],
  [
    {
      nombre: "importa otro archivo del dominio",
      ruta: "src/domain/a.ts",
      codigo: 'import { b } from "./b";\nexport const x = b;',
    },
    {
      nombre: "importa zod",
      ruta: "src/domain/a.ts",
      codigo: 'import { z } from "zod";\nexport const x = z;',
    },
    {
      nombre: "next en src/app es válido",
      ruta: "src/app/layout.tsx",
      codigo: 'import Link from "next/link";\nexport const x = Link;',
    },
  ],
);

pruebaDe(
  "ARQ-02",
  "src/domain no importa src/server ni src/app",
  [
    {
      nombre: "alias @/server",
      ruta: "src/domain/a.ts",
      codigo: 'import { s } from "@/server/spaces/space.service";\nexport const x = s;',
    },
    {
      nombre: "alias @/app",
      ruta: "src/domain/a.ts",
      codigo: 'import { p } from "@/app/page";\nexport const x = p;',
    },
    {
      nombre: "ruta relativa a server",
      ruta: "src/domain/money/a.ts",
      codigo: 'import { s } from "../../server/shared/db";\nexport const x = s;',
    },
  ],
  [
    {
      nombre: "alias @/domain",
      ruta: "src/domain/a.ts",
      codigo: 'import { d } from "@/domain/money";\nexport const x = d;',
    },
    {
      nombre: "alias @/contracts",
      ruta: "src/domain/a.ts",
      codigo: 'import { m } from "@/contracts/shared/money";\nexport const x = m;',
    },
  ],
);

pruebaDe(
  "ARQ-03",
  'prohibido "use server"',
  [
    {
      nombre: "directiva a nivel de archivo",
      ruta: "src/app/actions.ts",
      codigo: '"use server";\nexport async function guardar() {}',
    },
    {
      nombre: "directiva dentro de una función",
      ruta: "src/app/page.tsx",
      codigo:
        'export function F() {\n  async function guardar() {\n    "use server";\n  }\n  return guardar;\n}',
    },
    {
      nombre: "en src/server",
      ruta: "src/server/a.ts",
      codigo: '"use server";\nexport const x = 1;',
    },
  ],
  [
    {
      nombre: '"use client" es válido',
      ruta: "src/app/boton.tsx",
      codigo: '"use client";\nexport function B() { return null; }',
    },
    {
      nombre: 'la cadena "use server" dentro de un texto no es directiva',
      ruta: "src/app/a.ts",
      codigo: 'export const texto = "use server";',
    },
  ],
);

pruebaDe(
  "ARQ-04",
  "sin next/headers ni next/cache en src/app/api y src/server",
  [
    {
      nombre: "next/headers en src/server",
      ruta: "src/server/spaces/a.ts",
      codigo: 'import { cookies } from "next/headers";\nexport const x = cookies;',
    },
    {
      nombre: "next/cache en src/server",
      ruta: "src/server/spaces/a.ts",
      codigo: 'import { revalidatePath } from "next/cache";\nexport const x = revalidatePath;',
    },
    {
      nombre: "next/headers en src/app/api",
      ruta: "src/app/api/v1/health/route.ts",
      codigo: 'import { headers } from "next/headers";\nexport const x = headers;',
    },
    {
      nombre: "next/cache en un repositorio",
      ruta: "src/server/spaces/space.repo.ts",
      codigo: 'import { revalidateTag } from "next/cache";\nexport const x = revalidateTag;',
    },
    {
      nombre: "next/headers en la capa db",
      ruta: "src/server/shared/db/client.ts",
      codigo: 'import { headers } from "next/headers";\nexport const x = headers;',
    },
  ],
  [
    {
      nombre: "next/headers en una página es válido",
      ruta: "src/app/page.tsx",
      codigo: 'import { headers } from "next/headers";\nexport const x = headers;',
    },
    {
      nombre: "next/server en un Route Handler es válido",
      ruta: "src/app/api/v1/health/route.ts",
      codigo: 'import { NextResponse } from "next/server";\nexport const x = NextResponse;',
    },
  ],
);

pruebaDe(
  "ARQ-05",
  "Prisma solo en db/** y *.repo.ts (solo tipos en el repo)",
  [
    {
      nombre: "servicio importa @prisma/client",
      ruta: "src/server/spaces/space.service.ts",
      codigo: 'import { PrismaClient } from "@prisma/client";\nexport const x = PrismaClient;',
    },
    {
      nombre: "servicio importa el cliente generado",
      ruta: "src/server/spaces/space.service.ts",
      codigo:
        'import { Prisma } from "@/server/shared/db/generated/client";\nexport const x = Prisma;',
    },
    {
      nombre: "servicio importa la instancia",
      ruta: "src/server/spaces/space.service.ts",
      codigo: 'import { prisma } from "@/server/shared/db/client";\nexport const x = prisma;',
    },
    {
      nombre: "servicio importa un tipo de Prisma (tampoco)",
      ruta: "src/server/spaces/space.service.ts",
      codigo:
        'import type { Prisma } from "@prisma/client";\nexport type X = Prisma.SpaceWhereInput;',
    },
    {
      nombre: "Route Handler importa Prisma",
      ruta: "src/app/api/v1/spaces/route.ts",
      codigo: 'import { PrismaClient } from "@prisma/client";\nexport const x = PrismaClient;',
    },
    {
      nombre: "componente importa Prisma",
      ruta: "src/app/page.tsx",
      codigo: 'import { PrismaClient } from "@prisma/client";\nexport const x = PrismaClient;',
    },
    {
      nombre: "contratos importa Prisma",
      ruta: "src/contracts/shared/a.ts",
      codigo: 'import { Prisma } from "@prisma/client";\nexport const x = Prisma;',
    },
    {
      nombre: "repositorio importa valores de Prisma",
      ruta: "src/server/spaces/space.repo.ts",
      codigo: 'import { Prisma } from "@prisma/client";\nexport const x = Prisma;',
    },
    {
      nombre: "repositorio importa la instancia",
      ruta: "src/server/spaces/space.repo.ts",
      codigo: 'import { prisma } from "@/server/shared/db/client";\nexport const x = prisma;',
    },
    {
      nombre: "repositorio importa un valor del cliente generado",
      ruta: "src/server/spaces/space.repo.ts",
      codigo:
        'import { Prisma } from "@/server/shared/db/generated/client";\nexport const x = Prisma;',
    },
    {
      nombre: "subruta de @prisma",
      ruta: "src/server/spaces/space.service.ts",
      codigo: 'import { x } from "@prisma/client/runtime/library";\nexport const y = x;',
    },
  ],
  [
    {
      nombre: "repositorio con import type",
      ruta: "src/server/spaces/space.repo.ts",
      codigo:
        'import type { Prisma } from "@prisma/client";\nexport type X = Prisma.SpaceWhereInput;',
    },
    {
      nombre: "repositorio con import type del cliente generado",
      ruta: "src/server/spaces/space.repo.ts",
      codigo:
        'import type { Prisma } from "@/server/shared/db/generated/client";\nexport type X = Prisma.SpaceWhereInput;',
    },
    {
      nombre: "repositorio con import { type X }",
      ruta: "src/server/spaces/space.repo.ts",
      codigo:
        'import { type Prisma } from "@prisma/client";\nexport type X = Prisma.SpaceWhereInput;',
    },
    {
      nombre: "la capa db importa el cliente",
      ruta: "src/server/shared/db/client.ts",
      codigo: 'import { PrismaClient } from "@prisma/client";\nexport const x = PrismaClient;',
    },
    {
      nombre: "la capa db importa el adaptador",
      ruta: "src/server/shared/db/client.ts",
      codigo: 'import { PrismaPg } from "@prisma/adapter-pg";\nexport const x = PrismaPg;',
    },
    {
      nombre: "un servicio importa los bloqueos desde la capa db",
      ruta: "src/server/spaces/space.service.ts",
      codigo:
        'import { withSpaceLock } from "@/server/shared/db";\nexport const x = withSpaceLock;',
    },
  ],
);

pruebaDe(
  "ARQ-06",
  "$transaction solo en src/server/shared/db/locks.ts",
  [
    {
      nombre: "en un servicio",
      ruta: "src/server/spaces/space.service.ts",
      codigo: "export const x = (db: any) => db.$transaction(async () => {});",
    },
    {
      nombre: "con corchetes",
      ruta: "src/server/spaces/space.service.ts",
      codigo: "export const x = (db: any) => db['$transaction'](async () => {});",
    },
    {
      nombre: "desestructurado",
      ruta: "src/server/spaces/space.service.ts",
      codigo:
        "export const x = (db: any) => { const { $transaction } = db; return $transaction; };",
    },
    {
      nombre: "en un repositorio",
      ruta: "src/server/spaces/space.repo.ts",
      codigo: "export const x = (db: any) => db.$transaction(async () => {});",
    },
    {
      nombre: "en la capa db fuera de locks.ts",
      ruta: "src/server/shared/db/client.ts",
      codigo: "export const x = (db: any) => db.$transaction(async () => {});",
    },
    {
      nombre: "en un Route Handler",
      ruta: "src/app/api/v1/spaces/route.ts",
      codigo: "export const x = (db: any) => db.$transaction(async () => {});",
    },
    {
      nombre: "en una prueba (sin excepción, B0-7)",
      ruta: "tests/integration/a.test.ts",
      codigo: "export const x = (db: any) => db.$transaction(async () => {});",
    },
    {
      nombre: "en una prueba dentro de src",
      ruta: "src/server/spaces/space.test.ts",
      codigo: "export const x = (db: any) => db.$transaction(async () => {});",
    },
  ],
  [
    {
      nombre: "en locks.ts",
      ruta: "src/server/shared/db/locks.ts",
      codigo: "export const x = (db: any) => db.$transaction(async () => {});",
    },
  ],
);

pruebaDe(
  "ARQ-07",
  "prohibido $queryRawUnsafe y $executeRawUnsafe (en todo el repo)",
  [
    {
      nombre: "$queryRawUnsafe en un repositorio",
      ruta: "src/server/spaces/space.repo.ts",
      codigo: "export const x = (db: any, s: string) => db.$queryRawUnsafe(s);",
    },
    {
      nombre: "$executeRawUnsafe en la capa db",
      ruta: "src/server/shared/db/client.ts",
      codigo: "export const x = (db: any, s: string) => db.$executeRawUnsafe(s);",
    },
    {
      nombre: "$queryRawUnsafe en locks.ts",
      ruta: "src/server/shared/db/locks.ts",
      codigo: "export const x = (db: any, s: string) => db.$queryRawUnsafe(s);",
    },
    {
      nombre: "$queryRawUnsafe en una prueba",
      ruta: "tests/integration/a.test.ts",
      codigo: "export const x = (db: any, s: string) => db.$queryRawUnsafe(s);",
    },
    {
      nombre: "con corchetes",
      ruta: "src/server/spaces/space.repo.ts",
      codigo: "export const x = (db: any, s: string) => db['$queryRawUnsafe'](s);",
    },
  ],
  [
    {
      nombre: "$queryRaw con plantilla etiquetada en un repositorio",
      ruta: "src/server/spaces/space.repo.ts",
      codigo: "export const x = (db: any, id: string) => db.$queryRaw`SELECT 1 WHERE id = ${id}`;",
    },
  ],
);

pruebaDe(
  "ARQ-08",
  "$queryRaw y $executeRaw solo en db/** y *.repo.ts",
  [
    {
      nombre: "$queryRaw en un servicio",
      ruta: "src/server/spaces/space.service.ts",
      codigo: "export const x = (db: any) => db.$queryRaw`SELECT 1`;",
    },
    {
      nombre: "$executeRaw en un servicio",
      ruta: "src/server/spaces/space.service.ts",
      codigo: "export const x = (db: any) => db.$executeRaw`UPDATE a SET b = 1`;",
    },
    {
      nombre: "$queryRaw en un Route Handler",
      ruta: "src/app/api/v1/spaces/route.ts",
      codigo: "export const x = (db: any) => db.$queryRaw`SELECT 1`;",
    },
    {
      nombre: "$queryRaw en el dominio",
      ruta: "src/domain/a.ts",
      codigo: "export const x = (db: any) => db.$queryRaw`SELECT 1`;",
    },
  ],
  [
    {
      nombre: "$queryRaw en un repositorio",
      ruta: "src/server/spaces/space.repo.ts",
      codigo: "export const x = (db: any) => db.$queryRaw`SELECT 1`;",
    },
    {
      nombre: "$queryRaw en la capa db",
      ruta: "src/server/shared/db/locks.ts",
      codigo: "export const x = (db: any) => db.$queryRaw`SELECT 1 FOR UPDATE`;",
    },
    {
      nombre: "$queryRaw en una prueba de integración",
      ruta: "tests/integration/a.test.ts",
      codigo: "export const x = (db: any) => db.$queryRaw`SELECT 1`;",
    },
  ],
);

pruebaDe(
  "ARQ-09",
  "prohibido .only",
  [
    { nombre: "it.only", ruta: "src/domain/a.test.ts", codigo: 'it.only("a", () => {});' },
    { nombre: "describe.only", ruta: "tests/a.test.ts", codigo: 'describe.only("a", () => {});' },
    { nombre: "test.only", ruta: "src/server/a.test.ts", codigo: 'test.only("a", () => {});' },
  ],
  [
    { nombre: "it normal", ruta: "src/domain/a.test.ts", codigo: 'it("a", () => {});' },
    {
      nombre: "una propiedad llamada only en un objeto",
      ruta: "src/domain/a.ts",
      codigo: "export const x = { only: true };",
    },
  ],
);

pruebaDe(
  "ARQ-10",
  "el driver pg solo en tests/ (en src/server/shared/db, solo sus tipos)",
  [
    {
      nombre: "servicio importa pg",
      ruta: "src/server/spaces/space.service.ts",
      codigo: 'import { Pool } from "pg";\nexport const x = Pool;',
    },
    {
      nombre: "Route Handler importa pg",
      ruta: "src/app/api/v1/spaces/route.ts",
      codigo: 'import pg from "pg";\nexport const x = pg;',
    },
    {
      nombre: "repositorio importa un tipo de pg (tampoco: recibe tx)",
      ruta: "src/server/spaces/space.repo.ts",
      codigo: 'import type { PoolClient } from "pg";\nexport type X = PoolClient;',
    },
    {
      nombre: "dominio importa pg",
      ruta: "src/domain/a.ts",
      codigo: 'import { Client } from "pg";\nexport const x = Client;',
    },
    {
      nombre: "servicio importa el driver postgres",
      ruta: "src/server/spaces/space.service.ts",
      codigo: 'import postgres from "postgres";\nexport const x = postgres;',
    },
    {
      nombre:
        "la capa de base de datos importa el VALOR de pg (F4-04a: el pool lo crea el adaptador)",
      ruta: "src/server/shared/db/pool.ts",
      codigo: 'import { Pool } from "pg";\nexport const x = Pool;',
    },
    {
      nombre: "locks.ts importa pg",
      ruta: "src/server/shared/db/locks.ts",
      codigo: 'import pg from "pg";\nexport const x = pg;',
    },
  ],
  [
    {
      nombre: "la capa de base de datos importa solo el TIPO de pg",
      ruta: "src/server/shared/db/client.ts",
      codigo: 'import type { PoolConfig } from "pg";\nexport type X = PoolConfig;',
    },
    {
      nombre: "prueba de integración importa pg",
      ruta: "tests/integration/db/a.test.ts",
      codigo: 'import { Pool } from "pg";\nexport const x = Pool;',
    },
  ],
);

describe("regla de sintaxis: ninguna regla se pisa con otra", () => {
  it("un mismo archivo recibe a la vez ARQ-03, ARQ-05 y ARQ-06 (los bloques no se reemplazan entre sí)", async () => {
    const ids = await reglasDeArquitectura(
      "src/server/spaces/space.service.ts",
      '"use server";\nimport { PrismaClient } from "@prisma/client";\nexport const x = (db: any) => db.$transaction(async () => {});\nexport const y = PrismaClient;',
    );
    expect(ids).toEqual(expect.arrayContaining(["ARQ-03", "ARQ-05", "ARQ-06"]));
  });
});

// ---------------------------------------------------------------------------
// Promesas (reglas con tipos): una escritura sin `await` falla en silencio.
// ---------------------------------------------------------------------------
const FLOTANTE = "@typescript-eslint/no-floating-promises";
const MAL_USADA = "@typescript-eslint/no-misused-promises";

describe("PROM-01 promesa sin await (no-floating-promises)", () => {
  const fallan: [string, string][] = [
    ["llamada async sin await", "async function a() {}\nexport async function b() { a(); }"],
    [
      "escritura dentro de un bloqueo de espacio sin await (el caso que preocupa)",
      [
        "declare function withSpaceLock(id: string, f: (tx: object) => Promise<void>): Promise<void>;",
        "declare function actualizarSaldo(tx: object): Promise<void>;",
        "export async function registrar() {",
        '  await withSpaceLock("espacio", async (tx) => {',
        "    actualizarSaldo(tx);",
        "  });",
        "}",
      ].join("\n"),
    ],
    [
      "withSpaceLock en sí mismo sin await",
      [
        "declare function withSpaceLock(id: string, f: () => Promise<void>): Promise<void>;",
        'export async function registrar() { withSpaceLock("espacio", async () => {}); }',
      ].join("\n"),
    ],
    ["then sin manejar el error", "export function a() { Promise.resolve(1).then(() => {}); }"],
  ];
  const pasan: [string, string][] = [
    ["con await", "async function a() {}\nexport async function b() { await a(); }"],
    ["con return", "async function a() {}\nexport function b() { return a(); }"],
    ["con void explícito", "async function a() {}\nexport function b() { void a(); }"],
    [
      "then con catch",
      "export function a() { Promise.resolve(1).then(() => {}).catch(() => {}); }",
    ],
    [
      "Promise.all con await",
      "async function a() {}\nexport async function b() { await Promise.all([a(), a()]); }",
    ],
  ];
  for (const [nombre, codigo] of fallan) {
    it(`debe fallar: ${nombre}`, async () => {
      expect(await reglasConTipos(codigo)).toContain(FLOTANTE);
    });
  }
  for (const [nombre, codigo] of pasan) {
    it(`debe pasar: ${nombre}`, async () => {
      expect(await reglasConTipos(codigo)).not.toContain(FLOTANTE);
    });
  }
});

pruebaDe(
  "ARQ-11",
  "@supabase/* solo en src/server/shared/auth (EN-11, D-06)",
  [
    {
      nombre: "componente de React importa el cliente de Supabase",
      ruta: "src/app/plan/page.tsx",
      codigo:
        'import { createBrowserClient } from "@supabase/ssr";\nexport const x = createBrowserClient;',
    },
    {
      nombre: "Route Handler crea su propio cliente",
      ruta: "src/app/api/v1/auth/login/route.ts",
      codigo:
        'import { createServerClient } from "@supabase/ssr";\nexport const x = createServerClient;',
    },
    {
      nombre: "servicio importa supabase-js",
      ruta: "src/server/spaces/space.service.ts",
      codigo:
        'import { createClient } from "@supabase/supabase-js";\nexport const x = createClient;',
    },
    {
      nombre: "el proxy importa @supabase/ssr directamente",
      ruta: "src/proxy.ts",
      codigo:
        'import { createServerClient } from "@supabase/ssr";\nexport const x = createServerClient;',
    },
    {
      nombre: "subruta de un paquete de Supabase",
      ruta: "src/server/shared/db/x.ts",
      codigo: 'import { x } from "@supabase/ssr/dist/main/utils";\nexport const y = x;',
    },
  ],
  [
    {
      nombre: "el módulo de Auth",
      ruta: "src/server/shared/auth/cliente-auth.ts",
      codigo:
        'import { createServerClient } from "@supabase/ssr";\nexport const x = createServerClient;',
    },
    {
      nombre: "una prueba",
      ruta: "tests/auth-local/sesion-real.test.ts",
      codigo:
        'import { createClient } from "@supabase/supabase-js";\nexport const x = createClient;',
    },
    {
      nombre: "el proxy usa el módulo de Auth",
      ruta: "src/proxy.ts",
      codigo:
        'import { refrescarSiHaceFalta } from "@/server/shared/auth/refresco";\nexport const x = refrescarSiHaceFalta;',
    },
  ],
);

describe("PROM-02 promesa donde se espera un valor o una función sin resultado (no-misused-promises)", () => {
  it("debe fallar: async dentro de forEach (nadie espera su resultado)", async () => {
    const codigo =
      "export function a() { [1, 2].forEach(async (n) => { await Promise.resolve(n); }); }";
    expect(await reglasConTipos(codigo)).toContain(MAL_USADA);
  });
  it("debe fallar: promesa usada como condición (siempre es verdadera)", async () => {
    const codigo =
      "async function ok() { return false; }\nexport function a() { if (ok()) { return 1; } return 0; }";
    expect(await reglasConTipos(codigo)).toContain(MAL_USADA);
  });
  it("debe pasar: for...of con await", async () => {
    const codigo =
      "export async function a() { for (const n of [1, 2]) { await Promise.resolve(n); } }";
    expect(await reglasConTipos(codigo)).not.toContain(MAL_USADA);
  });
  it("debe pasar: manejador async en un atributo JSX (normal en React)", async () => {
    const codigo =
      "export const B = () => <button onClick={async () => { await Promise.resolve(); }} />;";
    expect(await reglasConTipos(codigo, "tests/lint/_tipos-jsx.tsx")).not.toContain(MAL_USADA);
  });
});

// F6-01a (casos 24 y 34): la interfaz no toca el servidor, no usa fetch fuera del cliente y no guarda nada en el navegador.
pruebaDe(
  "ARQ-12",
  "src/app (salvo la API) no importa @/server",
  [
    {
      nombre: "una página importa un servicio",
      ruta: "src/app/plan/plan.tsx",
      codigo:
        'import { listar } from "@/server/cuentas/cuentas.service";\nexport const x = listar;',
    },
    {
      nombre: "import de la raíz del servidor",
      ruta: "src/app/_cliente/api.ts",
      codigo: 'import { x } from "@/server";\nexport const y = x;',
    },
    {
      nombre: "ruta relativa al servidor",
      ruta: "src/app/entrar/formulario.tsx",
      codigo: 'import { x } from "../../server/shared/reloj";\nexport const y = x;',
    },
    {
      nombre: "import de solo tipo",
      ruta: "src/app/plan/plan.tsx",
      codigo: 'import type { T } from "@/server/shared/http/problem";\nexport type U = T;',
    },
  ],
  [
    {
      nombre: "la API sí puede (es el servidor)",
      ruta: "src/app/api/v1/health/route.ts",
      codigo: 'import { x } from "@/server/shared/reloj";\nexport const y = x;',
    },
    {
      nombre: "los contratos son de todos",
      ruta: "src/app/_cliente/api.ts",
      codigo: 'import { RUTAS } from "@/contracts/shared/routes";\nexport const y = RUTAS;',
    },
    {
      nombre: "una carpeta de la interfaz que se llama parecido",
      ruta: "src/app/plan/plan.tsx",
      codigo: 'import { x } from "./servidor-falso";\nexport const y = x;',
    },
    {
      nombre: "una prueba fuera de src/app",
      ruta: "tests/politicas/cliente.test.ts",
      codigo: 'import { x } from "@/server/shared/reloj";\nexport const y = x;',
    },
  ],
);

pruebaDe(
  "ARQ-13",
  "src/app no usa fetch salvo en el cliente (api.ts)",
  [
    {
      nombre: "fetch directo en una pantalla",
      ruta: "src/app/plan/plan.tsx",
      codigo: 'export const x = () => fetch("/api/v1/me");',
    },
    {
      nombre: "window.fetch",
      ruta: "src/app/plan/plan.tsx",
      codigo: 'export const x = () => window.fetch("/api/v1/me");',
    },
    {
      nombre: "globalThis.fetch",
      ruta: "src/app/_cliente/consultas.ts",
      codigo: 'export const x = () => globalThis.fetch("/api/v1/me");',
    },
    {
      nombre: "fetch en un archivo de _cliente que no es api.ts",
      ruta: "src/app/_cliente/otro.ts",
      codigo: 'export const x = () => fetch("/api/v1/me");',
    },
    {
      nombre: "una prueba dentro de src/app",
      ruta: "src/app/_cliente/otro.test.ts",
      codigo: 'export const x = () => fetch("/api/v1/me");',
    },
  ],
  [
    {
      nombre: "api.ts es el único lugar",
      ruta: "src/app/_cliente/api.ts",
      codigo: 'export const x = () => fetch("/api/v1/me");',
    },
    {
      nombre: "window.fetch en api.ts",
      ruta: "src/app/_cliente/api.ts",
      codigo: 'export const x = () => window.fetch("/api/v1/me");',
    },
    {
      nombre: "un método que se llama parecido",
      ruta: "src/app/plan/plan.tsx",
      codigo: "export const x = (c: { fetchQuery: () => void }) => c.fetchQuery();",
    },
    {
      nombre: "fuera de src/app (las pruebas de tests/)",
      ruta: "tests/staging/_cliente.ts",
      codigo: 'export const x = () => fetch("/api/v1/me");',
    },
  ],
);

pruebaDe(
  "ARQ-14",
  "src/app no guarda nada en el navegador (ni persistencia de TanStack)",
  [
    {
      nombre: "localStorage",
      ruta: "src/app/plan/plan.tsx",
      codigo: 'export const x = () => localStorage.setItem("a", "b");',
    },
    {
      nombre: "window.localStorage",
      ruta: "src/app/plan/plan.tsx",
      codigo: 'export const x = () => window.localStorage.getItem("a");',
    },
    {
      nombre: "sessionStorage",
      ruta: "src/app/_cliente/consultas.ts",
      codigo: 'export const x = () => sessionStorage.getItem("a");',
    },
    {
      nombre: "indexedDB",
      ruta: "src/app/plan/plan.tsx",
      codigo: 'export const x = () => indexedDB.open("a");',
    },
    {
      nombre: "persistencia de TanStack (cliente React)",
      ruta: "src/app/_cliente/proveedor.tsx",
      codigo:
        'import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";\nexport const x = PersistQueryClientProvider;',
    },
    {
      nombre: "persistencia de TanStack (núcleo)",
      ruta: "src/app/_cliente/consultas.ts",
      codigo:
        'import { persistQueryClient } from "@tanstack/query-persist-client-core";\nexport const x = persistQueryClient;',
    },
    {
      nombre: "persistidor en localStorage de TanStack",
      ruta: "src/app/_cliente/consultas.ts",
      codigo:
        'import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";\nexport const x = createSyncStoragePersister;',
    },
  ],
  [
    {
      nombre: "TanStack Query sin persistencia",
      ruta: "src/app/_cliente/consultas.ts",
      codigo: 'import { QueryClient } from "@tanstack/react-query";\nexport const x = QueryClient;',
    },
    {
      nombre: "una variable que se llama parecido",
      ruta: "src/app/plan/plan.tsx",
      codigo: "export const almacenamientoLocal = 1;",
    },
    {
      nombre: "fuera de src/app",
      ruta: "tests/e2e/sesion.spec.ts",
      codigo: 'export const x = () => localStorage.getItem("a");',
    },
  ],
);

describe("F6-01a · las reglas de src/app se suman a las de todo src, no las reemplazan", () => {
  it("un archivo de la interfaz recibe a la vez ARQ-03, ARQ-05, ARQ-12, ARQ-13 y ARQ-14", async () => {
    const ids = await reglasDeArquitectura(
      "src/app/plan/plan.tsx",
      '"use server";\nimport { PrismaClient } from "@prisma/client";\nimport { x } from "@/server/shared/reloj";\nexport const a = [PrismaClient, x, fetch("/a"), localStorage];',
    );
    expect(ids).toEqual(expect.arrayContaining(["ARQ-03", "ARQ-05", "ARQ-12", "ARQ-13", "ARQ-14"]));
  });
  it("la API conserva sus reglas (ARQ-04) y no recibe las de la interfaz", async () => {
    const ids = await reglasDeArquitectura(
      "src/app/api/v1/x/route.ts",
      'import { headers } from "next/headers";\nimport { x } from "@/server/shared/reloj";\nexport const a = [headers, x];',
    );
    expect(ids).toContain("ARQ-04");
    expect(ids).not.toContain("ARQ-12");
  });
});
