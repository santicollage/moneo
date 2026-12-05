/**
 * F5-04c · Propiedades del dominio con fast-check (§3.2): P-6, P-7, P-9 y P-13 sobre secuencias del generador
 * (`tests/generadores/operaciones.ts`). 200 corridas cada una (`PROP_NUM_RUNS`; la nocturna las multiplica por 10).
 * La parte de Estadísticas de P-6 y P-7 es de F5-06. Cada propiedad cuenta cuántas veces NO fue vacía y lo exige.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  anularEInsertar,
  concretar,
  correrSecuencia,
  estadoInicial,
  opAbstractaArb,
  type OpAbstracta,
} from "../../../tests/generadores/operaciones";
import {
  aplicarOperacion,
  derivados,
  saldoDe,
  type EstadoEspacio,
  type OperacionEspacio,
} from "./index";

const CORRIDAS = { numRuns: Number(process.env.PROP_NUM_RUNS ?? 200) };

const prefijoArb = fc.array(opAbstractaArb, { maxLength: 10 });
const KINDS_CREACION = ["ingreso", "gasto", "reembolso", "transferencia"] as const;
/** Una creación de movimiento del generador: válida en la intención y con la fecha dentro de lo normal. */
const creacionArb = opAbstractaArb.chain((o) =>
  fc.constantFrom(...KINDS_CREACION).map((tipo): OpAbstracta => ({
    ...o,
    tipo,
    mala: false,
    fecha: { ...o.fecha, modo: "normal" },
  })),
);
const edicionArb = opAbstractaArb.map((o): OpAbstracta => ({
  ...o,
  tipo: "editar",
  mala: false,
  fecha: { ...o.fecha, modo: "normal" },
}));

const prefijoDe = (ops: readonly OpAbstracta[]): EstadoEspacio =>
  correrSecuencia(estadoInicial(), ops).final;

describe("RN-23 [c55] P-6 · crear y anular un movimiento deja saldos, E, PA y todos los D como estaban", () => {
  it("después de cualquier prefijo: crear m (aceptado) + anular m (aceptado) = derivados del prefijo", () => {
    const vistos = { income: 0, expense: 0, refund: 0, transfer: 0 };
    fc.assert(
      fc.property(prefijoArb, creacionArb, (prefijo, creacion) => {
        const antes = prefijoDe(prefijo);
        const c = concretar(antes, creacion);
        fc.pre(c !== null && c.op.tipo === "crear_movimiento");
        if (c?.op.tipo !== "crear_movimiento") return;
        const creada = aplicarOperacion(antes, c.op);
        fc.pre(creada.ok);
        const anulada = aplicarOperacion(creada.estado, {
          tipo: "anular_movimiento",
          movementId: c.op.id,
        });
        expect(anulada.ok, "anular lo recién creado debe aceptarse").toBe(true);
        // Justo después de anular (c55): nada se afirma sobre lo que viene después (M-7).
        expect(derivados(anulada.estado)).toEqual(derivados(antes));
        vistos[c.op.kind] += 1;
      }),
      CORRIDAS,
    );
    for (const kind of ["income", "expense", "refund", "transfer"] as const) {
      expect(vistos[kind], `P-6 nunca probó un ${kind}`).toBeGreaterThan(0);
    }
  });

  it("si la anulación se RECHAZA, el estado no cambia (ya anulado, referencia archivada)", () => {
    let rechazadas = 0;
    fc.assert(
      fc.property(prefijoArb, opAbstractaArb, (prefijo, o) => {
        const antes = prefijoDe(prefijo);
        const c = concretar(antes, { ...o, tipo: "anular" });
        fc.pre(c !== null);
        if (c === null) return;
        const copia = structuredClone(antes);
        const r = aplicarOperacion(antes, c.op);
        expect(antes).toEqual(copia);
        if (!r.ok) {
          expect(r.estado).toBe(antes);
          expect(r.estado).toEqual(copia);
          rechazadas += 1;
        }
      }),
      CORRIDAS,
    );
    expect(rechazadas, "nunca se rechazó una anulación").toBeGreaterThan(0);
  });
});

describe("RN-20 [c56] P-7 · editar en el lugar = anular el viejo + insertar el fusionado SIN validar", () => {
  it("cualquier edición aceptada: los derivados coinciden", () => {
    let aceptadas = 0;
    fc.assert(
      fc.property(prefijoArb, edicionArb, (prefijo, o) => {
        const antes = prefijoDe(prefijo);
        const c = concretar(antes, o);
        fc.pre(c !== null && c.op.tipo === "editar_movimiento");
        if (c?.op.tipo !== "editar_movimiento") return;
        const r = aplicarOperacion(antes, c.op);
        fc.pre(r.ok);
        expect(derivados(r.estado)).toEqual(
          derivados(anularEInsertar(antes, c.op.movementId, c.op.cambios)),
        );
        aceptadas += 1;
      }),
      CORRIDAS,
    );
    expect(aceptadas, "P-7 casi nunca aceptó una edición").toBeGreaterThan(CORRIDAS.numRuns / 10);
  });

  it("transferencias que cambian de ORIGEN, de DESTINO o de ambos (y de monto)", () => {
    let cambiosDeDestino = 0;
    fc.assert(
      fc.property(
        prefijoArb,
        creacionArb,
        fc.record({
          origen: fc.nat(10),
          destino: fc.nat(10),
          monto: fc.bigInt({ min: 1n, max: 10_000n }),
          cual: fc.nat(3),
        }),
        (prefijo, creacion, eleccion) => {
          const antes = prefijoDe(prefijo);
          const c = concretar(antes, { ...creacion, tipo: "transferencia" });
          fc.pre(c !== null && c.op.tipo === "crear_movimiento");
          if (c?.op.tipo !== "crear_movimiento") return;
          const creada = aplicarOperacion(antes, c.op);
          fc.pre(creada.ok);
          const activas = creada.estado.cuentas.filter((x) => !x.deleted && !x.archived);
          const origen = activas[eleccion.origen % activas.length]!;
          const destino = activas[eleccion.destino % activas.length]!;
          const cambios = {
            ...(eleccion.cual & 1 ? { accountId: origen.id } : {}),
            ...(eleccion.cual & 2 ? { counterAccountId: destino.id } : {}),
            amountCents: eleccion.monto,
          };
          const r = aplicarOperacion(creada.estado, {
            tipo: "editar_movimiento",
            movementId: c.op.id,
            cambios,
          });
          fc.pre(r.ok);
          expect(derivados(r.estado)).toEqual(
            derivados(anularEInsertar(creada.estado, c.op.id, cambios)),
          );
          if (cambios.counterAccountId && cambios.counterAccountId !== c.op.counterAccountId) {
            cambiosDeDestino += 1;
          }
        },
      ),
      CORRIDAS,
    );
    expect(cambiosDeDestino, "P-7 nunca cambió el destino de una transferencia").toBeGreaterThan(0);
  });
});

describe("RN-09 [c57] P-9 · el orden de registro dentro del mismo día no cambia ninguna decisión ni ningún derivado", () => {
  it("un bloque de creaciones con la misma fecha, en dos órdenes, tras el mismo prefijo", () => {
    let conVariasAceptadas = 0;
    let reordenadas = 0;
    fc.assert(
      fc.property(
        prefijoArb,
        fc.array(creacionArb, { minLength: 2, maxLength: 4 }),
        fc.array(fc.nat(), { minLength: 4, maxLength: 4 }),
        (prefijo, bloque, claves) => {
          const antes = prefijoDe(prefijo);
          // Todas con la fecha de la primera.
          const ops: OperacionEspacio[] = [];
          bloque.forEach((o, i) => {
            const c = concretar(antes, { ...o, fecha: bloque[0]!.fecha }, i);
            if (c?.op.tipo === "crear_movimiento") ops.push(c.op);
          });
          fc.pre(ops.length >= 2);
          const mismaFecha = ops.map((o) => (o.tipo === "crear_movimiento" ? o.occurredOn : ""));
          // La fecha de una transferencia/cuenta puede variar por la apertura; el bloque exige el mismo día.
          fc.pre(new Set(mismaFecha).size === 1);
          const permutado = ops
            .map((op, i) => ({ op, k: claves[i % claves.length]! }))
            .sort((x, y) => x.k - y.k)
            .map((x) => x.op);
          const correr = (orden: readonly OperacionEspacio[]) => {
            let e = antes;
            const decisiones = new Map<string, boolean>();
            for (const op of orden) {
              const r = aplicarOperacion(e, op);
              decisiones.set(op.tipo === "crear_movimiento" ? op.id : "", r.ok);
              e = r.estado;
            }
            return { decisiones, e };
          };
          if (permutado.some((op, i) => op !== ops[i])) reordenadas += 1;
          const a = correr(ops);
          const b = correr(permutado);
          expect([...b.decisiones].sort()).toEqual([...a.decisiones].sort());
          expect(derivados(b.e)).toEqual(derivados(a.e));
          if ([...a.decisiones.values()].filter(Boolean).length >= 2) conVariasAceptadas += 1;
        },
      ),
      CORRIDAS,
    );
    expect(conVariasAceptadas, "P-9 casi nunca tuvo dos creaciones aceptadas").toBeGreaterThan(
      CORRIDAS.numRuns / 10,
    );
    expect(reordenadas, "P-9 casi nunca cambió el orden").toBeGreaterThan(CORRIDAS.numRuns / 10);
  });
});

describe("RN-21 [c57] P-13 · una operación rechazada no cambia el estado", () => {
  it("en cualquier secuencia: tras cada rechazo, el estado es EXACTAMENTE el de antes", () => {
    let rechazos = 0;
    fc.assert(
      fc.property(fc.array(opAbstractaArb, { minLength: 12, maxLength: 12 }), (secuencia) => {
        let estado = estadoInicial();
        for (const o of secuencia) {
          const c = concretar(estado, o);
          if (c === null) continue;
          const copia = structuredClone(estado);
          const r = aplicarOperacion(estado, c.op);
          expect(estado, "aplicarOperacion no debe mutar su entrada").toEqual(copia);
          if (!r.ok) {
            expect(r.estado).toBe(estado);
            expect(r.estado).toEqual(copia);
            expect(derivados(r.estado)).toEqual(derivados(copia));
            rechazos += 1;
          }
          estado = r.estado;
        }
      }),
      CORRIDAS,
    );
    expect(rechazos, "P-13 nunca vio un rechazo").toBeGreaterThan(0);
  });

  it("el saldo de cada cuenta del estado final coincide con el de la suma de patas (sanidad de saldoDe)", () => {
    fc.assert(
      fc.property(fc.array(opAbstractaArb, { minLength: 12, maxLength: 12 }), (secuencia) => {
        const { final } = correrSecuencia(estadoInicial(), secuencia);
        const d = derivados(final);
        for (const c of final.cuentas.filter((x) => !x.deleted)) {
          const independiente = final.movimientos.reduce((s, m) => {
            if (m.voided) return s;
            if (m.kind === "transfer")
              return (
                s +
                (m.accountId === c.id ? -m.amountCents : 0n) +
                (m.counterAccountId === c.id ? m.amountCents : 0n)
              );
            if (m.accountId !== c.id) return s;
            return s + (m.direction === "outflow" ? -m.amountCents : m.amountCents);
          }, c.openingBalanceCents);
          expect(d.saldos[c.id]).toBe(independiente);
          expect(saldoDe(final, c.id)).toBe(independiente);
        }
        expect(Object.keys(d.saldos).sort()).toEqual(
          final.cuentas
            .filter((x) => !x.deleted)
            .map((x) => x.id)
            .sort(),
        );
      }),
      CORRIDAS,
    );
  });
});
