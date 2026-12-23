/**
 * Política de los workflows de GitHub Actions y de Dependabot (F4-02, G3-H4, R56).
 *
 * El CI llegará a tener secretos de producción (DB_OWNER_URL en F4-03, VERCEL_TOKEN en F4-06,
 * la clave de B2 en F5-07). Una acción de terceros comprometida los leería. Estas reglas no
 * dependen de que alguien las recuerde: si un workflow las rompe, esta prueba falla, y con ella
 * `pnpm test` (pre-push y CI).
 *
 *   WF-01  toda acción fijada por SHA completo, con la versión en un comentario
 *   WF-02  nada de pull_request_target ni workflow_run
 *   WF-03  permisos mínimos: `contents: read` a nivel raíz y ningún permiso de escritura
 *   WF-04  actions/checkout siempre con persist-credentials: false
 *   WF-05  forma de backup.yml: cron, environment: backup, sin npm, timeout ≤ 15, sin cancelar, pings, sin set -x (F5-07b)
 *   WF-06  solo backup.yml usa `environment: backup`, y backup.yml no usa `production` (F5-07b)
 *   WF-07  el job e2e de ci.yml corre rls, signup-gate e invitacion-registro con EXPECT_SUPABASE_ROLES=1,
 *          en un paso posterior a auth-local (F5-07d3, caso 18)
 *   WF-08  el reparto del job e2e no deja pruebas sin correr: partes 1..N, total de `strategy.job-total`,
 *          sin fail-fast, auth-local y los roles de Supabase en la parte 1, y `ci-ok` exige el job (R89)
 *
 * Igual que las reglas ARQ-xx: cada regla tiene un caso que DEBE fallar sobre un texto de ejemplo.
 * Si un workflow necesita de verdad un permiso de escritura, se cambia WF-03 y su caso en el mismo
 * commit, con un ADR que diga por qué.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR_WORKFLOWS = join(process.cwd(), ".github", "workflows");
const DEPENDABOT = join(process.cwd(), ".github", "dependabot.yml");

/** Violaciones de un workflow. Lista vacía = cumple. */
function violaciones(texto: string): string[] {
  const t = texto.replace(/\r\n/g, "\n");
  const v: string[] = [];

  t.split("\n").forEach((linea, i) => {
    const n = i + 1;

    const uses = /^\s*(?:-\s*)?uses:\s*(\S+)(.*)$/.exec(linea);
    if (uses) {
      const ref = uses[1] ?? "";
      const resto = uses[2] ?? "";
      if (!ref.startsWith("./")) {
        if (!/@[0-9a-f]{40}$/.test(ref)) {
          v.push(`línea ${n}: "${ref}" no está fijada por SHA completo (WF-01)`);
        } else if (!/^\s*#\s*v?\d/.test(resto)) {
          v.push(`línea ${n}: "${ref}" no lleva la versión en un comentario (WF-01)`);
        }
      }
    }

    if (/^\s*(pull_request_target|workflow_run)\s*:/.test(linea)) {
      v.push(`línea ${n}: trigger prohibido (WF-02)`);
    }

    if (/^\s*[a-z-]+:\s*write\s*$/.test(linea)) {
      v.push(`línea ${n}: permiso de escritura (WF-03)`);
    }
  });

  if (!/^permissions:\n\s+contents: read\n/m.test(t)) {
    v.push("falta `permissions:` con `contents: read` a nivel raíz (WF-03)");
  }

  // Los comentarios no cuentan: la cabecera de un workflow puede nombrar la regla.
  const sinComentarios = t
    .split("\n")
    .filter((linea) => !/^\s*#/.test(linea))
    .join("\n");
  const checkouts = (sinComentarios.match(/uses:\s*actions\/checkout@/g) ?? []).length;
  const sinCredenciales = (sinComentarios.match(/persist-credentials:\s*false/g) ?? []).length;
  if (checkouts !== sinCredenciales) {
    v.push(`hay ${checkouts} checkout y ${sinCredenciales} con persist-credentials: false (WF-04)`);
  }

  return v;
}

/** Texto sin las líneas de comentario (la cabecera de un workflow puede nombrar lo prohibido). */
function sinComentarios(texto: string): string {
  return texto
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((linea) => !/^\s*#/.test(linea))
    .join("\n");
}

/**
 * WF-05 · forma del respaldo diario (F5-07b, caso 8): `backup.yml` lleva secretos de producción y
 * de B2, así que sus reglas son fijas. Lista vacía = cumple.
 */
function violacionesBackup(texto: string): string[] {
  const t = sinComentarios(texto);
  const v: string[] = [];

  // F5-07d3 [c20]: cada 6 horas (02:17, 08:17, 14:17 y 20:17 UTC) y NINGÚN otro cron: un segundo horario
  // movería el hueco máximo entre respaldos sin que nadie lo note.
  if (!/^\s*-\s*cron:\s*['"]17 2,8,14,20 \* \* \*['"]\s*$/m.test(t))
    v.push("falta `cron: '17 2,8,14,20 * * *'` (WF-05a)");
  if ((t.match(/\bcron:/g) ?? []).length !== 1) v.push("debe haber exactamente un `cron` (WF-05a)");
  if (!/^\s*workflow_dispatch:/m.test(t)) v.push("falta `workflow_dispatch` (WF-05b)");
  if (!/^\s*environment:\s*backup\s*$/m.test(t)) v.push("falta `environment: backup` (WF-05c)");
  if (/\bnpm\b|\bpnpm\b/.test(t))
    v.push("usa npm o pnpm: el respaldo no instala dependencias (WF-05d)");
  if (!/^permissions:\n\s+contents: read\s*$/m.test(t))
    v.push("falta `permissions: contents: read` (WF-05e)");

  const trabajos = (t.match(/^\s+runs-on:/gm) ?? []).length;
  const plazos = [...t.matchAll(/^\s+timeout-minutes:\s*(\d+)\s*$/gm)].map((m) => Number(m[1]));
  if (trabajos === 0 || plazos.length !== trabajos || plazos.some((p) => p > 15)) {
    v.push("cada job necesita `timeout-minutes` ≤ 15 (WF-05f)");
  }

  if (!/^concurrency:/m.test(t)) v.push("falta `concurrency` (WF-05g)");
  if (/cancel-in-progress:\s*true/.test(t) || !/cancel-in-progress:\s*false/.test(t)) {
    v.push(
      "`concurrency` debe llevar `cancel-in-progress: false`: no se cancela un respaldo en curso (WF-05g)",
    );
  }

  // El ping de éxito es el penúltimo paso y el de fallo (`/fail`, `if: failure()`) el último.
  const pasos = t.split(/^ {6}- /m).slice(1);
  const ultimo = pasos[pasos.length - 1] ?? "";
  const penultimo = pasos[pasos.length - 2] ?? "";
  if (!/if:\s*failure\(\)/.test(ultimo) || !/HC_PING_URL\}\/fail"/.test(ultimo)) {
    v.push("el último paso debe ser el ping `/fail` con `if: failure()` (WF-05h)");
  }
  if (!/HC_PING_URL\}"\s*$/.test(penultimo.trim()) || /\/fail|if:/.test(penultimo)) {
    v.push("el penúltimo paso debe ser el ping de éxito, sin condición (WF-05h)");
  }
  const iSubida = pasos.findIndex((p) => /subir\.sh/.test(p));
  if (iSubida === -1 || iSubida >= pasos.length - 2) {
    v.push("el ping de éxito va después de la subida a B2 (WF-05h)");
  }

  if (/\b(?:set|bash|sh)\b(?:\s+-[a-zA-Z]+)*\s+-[a-zA-Z]*x|xtrace/.test(t))
    v.push("`set -x` imprimiría secretos (WF-05i)");
  if (
    /\becho\b[^\n]*(secrets\.|DB_OWNER_URL|DB_URL|DB_CA_CERT|AGE_RECIPIENT|B2_KEY_ID|B2_APP_KEY|HC_PING_URL)/.test(
      t,
    )
  ) {
    v.push("un `echo` nombra un secreto (WF-05i)");
  }
  return v;
}

/**
 * WF-06 · el nombre del environment (F5-07b, caso 9): solo `backup.yml` usa `environment: backup`
 * (secretos sin revisores), y `backup.yml` nunca usa `production` (con aprobación manual).
 */
function violacionesEnvironment(archivos: { nombre: string; texto: string }[]): string[] {
  const v: string[] = [];
  for (const { nombre, texto } of archivos) {
    const t = sinComentarios(texto);
    // Forma escalar (`environment: backup`) y de objeto (`environment:\n  name: backup`).
    const usa = (nombreEnv: string) =>
      new RegExp(
        `^\\s*environment:(?:\\s*['"]?${nombreEnv}['"]?\\s*$|\\s*\\n\\s*name:\\s*['"]?${nombreEnv}['"]?\\s*$)`,
        "m",
      ).test(t);
    const usaBackup = usa("backup");
    const usaProduction = usa("production");
    if (nombre !== "backup.yml" && usaBackup)
      v.push(`${nombre} usa \`environment: backup\` (WF-06)`);
    if (nombre === "backup.yml" && usaProduction)
      v.push("backup.yml usa `environment: production` (WF-06)");
  }
  return v;
}

/**
 * WF-07 · el job `e2e` de ci.yml corre las tres pruebas de la base que solo tienen sentido con los roles de
 * Supabase (rls, signup-gate, invitacion-registro) con `EXPECT_SUPABASE_ROLES: "1"`, en un paso POSTERIOR
 * al de `auth-local` (F5-07d3, caso 18). Sin ese paso, en el PG17 del CI esas secciones se omiten en silencio.
 */
const ARCHIVOS_ROLES = ["rls", "signup-gate", "invitacion-registro"];
function violacionesE2e(texto: string): string[] {
  const t = sinComentarios(texto);
  const trabajo = /^ {2}e2e:\n([\s\S]*?)(?=^ {2}[a-z][\w-]*:\n|(?![\s\S]))/m.exec(t)?.[1];
  if (!trabajo) return ["no hay un job `e2e` (WF-07)"];
  const pasos = trabajo.split(/^ {6}- /m).slice(1);
  const iAuth = pasos.findIndex((p) => /pnpm test:auth-local/.test(p));
  if (iAuth === -1) return ["el job e2e no corre `pnpm test:auth-local` (WF-07)"];
  const despues = pasos.slice(iAuth + 1);
  const paso = despues.find(
    (p) => /EXPECT_SUPABASE_ROLES:\s*"1"/.test(p) && /--project integration/.test(p),
  );
  if (!paso) {
    return [
      'falta un paso después de auth-local con `EXPECT_SUPABASE_ROLES: "1"` y `--project integration` (WF-07)',
    ];
  }
  return ARCHIVOS_ROLES.filter(
    (a) => !new RegExp(`tests/integration/db/${a}\\.test\\.ts`).test(paso),
  ).map((a) => `el paso de roles de Supabase no corre ${a} (WF-07)`);
}

const CI_E2E_VALIDO = `name: CI
jobs:
  verificar:
    steps:
      - run: pnpm test
  e2e:
    steps:
      - name: Auth real local (auth-local)
        run: pnpm test:auth-local
      - name: Pruebas de la base con los roles de Supabase
        env:
          EXPECT_SUPABASE_ROLES: "1"
        run: pnpm exec vitest run --project integration tests/integration/db/rls.test.ts tests/integration/db/signup-gate.test.ts tests/integration/db/invitacion-registro.test.ts
      - run: pnpm build
  ci-ok:
    steps:
      - run: echo ok
`;

const SHA = "3d3c42e5aac5ba805825da76410c181273ba90b1";

const BACKUP_VALIDO = `name: Respaldo
on:
  schedule:
    - cron: '17 2,8,14,20 * * *'
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: respaldo
  cancel-in-progress: false
jobs:
  respaldo:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    environment: backup
    steps:
      - name: Subir
        run: bash scripts/backup/subir.sh "\${archivo}"
      - name: Ping de éxito
        run: curl -fsS -o /dev/null "\${HC_PING_URL}"
      - name: Ping de fallo
        if: failure()
        run: curl -fsS -o /dev/null "\${HC_PING_URL}/fail"
`;

const VALIDO = `name: x
permissions:
  contents: read
jobs:
  a:
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
        with:
          persist-credentials: false
`;

describe("workflows reales", () => {
  it("existen ci.yml y nightly.yml", () => {
    expect(existsSync(join(DIR_WORKFLOWS, "ci.yml"))).toBe(true);
    expect(existsSync(join(DIR_WORKFLOWS, "nightly.yml"))).toBe(true);
  });

  const archivos = existsSync(DIR_WORKFLOWS)
    ? readdirSync(DIR_WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))
    : [];

  it.each(archivos)("%s cumple WF-01 a WF-04", (archivo) => {
    expect(violaciones(readFileSync(join(DIR_WORKFLOWS, archivo), "utf8"))).toEqual([]);
  });
});

describe("las reglas fallan cuando deben", () => {
  it("el caso válido pasa", () => {
    expect(violaciones(VALIDO)).toEqual([]);
  });

  it("WF-01: acción con etiqueta en lugar de SHA", () => {
    const malo = VALIDO.replace(`@${SHA} # v7.0.1`, "@v7");
    expect(violaciones(malo).join("\n")).toContain("WF-01");
  });

  it("WF-01: SHA abreviado", () => {
    const malo = VALIDO.replace(SHA, SHA.slice(0, 7));
    expect(violaciones(malo).join("\n")).toContain("WF-01");
  });

  it("WF-01: SHA sin el comentario con la versión", () => {
    const malo = VALIDO.replace(" # v7.0.1", "");
    expect(violaciones(malo).join("\n")).toContain("WF-01");
  });

  it("WF-02: pull_request_target", () => {
    expect(violaciones(`on:\n  pull_request_target:\n${VALIDO}`).join("\n")).toContain("WF-02");
  });

  it("WF-02: workflow_run", () => {
    expect(violaciones(`on:\n  workflow_run:\n${VALIDO}`).join("\n")).toContain("WF-02");
  });

  it("WF-03: sin permissions a nivel raíz", () => {
    const malo = VALIDO.replace("permissions:\n  contents: read\n", "");
    expect(violaciones(malo).join("\n")).toContain("WF-03");
  });

  it("WF-03: permiso de escritura", () => {
    const malo = VALIDO.replace("contents: read", "contents: read\n  id-token: write");
    expect(violaciones(malo).join("\n")).toContain("WF-03");
  });

  it("WF-04: un comentario que nombra persist-credentials no sustituye al paso", () => {
    const malo = VALIDO.replace(
      "        with:\n          persist-credentials: false\n",
      "        # persist-credentials: false\n",
    );
    expect(violaciones(malo).join("\n")).toContain("WF-04");
  });

  it("WF-04: checkout sin persist-credentials: false", () => {
    const malo = VALIDO.replace("        with:\n          persist-credentials: false\n", "");
    expect(violaciones(malo).join("\n")).toContain("WF-04");
  });
});

describe("respaldo diario: WF-05 y WF-06 (F5-07b, casos 8 y 9)", () => {
  const leer = (nombre: string) => readFileSync(join(DIR_WORKFLOWS, nombre), "utf8");
  const reales = existsSync(DIR_WORKFLOWS)
    ? readdirSync(DIR_WORKFLOWS)
        .filter((f) => /\.ya?ml$/.test(f))
        .map((nombre) => ({ nombre, texto: leer(nombre) }))
    : [];
  const quita = (texto: string, de: string, a = "") => {
    expect(texto).toContain(de); // la mutación del ejemplo tiene que aplicarse
    return texto.replace(de, a);
  };

  it("RN-F5-07b [c8] backup.yml existe y cumple WF-05", () => {
    expect(existsSync(join(DIR_WORKFLOWS, "backup.yml"))).toBe(true);
    expect(violacionesBackup(leer("backup.yml"))).toEqual([]);
  });

  it("RN-F5-07b [c9] ningún otro workflow usa environment: backup y backup.yml no usa production (WF-06)", () => {
    expect(reales.map((r) => r.nombre)).toContain("backup.yml");
    expect(violacionesEnvironment(reales)).toEqual([]);
  });

  it("[c8] el ejemplo válido pasa WF-05", () => {
    expect(violacionesBackup(BACKUP_VALIDO)).toEqual([]);
  });

  it.each([
    ["WF-05a", "cron distinto", (t: string) => quita(t, "'17 2,8,14,20 * * *'", "'0 3 * * *'")],
    [
      "WF-05a",
      "el cron viejo, una vez al día",
      (t: string) => quita(t, "'17 2,8,14,20 * * *'", "'17 8 * * *'"),
    ],
    [
      "WF-05a",
      "un segundo cron",
      (t: string) =>
        quita(
          t,
          "    - cron: '17 2,8,14,20 * * *'\n",
          "    - cron: '17 2,8,14,20 * * *'\n    - cron: '30 5 * * *'\n",
        ),
    ],
    ["WF-05b", "sin workflow_dispatch", (t: string) => quita(t, "  workflow_dispatch:\n")],
    [
      "WF-05c",
      "sin environment: backup",
      (t: string) => quita(t, "environment: backup", "environment: otro"),
    ],
    [
      "WF-05d",
      "pnpm install",
      (t: string) =>
        quita(t, "      - name: Subir\n", "      - run: pnpm install\n      - name: Subir\n"),
    ],
    [
      "WF-05d",
      "npm",
      (t: string) =>
        quita(t, "      - name: Subir\n", "      - run: npm ci\n      - name: Subir\n"),
    ],
    ["WF-05e", "sin permissions", (t: string) => quita(t, "permissions:\n  contents: read\n")],
    ["WF-05f", "sin timeout", (t: string) => quita(t, "    timeout-minutes: 15\n")],
    [
      "WF-05f",
      "timeout de 16",
      (t: string) => quita(t, "timeout-minutes: 15", "timeout-minutes: 16"),
    ],
    [
      "WF-05g",
      "sin concurrency",
      (t: string) => quita(t, "concurrency:\n  group: respaldo\n  cancel-in-progress: false\n"),
    ],
    [
      "WF-05g",
      "cancela la corrida en curso",
      (t: string) => quita(t, "cancel-in-progress: false", "cancel-in-progress: true"),
    ],
    [
      "WF-05h",
      "sin ping de fallo",
      (t: string) =>
        quita(
          t,
          '      - name: Ping de fallo\n        if: failure()\n        run: curl -fsS -o /dev/null "${HC_PING_URL}/fail"\n',
        ),
    ],
    [
      "WF-05h",
      "el ping de fallo sin if: failure()",
      (t: string) => quita(t, "        if: failure()\n"),
    ],
    [
      "WF-05h",
      "sin ping de éxito",
      (t: string) =>
        quita(
          t,
          '      - name: Ping de éxito\n        run: curl -fsS -o /dev/null "${HC_PING_URL}"\n',
        ),
    ],
    [
      "WF-05h",
      "el ping de éxito antes de la subida",
      (t: string) =>
        t.replace(/( {6}- name: Subir\n[^\n]*\n)( {6}- name: Ping de éxito\n[^\n]*\n)/, "$2$1"),
    ],
    [
      "WF-05i",
      "set -x",
      (t: string) =>
        quita(t, "run: bash scripts/backup/subir.sh", "run: set -x; bash scripts/backup/subir.sh"),
    ],
    [
      "WF-05i",
      "echo de un secreto",
      (t: string) =>
        quita(
          t,
          "      - name: Subir\n",
          '      - run: echo "${{ secrets.B2_APP_KEY }}"\n      - name: Subir\n',
        ),
    ],
  ])("[c8] %s falla: %s", (regla, _desc, muta) => {
    expect(violacionesBackup(muta(BACKUP_VALIDO)).join("\n")).toContain(regla);
  });

  it("[c8] los comentarios no cuentan: nombrar npm o set -x en la cabecera no falla", () => {
    expect(violacionesBackup(`# no usa npm ni set -x\n${BACKUP_VALIDO}`)).toEqual([]);
  });

  it("[c9] otro workflow con environment: backup falla (WF-06)", () => {
    const otro = { nombre: "ci.yml", texto: "jobs:\n  a:\n    environment: backup\n" };
    expect(
      violacionesEnvironment([otro, { nombre: "backup.yml", texto: BACKUP_VALIDO }]).join("\n"),
    ).toContain("WF-06");
  });

  it("[c9] backup.yml con environment: production falla (WF-06)", () => {
    const malo = quita(BACKUP_VALIDO, "environment: backup", "environment: production");
    expect(violacionesEnvironment([{ nombre: "backup.yml", texto: malo }]).join("\n")).toContain(
      "WF-06",
    );
  });

  it("[c9] la forma de objeto `environment: name: backup` en otro workflow también falla", () => {
    const otro = { nombre: "x.yml", texto: "jobs:\n  a:\n    environment:\n      name: backup\n" };
    expect(violacionesEnvironment([otro]).join("\n")).toContain("WF-06");
  });

  it("[c8] bash -x también cuenta como set -x", () => {
    const malo = quita(
      BACKUP_VALIDO,
      "run: bash scripts/backup/subir.sh",
      "run: bash -x scripts/backup/subir.sh",
    );
    expect(violacionesBackup(malo).join("\n")).toContain("WF-05i");
  });

  it.each(["set -e -x", "bash -e -x", "set -o xtrace"])("[c8] %s cuenta como set -x", (forma) => {
    const malo = quita(
      BACKUP_VALIDO,
      "run: bash scripts/backup/subir.sh",
      `run: ${forma}; bash scripts/backup/subir.sh`,
    );
    expect(violacionesBackup(malo).join("\n")).toContain("WF-05i");
  });

  it("[c9] el uso correcto pasa", () => {
    const otro = { nombre: "desplegar.yml", texto: "jobs:\n  a:\n    environment: production\n" };
    expect(violacionesEnvironment([otro, { nombre: "backup.yml", texto: BACKUP_VALIDO }])).toEqual(
      [],
    );
  });
});

describe("e2e con los roles de Supabase: WF-07 (F5-07d3, caso 18)", () => {
  const ci = readFileSync(join(DIR_WORKFLOWS, "ci.yml"), "utf8");
  const quita = (texto: string, de: string, a = "") => {
    expect(texto).toContain(de);
    return texto.replace(de, a);
  };

  it("[c18] ci.yml cumple WF-07", () => {
    expect(violacionesE2e(ci)).toEqual([]);
  });

  it("[c18] el ejemplo válido pasa", () => {
    expect(violacionesE2e(CI_E2E_VALIDO)).toEqual([]);
  });

  it.each([
    [
      "sin EXPECT_SUPABASE_ROLES",
      (t: string) => quita(t, '          EXPECT_SUPABASE_ROLES: "1"\n', ""),
    ],
    [
      "con EXPECT_SUPABASE_ROLES en 0",
      (t: string) => quita(t, 'EXPECT_SUPABASE_ROLES: "1"', 'EXPECT_SUPABASE_ROLES: "0"'),
    ],
    [
      "el paso entero quitado",
      (t: string) =>
        quita(
          t,
          / {6}- name: Pruebas de la base con los roles de Supabase\n[\s\S]*?(?= {6}- run: pnpm build)/.exec(
            t,
          )![0],
        ),
    ],
    ["sin rls", (t: string) => quita(t, " tests/integration/db/rls.test.ts", "")],
    ["sin signup-gate", (t: string) => quita(t, " tests/integration/db/signup-gate.test.ts", "")],
    [
      "sin invitacion-registro",
      (t: string) => quita(t, " tests/integration/db/invitacion-registro.test.ts", ""),
    ],
    [
      "el paso ANTES de auth-local",
      (t: string) =>
        t.replace(
          /( {6}- name: Auth real local \(auth-local\)\n[^\n]*\n)( {6}- name: Pruebas de la base[\s\S]*?)( {6}- run: pnpm build)/,
          "$2$1$3",
        ),
    ],
    ["sin auth-local", (t: string) => quita(t, "pnpm test:auth-local", "pnpm test:otra-cosa")],
    [
      "sin el proyecto integration",
      (t: string) => quita(t, "vitest run --project integration", "vitest run"),
    ],
  ])("[c18] falla: %s", (_desc, muta) => {
    expect(violacionesE2e(muta(CI_E2E_VALIDO)).join("\n")).toContain("WF-07");
  });

  it("[c18] un comentario que nombra EXPECT_SUPABASE_ROLES no sustituye al paso", () => {
    const malo = quita(
      CI_E2E_VALIDO,
      '          EXPECT_SUPABASE_ROLES: "1"\n',
      '          # EXPECT_SUPABASE_ROLES: "1"\n',
    );
    expect(violacionesE2e(malo).join("\n")).toContain("WF-07");
  });
});

/**
 * WF-08 · el reparto del job `e2e` (R89). El peligro es silencioso: con `parte: [1, 2]` y `--shard=…/3`, un tercio de
 * los E2E no correría y el CI seguiría en verde. Lista vacía = cumple.
 */
function violacionesReparto(texto: string): string[] {
  const t = sinComentarios(texto);
  const trabajo = /^ {2}e2e:\n([\s\S]*?)(?=^ {2}[a-z][\w-]*:\n|(?![\s\S]))/m.exec(t)?.[1];
  if (!trabajo) return ["no hay un job `e2e` (WF-08)"];
  const v: string[] = [];
  const [cabecera = "", ...pasos] = trabajo.split(/^ {6}- /m);

  const partes = /^ {8}parte: \[([\d, ]+)\]$/m.exec(cabecera)?.[1]?.split(",").map(Number) ?? [];
  if (partes.length < 2 || partes.some((p, i) => p !== i + 1))
    v.push("`parte` debe ser la lista 1, 2, …, N (WF-08a)");
  // Otra dimensión, `include` o `exclude` cambiarían `strategy.job-total` sin cambiar `parte`.
  const matriz = /^ {6}matrix:\n((?: {8}.*\n)*)/m.exec(cabecera)?.[1] ?? "";
  if ((matriz.match(/^ {8}\S/gm) ?? []).length !== 1)
    v.push("la matriz solo puede tener `parte` (WF-08a)");
  if (!/^ {6}fail-fast: false$/m.test(cabecera)) v.push("falta `fail-fast: false` (WF-08b)");
  if (/^ {4}if:/m.test(trabajo)) v.push("el job e2e no lleva `if` (WF-08c)");
  if (/continue-on-error:/.test(trabajo))
    v.push("nada del job e2e puede tolerar fallos con `continue-on-error` (WF-08c)");

  const e2e = pasos.filter((p) => /pnpm test:e2e/.test(p));
  const reparto =
    /^ {8}run: pnpm test:e2e --shard=\$\{\{ matrix\.parte \}\}\/\$\{\{ strategy\.job-total \}\}$/m;
  if (e2e.length !== 1 || !reparto.test(e2e[0] ?? ""))
    v.push("los E2E corren una vez, con `--shard=parte/strategy.job-total` (WF-08d)");
  // `if` puede ser la primera clave del paso (`- if: …`): el corte por pasos ya le quitó el guion.
  if (/^(?: {8})?if:/m.test(e2e[0] ?? "")) v.push("el paso de los E2E no lleva `if` (WF-08c)");

  for (const marca of [
    /^ {8}run: pnpm test:auth-local$/m,
    /EXPECT_SUPABASE_ROLES[\s\S]*^ {8}run: .*invitacion-registro\.test\.ts$/m,
  ]) {
    const paso = pasos.find((p) => marca.test(p)) ?? "";
    if (/^(?: {8})?if: (.*)$/m.exec(paso)?.[1] !== "matrix.parte == 1")
      v.push(`el paso de ${marca.source} corre completo en la parte 1 (WF-08e)`);
  }

  // `main` solo exige `ci-ok`: sin `if: always()`, un fallo lo dejaría saltado, y GitHub da por bueno un check saltado.
  const final = /^ {2}ci-ok:\n([\s\S]*?)(?=^ {2}[a-z][\w-]*:\n|(?![\s\S]))/m.exec(t)?.[1] ?? "";
  if (!/^ {4}if: always\(\)$/m.test(final)) v.push("`ci-ok` necesita `if: always()` (WF-08f)");
  if (!/^ {4}needs: \[(?:[^\]]*, )?e2e(?:, [^\]]*)?\]$/m.test(final))
    v.push("`ci-ok` necesita `e2e` en `needs` (WF-08f)");
  if (!/test "\$\{r\}" = "success" \|\| \{.*exit 1; \}$/m.test(final))
    v.push("`ci-ok` termina en error si un resultado no es `success` (WF-08f)");
  if (/continue-on-error:/.test(final)) v.push("`ci-ok` no tolera fallos (WF-08f)");
  return v;
}

describe("reparto de los E2E: WF-08 (R89)", () => {
  const ci = readFileSync(join(DIR_WORKFLOWS, "ci.yml"), "utf8").replace(/\r\n/g, "\n");
  const cambia = (de: string | RegExp, a: string) => (t: string) => {
    const r = t.replace(de, a);
    expect(r).not.toBe(t); // la mutación tiene que aplicarse
    return r;
  };
  const SHARD = "--shard=${{ matrix.parte }}/${{ strategy.job-total }}";

  it("ci.yml cumple WF-08", () => {
    expect(violacionesReparto(ci)).toEqual([]);
  });

  it.each([
    ["WF-08a", "falta una parte en medio", cambia(/parte: \[1, 2/, "parte: [1, 3")],
    ["WF-08a", "una sola parte", cambia(/parte: \[.*\]/, "parte: [1]")],
    ["WF-08a", "otra dimensión", cambia(/( {8}parte: .*\n)/, "$1        node: [24, 26]\n")],
    [
      "WF-08a",
      "exclude",
      cambia(/( {8}parte: .*\n)/, "$1        exclude:\n          - parte: 2\n"),
    ],
    ["WF-08b", "sin fail-fast: false", cambia("      fail-fast: false\n", "")],
    [
      "WF-08c",
      "el job tolera fallos",
      cambia("    strategy:\n", "    continue-on-error: true\n    strategy:\n"),
    ],
    [
      "WF-08c",
      "el paso de los E2E tolera fallos",
      cambia(/( {8}run: pnpm test:e2e)/, "        continue-on-error: true\n$1"),
    ],
    ["WF-08d", "total escrito a mano", cambia(SHARD, "--shard=${{ matrix.parte }}/4")],
    ["WF-08d", "sin --shard", cambia(` ${SHARD}`, "")],
    [
      "WF-08c",
      "el job con if",
      cambia("    strategy:\n", "    if: github.event_name == 'push'\n    strategy:\n"),
    ],
    [
      "WF-08c",
      "el paso de los E2E solo en una parte",
      cambia(/( {8}run: pnpm test:e2e)/, "        if: matrix.parte == 1\n$1"),
    ],
    [
      "WF-08c",
      "el mismo if como primera clave del paso",
      cambia(
        "- name: E2E (Playwright)\n",
        "- if: matrix.parte == 1\n        name: E2E (Playwright)\n",
      ),
    ],
    [
      "WF-08c",
      "auth-local tolera fallos",
      cambia(/( {8}run: pnpm test:auth-local)/, "        continue-on-error: true\n$1"),
    ],
    ["WF-08d", "un filtro tras el shard", cambia(SHARD, `${SHARD} --grep cuentas`)],
    [
      "WF-08d",
      "los E2E dos veces",
      cambia(/( {6}- name: E2E \(Playwright\)\n.*\n)/, "$1      - run: pnpm test:e2e\n"),
    ],
    [
      "WF-08e",
      "auth-local con filtro",
      cambia("run: pnpm test:auth-local", "run: pnpm test:auth-local -t uno"),
    ],
    [
      "WF-08e",
      "roles de Supabase con el fallo tapado",
      cambia("invitacion-registro.test.ts\n", "invitacion-registro.test.ts || true\n"),
    ],
    ["WF-08f", "ci-ok sin exit 1", cambia(" exit 1; }\n          done", " }\n          done")],
    [
      "WF-08f",
      "ci-ok tolera fallos",
      cambia("    needs: [verificar", "    continue-on-error: true\n    needs: [verificar"),
    ],
    ["WF-08f", "ci-ok sin always()", cambia("    if: always()\n    needs:", "    needs:")],
    ["WF-08f", "ci-ok sin e2e", cambia(/(needs: \[.*?)\be2e, /, "$1")],
    ["WF-08f", "ci-ok acepta cualquier resultado", cambia('= "success"', '!= "failure"')],
    [
      "WF-08e",
      "auth-local en una parte que no existe",
      cambia(/(auth-local\)\n {8}if: matrix\.parte ==) 1/, "$1 9"),
    ],
    [
      "WF-08e",
      "roles de Supabase en una parte que no existe",
      cambia(/(roles de Supabase\n {8}if: matrix\.parte ==) 1/, "$1 9"),
    ],
  ])("%s falla: %s", (regla, _desc, muta) => {
    expect(violacionesReparto(muta(ci)).join("\n")).toContain(regla);
  });
});

describe("dependabot.yml", () => {
  const texto = existsSync(DEPENDABOT) ? readFileSync(DEPENDABOT, "utf8") : "";

  it("cubre las acciones de GitHub (R56); npm está fuera por R62 (Node 26 no soportado)", () => {
    expect(texto).toMatch(/package-ecosystem:\s*github-actions/);
    expect(texto).not.toMatch(/^\s*-\s*package-ecosystem:\s*npm/m);
  });

  it("usa cooldown y ningún grupo con comodín (un grupo * anula el cooldown)", () => {
    expect(texto).toMatch(/cooldown:/);
    expect(texto).not.toMatch(/^\s*groups:/m);
  });
});
