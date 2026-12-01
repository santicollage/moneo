/**
 * F5-02 [c9] · Diferencial de saldos: la consulta SQL del repositorio y las funciones del dominio
 * (`src/domain/cuentas`) deben dar el MISMO saldo por cuenta, el mismo total y el mismo `byHolder`
 * para cualquier historial. Los movimientos se insertan por SQL como `moneo_app` (D1).
 *
 * Corridas: 25 por defecto (PR). La corrida nocturna x10 se pide con `PROP_DIFERENCIAL_RUNS=250`; hoy
 * `nightly.yml` no tiene base de datos, así que esa variable todavía no la pone nadie (ver reporte).
 * Siempre corren además los ejemplos fijos: transferencia hacia una cuenta archivada después, un gasto
 * anulado y montos en el máximo de A-1. Y se exige que el saldo llegue como `bigint`: con `SUM(...)`
 * sin `::bigint` llega un `Decimal` o un `string` y esta prueba falla.
 */
import { randomUUID } from "node:crypto";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import {
  agregados,
  saldoDeCuenta,
  totalesDeSaldos,
  type CuentaConSaldo,
  type MovimientoSaldo,
  type Titular,
} from "@/domain/cuentas";
import { formatCents } from "@/contracts/shared/money";
import { listarCuentas as listarRepo } from "@/server/accounts/accounts.repo";
import { sumasDelInvariante } from "@/server/shared/db/invariante";
import { withSpaceRead } from "@/server/shared/db/locks";
import { clientePrueba } from "./_mundo";

const MAX = 99_999_999_999n;
const p = clientePrueba();
afterAll(async () => {
  await p.$disconnect();
});

type CuentaH = {
  opening: bigint;
  holder: 0 | 1 | 2; // 0 = Ana, 1 = Beto, 2 = compartida
  archivada: boolean;
};
type MovH = Omit<MovimientoSaldo, "accountId" | "counterAccountId"> & {
  cuenta: number;
  contra: number | null;
};
type Historia = { cuentas: CuentaH[]; movimientos: MovH[] };

/** Crea un espacio nuevo con Ana y Beto, las cuentas y los movimientos de la historia. */
async function sembrar(h: Historia) {
  const ana = randomUUID();
  const beto = randomUUID();
  await p.profile.createMany({
    data: [
      // Zoe se inserta primero pero va después por nombre: el orden de `byHolder` no es el de inserción.
      { id: ana, displayName: "Zoe" },
      { id: beto, displayName: "Abel" },
    ],
  });
  const { id: spaceId } = await p.space.create({
    data: { kind: "shared", name: "Diferencial", createdById: ana },
    select: { id: true },
  });
  await p.membership.create({ data: { spaceId, profileId: ana, role: "owner" } });
  await p.membership.create({ data: { spaceId, profileId: beto, role: "collaborator" } });
  const { id: categoryId } = await p.category.create({
    data: {
      spaceId,
      group: "needs",
      name: "General",
      nameKey: "general",
      createdById: ana,
      updatedById: ana,
    },
    select: { id: true },
  });
  const ids = h.cuentas.map(() => randomUUID());
  await p.account.createMany({
    data: h.cuentas.map((c, i) => ({
      id: ids[i]!,
      spaceId,
      name: `Cuenta ${i}`,
      type: "cash" as const,
      holderKind: c.holder === 2 ? ("shared" as const) : ("member" as const),
      holderProfileId: c.holder === 0 ? ana : c.holder === 1 ? beto : null,
      openedOn: new Date("2026-01-01T00:00:00.000Z"),
      openingBalanceCents: c.opening,
      createdById: ana,
      updatedById: ana,
      archivedAt: c.archivada ? new Date() : null,
    })),
  });
  const hoy = new Date(
    `${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date())}T00:00:00.000Z`,
  );
  await p.movement.createMany({
    data: h.movimientos.map((m) => ({
      spaceId,
      kind: m.kind,
      direction: m.direction,
      amountCents: m.amountCents,
      accountId: ids[m.cuenta]!,
      counterAccountId: m.contra === null ? null : ids[m.contra]!,
      categoryId: m.kind === "expense" || m.kind === "refund" ? categoryId : null,
      occurredOn: hoy,
      createdById: ana,
      updatedById: ana,
      voidedAt: m.voided ? new Date() : null,
      voidedById: m.voided ? ana : null,
    })),
  });
  return { spaceId, ids, ana, beto };
}

/** Compara SQL (repositorio y servicio) contra el dominio para una historia. */
async function comparar(h: Historia): Promise<void> {
  const { spaceId, ids, ana, beto } = await sembrar(h);
  const enSql = await withSpaceRead(spaceId, (tx, s) => listarRepo(tx, s), p);
  expect(enSql).toHaveLength(h.cuentas.length);

  const legado: MovimientoSaldo[] = h.movimientos.map((m) => ({
    kind: m.kind,
    direction: m.direction,
    amountCents: m.amountCents,
    accountId: ids[m.cuenta]!,
    counterAccountId: m.contra === null ? null : ids[m.contra]!,
    voided: m.voided,
  }));
  const conSaldo: CuentaConSaldo[] = [];
  for (const [i, c] of h.cuentas.entries()) {
    const fila = enSql.find((f) => f.id === ids[i])!;
    // El saldo debe llegar como bigint (SUM(...)::bigint), no como string ni Decimal.
    expect(typeof fila.balanceCents).toBe("bigint");
    const esperado = saldoDeCuenta(c.opening, ids[i]!, legado);
    expect(fila.balanceCents).toBe(esperado);
    const holder: Titular =
      c.holder === 2
        ? { kind: "shared" }
        : { kind: "member", profileId: c.holder === 0 ? ana : beto };
    conSaldo.push({
      id: ids[i]!,
      holder,
      archived: c.archivada,
      deleted: false,
      balanceCents: esperado,
    });
  }
  const dominio = totalesDeSaldos(conSaldo, [
    { profileId: ana, displayName: "Zoe" },
    { profileId: beto, displayName: "Abel" },
  ]);

  // El servicio arma total y byHolder con las filas de SQL: debe coincidir con el dominio puro.
  const { listarCuentas } = await import("@/server/accounts/accounts.service");
  const salida = await listarCuentas(
    { profileId: ana, spaceId, rol: "owner" },
    {
      ahora: () => new Date(),
      withSpaceLock: (() => {
        throw new Error("no se usa");
      }) as never,
      withSpaceRead: (id, fn) => withSpaceRead(id, fn, p),
    },
  );
  expect(salida.totals.total).toBe(formatCents(dominio.totalCents));
  expect(salida.totals.byHolder.map((x) => x.balance)).toEqual(
    dominio.byHolder.map((x) => formatCents(x.balanceCents)),
  );
  // [c9-c] El ORDEN y el titular de cada fila coinciden: miembros por nombre y compartida al final.
  expect(salida.totals.byHolder.map((x) => x.holder)).toEqual(
    dominio.byHolder.map((x) => x.holder),
  );
  expect(
    salida.totals.byHolder.map((x) => (x.holder.kind === "member" ? x.holder.displayName : "-")),
  ).toEqual(["Abel", "Zoe", "-"]);

  // [c9-a] La comprobación SQL de la transacción coincide con el dominio: las aperturas de TODAS las
  // cuentas no borradas (también las archivadas) cuentan en E, y Σ saldos = E − Σ(gastos − reembolsos).
  const agr = agregados(
    h.cuentas.map((c, i) => ({ id: ids[i]!, openingBalanceCents: c.opening, deleted: false })),
    legado,
  );
  const sql = await withSpaceRead(spaceId, (tx) => sumasDelInvariante(tx, spaceId), p);
  expect(sql.esperado).toBe(agr.entradaCents - agr.gastosNetosCents);
  expect(sql.sumaSaldos).toBe(conSaldo.reduce((t, c) => t + c.balanceCents, 0n));
  expect(sql.sumaSaldos).toBe(sql.esperado);
}

const mov = (p: Partial<MovH> & Pick<MovH, "kind" | "cuenta">): MovH => ({
  direction: p.kind === "expense" ? "outflow" : p.kind === "transfer" ? null : "inflow",
  amountCents: 100n,
  contra: null,
  voided: false,
  ...p,
});

describe("F5-02 [c9] diferencial de saldos SQL ↔ dominio", () => {
  it("ejemplo fijo: una transferencia hacia una cuenta que se archiva después (queda en 0 y la pata destino cuenta)", async () => {
    await comparar({
      cuentas: [
        { opening: 500n, holder: 0, archivada: false },
        { opening: 0n, holder: 1, archivada: true }, // recibió 300 y los devolvió: saldo 0, archivada
        { opening: 0n, holder: 2, archivada: false },
      ],
      movimientos: [
        mov({ kind: "transfer", cuenta: 0, contra: 1, amountCents: 300n }),
        mov({ kind: "transfer", cuenta: 1, contra: 0, amountCents: 300n }),
        mov({ kind: "income", cuenta: 2, amountCents: 77n }),
      ],
    });
  });

  it("ejemplo fijo [c9-a]: cuenta archivada con apertura 500 y ajuste −500: su saldo es 0 y su apertura SIGUE contando en E", async () => {
    await comparar({
      cuentas: [
        { opening: 50_000n, holder: 0, archivada: true },
        { opening: 1_000n, holder: 1, archivada: false },
      ],
      movimientos: [
        mov({ kind: "balance_adjustment", cuenta: 0, direction: "outflow", amountCents: 50_000n }),
      ],
    });
  });

  it("ejemplo fijo [c9-b]: un closing_adjustment insertado por SQL cuenta en el saldo y en E", async () => {
    await comparar({
      cuentas: [
        { opening: 10_000n, holder: 0, archivada: false },
        { opening: 0n, holder: 2, archivada: false },
      ],
      movimientos: [
        mov({ kind: "closing_adjustment", cuenta: 0, direction: "outflow", amountCents: 2_500n }),
        mov({ kind: "closing_adjustment", cuenta: 1, direction: "inflow", amountCents: 900n }),
      ],
    });
  });

  it("ejemplo fijo: un gasto anulado y una transferencia anulada no cuentan", async () => {
    await comparar({
      cuentas: [
        { opening: 1000n, holder: 0, archivada: false },
        { opening: 50n, holder: 1, archivada: false },
      ],
      movimientos: [
        mov({ kind: "expense", cuenta: 0, amountCents: 400n, voided: true }),
        mov({ kind: "transfer", cuenta: 0, contra: 1, amountCents: 999n, voided: true }),
        mov({ kind: "expense", cuenta: 0, amountCents: 1n }),
      ],
    });
  });

  it("ejemplo fijo: montos en el máximo de A-1 (la suma cabe en bigint) y un saldo negativo en el máximo", async () => {
    await comparar({
      cuentas: [
        { opening: MAX, holder: 0, archivada: false },
        { opening: -MAX, holder: 1, archivada: false },
        { opening: MAX, holder: 2, archivada: false },
      ],
      movimientos: [
        mov({ kind: "income", cuenta: 0, amountCents: MAX }),
        mov({ kind: "expense", cuenta: 1, amountCents: MAX }),
        mov({ kind: "transfer", cuenta: 0, contra: 1, amountCents: MAX }),
        mov({ kind: "balance_adjustment", cuenta: 2, direction: "outflow", amountCents: MAX }),
        mov({ kind: "refund", cuenta: 2, amountCents: MAX }),
      ],
    });
  });

  it("propiedad: historiales aleatorios (ingresos, gastos, reembolsos, transferencias, ajustes, anulaciones, cuentas archivadas con saldo 0) dan lo mismo por SQL que por el dominio", async () => {
    const monto = fc.bigInt({ min: 1n, max: MAX });
    const movimiento: fc.Arbitrary<MovH> = fc.oneof(
      fc.record({
        kind: fc.constant("income" as const),
        direction: fc.constant("inflow" as const),
        amountCents: monto,
        cuenta: fc.nat({ max: 2 }),
        contra: fc.constant(null),
        voided: fc.boolean(),
      }),
      fc.record({
        kind: fc.constant("expense" as const),
        direction: fc.constant("outflow" as const),
        amountCents: monto,
        cuenta: fc.nat({ max: 2 }),
        contra: fc.constant(null),
        voided: fc.boolean(),
      }),
      fc.record({
        kind: fc.constant("refund" as const),
        direction: fc.constant("inflow" as const),
        amountCents: monto,
        cuenta: fc.nat({ max: 2 }),
        contra: fc.constant(null),
        voided: fc.boolean(),
      }),
      fc.record({
        kind: fc.constant("balance_adjustment" as const),
        direction: fc.constantFrom("inflow" as const, "outflow" as const),
        amountCents: monto,
        cuenta: fc.nat({ max: 2 }),
        contra: fc.constant(null),
        voided: fc.boolean(),
      }),
      fc
        .record({
          kind: fc.constant("transfer" as const),
          direction: fc.constant(null),
          amountCents: monto,
          pareja: fc.uniqueArray(fc.nat({ max: 2 }), { minLength: 2, maxLength: 2 }),
          voided: fc.boolean(),
        })
        .map(({ pareja, ...r }) => ({ ...r, cuenta: pareja[0]!, contra: pareja[1]! })),
    );
    const cuenta: fc.Arbitrary<CuentaH> = fc.record({
      opening: fc.bigInt({ min: -MAX, max: MAX }),
      holder: fc.constantFrom(0 as const, 1 as const, 2 as const),
      archivada: fc.constant(false),
    });
    const historia = fc.record({
      cuentas: fc.tuple(cuenta, cuenta, cuenta),
      movimientos: fc.array(movimiento, { maxLength: 12 }),
      // Cuentas archivadas con saldo 0: sin apertura ni movimientos que las toquen.
      archivadas: fc.nat({ max: 2 }),
    });
    await fc.assert(
      fc.asyncProperty(historia, async ({ cuentas, movimientos, archivadas }) => {
        const extra: CuentaH[] = Array.from({ length: archivadas }, () => ({
          opening: 0n,
          holder: 0,
          archivada: true,
        }));
        await comparar({ cuentas: [...cuentas, ...extra], movimientos });
      }),
      { numRuns: Number(process.env.PROP_DIFERENCIAL_RUNS ?? 25) },
    );
  }, 120_000);
});
