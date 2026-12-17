/**
 * F5-04c · Propiedades del dominio con fast-check (§3.2): P-6, P-7, P-9 y P-13 sobre secuencias del generador
 * (`tests/generadores/operaciones.ts`). 200 corridas cada una (`PROP_NUM_RUNS`; la nocturna las multiplica por 10).
 * F5-05b (c42 a c45): P-1 completo, P-2, P-4 y la parte de D de P-8 y P-10, con asignaciones en el generador.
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
  disponibleDe,
  porAsignarDe,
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

// ───────────────────────────── F5-05b: P-1, P-2, P-4, P-8 y P-10 con asignaciones ─────────────────────────────

const secuenciaLarga = fc.array(opAbstractaArb, { minLength: 12, maxLength: 12 });

/** Σ de saldos de las cuentas NO borradas (archivadas incluidas, aunque su saldo es 0). */
const saldoTotal = (e: EstadoEspacio): bigint =>
  e.cuentas.filter((c) => !c.deleted).reduce((s, c) => s + saldoDe(e, c.id), 0n);
/** Σ A: todas las celdas. */
const sumaA = (e: EstadoEspacio): bigint => e.asignaciones.reduce((s, a) => s + a.centavos, 0n);
/** Σ G neto (gastos − reembolsos) sin anulados y sin cuentas borradas, escrita AQUÍ y sin pasar por `disponible`. */
const sumaG = (e: EstadoEspacio): bigint => {
  const borradas = new Set(e.cuentas.filter((c) => c.deleted).map((c) => c.id));
  let g = 0n;
  for (const m of e.movimientos) {
    if (m.voided || m.categoryId === null || borradas.has(m.accountId)) continue;
    if (m.kind === "expense") g += m.amountCents;
    else if (m.kind === "refund") g -= m.amountCents;
  }
  return g;
};
const sumaD = (e: EstadoEspacio): bigint =>
  Object.values(derivados(e).disponibles).reduce((s, d) => s + d, 0n);

/** Aplica la secuencia y llama a `despues` con (estado antes, operación, resultado) en cada operación concretable. */
function recorrer(
  secuencia: readonly OpAbstracta[],
  despues: (
    antes: EstadoEspacio,
    op: OperacionEspacio,
    r: ReturnType<typeof aplicarOperacion>,
  ) => void,
): void {
  let estado = estadoInicial();
  for (const o of secuencia) {
    const c = concretar(estado, o);
    if (c === null) continue;
    const r = aplicarOperacion(estado, c.op);
    despues(estado, c.op, r);
    estado = r.estado;
  }
}

describe("RN-05 / RN-17 [c42] P-1 completo · el saldo total es PA + Σ D(actual) después de cada operación", () => {
  it("en cualquier secuencia con asignaciones (también tras rechazos): Σ saldos = PA + Σ D, archivadas incluidas", () => {
    let conAsignaciones = 0;
    fc.assert(
      fc.property(secuenciaLarga, (secuencia) => {
        recorrer(secuencia, (_antes, op, r) => {
          const e = r.estado;
          expect(saldoTotal(e), `tras ${op.tipo}`).toBe(porAsignarDe(e) + sumaD(e));
          expect(porAsignarDe(e)).toBe(derivados(e).porAsignarCents);
          if (
            e.asignaciones.some((a) => a.centavos !== 0n) &&
            e.categorias.some((c) => c.archived)
          ) {
            conAsignaciones += 1;
          }
        });
      }),
      CORRIDAS,
    );
    expect(
      conAsignaciones,
      "P-1 casi nunca vio asignaciones con categorías archivadas",
    ).toBeGreaterThan(CORRIDAS.numRuns / 10);
  });
});

describe("RN-05 / RN-03 [c43] P-2 · E = PA + Σ A, y Σ A = Σ G + Σ D(actual)", () => {
  it("después de cada operación de cualquier secuencia", () => {
    let conCeldas = 0;
    fc.assert(
      fc.property(secuenciaLarga, (secuencia) => {
        recorrer(secuencia, (_antes, op, r) => {
          const e = r.estado;
          const d = derivados(e);
          expect(d.entradaCents, `E tras ${op.tipo}`).toBe(d.porAsignarCents + sumaA(e));
          expect(sumaA(e), `Σ A tras ${op.tipo}`).toBe(sumaG(e) + sumaD(e));
          if (sumaA(e) !== 0n) conCeldas += 1;
        });
      }),
      CORRIDAS,
    );
    expect(conCeldas, "P-2 casi nunca tuvo asignaciones").toBeGreaterThan(CORRIDAS.numRuns);
  });
});

/** `YYYY-MM-01` → el primer día del mes anterior (el estado inicial vive en 2026). */
const anteriorDe = (periodo: string): string => {
  const mes = Number(periodo.slice(5, 7));
  return `${periodo.slice(0, 5)}${String(mes - 1).padStart(2, "0")}-01`;
};

describe("RN-16 [c44] P-4 · con PA ≥ 0, una asignación o un movimiento de asignación ACEPTADOS dejan PA ≥ 0", () => {
  it("F5-05c [c57]: repetir mes (aceptado) con PA ≥ 0 deja PA ≥ 0 y baja PA exactamente lo copiado; rechazado, el estado queda igual", () => {
    const vistos = { escribe: 0, vacia: 0, rechazada: 0 };
    const revisar = (antes: EstadoEspacio, op: OperacionEspacio) => {
      if (op.tipo !== "repetir_mes") return;
      const r = aplicarOperacion(antes, op);
      if (!r.ok) {
        expect(r.motivo).toBe("insufficient_unassigned");
        expect(r.estado).toBe(antes);
        vistos.rechazada += 1;
        return;
      }
      const paAntes = porAsignarDe(antes);
      const paDespues = porAsignarDe(r.estado);
      if (paAntes >= 0n) expect(paDespues, "PA tras repetir mes").toBeGreaterThanOrEqual(0n);
      // Lo copiado, calculado AQUÍ y aparte: el neto del mes anterior de cada categoría activa con celda vacía este mes.
      const prev = `${anteriorDe(op.periodo)}`;
      const celda = (e: EstadoEspacio, id: string, per: string) =>
        e.asignaciones.find((x) => x.categoryId === id && x.periodo === per)?.centavos ?? 0n;
      let copiado = 0n;
      for (const c of antes.categorias) {
        const previo = celda(antes, c.id, prev);
        if (!c.archived && previo > 0n && celda(antes, c.id, op.periodo) === 0n) copiado += previo;
      }
      expect(paAntes - paDespues, "PA baja exactamente lo copiado").toBe(copiado);
      if (copiado === 0n) vistos.vacia += 1;
      else vistos.escribe += 1;
    };
    fc.assert(
      fc.property(secuenciaLarga, (secuencia) => {
        recorrer(secuencia, (antes, op) => revisar(antes, op));
        // Y, para no depender de que el azar cuele repetir mes con PA justo: al final, cada periodo con datos del generador.
        const { final } = correrSecuencia(estadoInicial(), secuencia);
        for (const mes of ["06", "07", "08", "09", "10", "11"]) {
          revisar(final, { tipo: "repetir_mes", periodo: `2026-${mes}-01` });
        }
      }),
      // Semilla fija: los contadores de abajo no dependen del azar de cada corrida.
      { ...CORRIDAS, seed: 57 },
    );
    expect(vistos.escribe, "P-4 nunca vio un repetir mes que escribe").toBeGreaterThan(0);
    expect(vistos.vacia, "P-4 nunca vio un repetir mes vacío").toBeGreaterThan(0);
    expect(vistos.rechazada, "P-4 nunca vio un repetir mes sin PA").toBeGreaterThan(0);
  });

  it("fijar celda y mover: si PA ≥ 0 antes y se acepta, PA ≥ 0 después; mover no cambia PA", () => {
    const vistos = { fijar_celda: 0, mover_asignacion: 0 };
    let subidas = 0;
    fc.assert(
      fc.property(secuenciaLarga, (secuencia) => {
        recorrer(secuencia, (antes, op, r) => {
          if (!r.ok || (op.tipo !== "fijar_celda" && op.tipo !== "mover_asignacion")) return;
          const paAntes = porAsignarDe(antes);
          const paDespues = porAsignarDe(r.estado);
          if (paAntes >= 0n) expect(paDespues, `PA tras ${op.tipo}`).toBeGreaterThanOrEqual(0n);
          if (op.tipo === "mover_asignacion") expect(paDespues).toBe(paAntes);
          else if (paDespues < paAntes) subidas += 1;
          vistos[op.tipo] += 1;
        });
      }),
      CORRIDAS,
    );
    expect(vistos.fijar_celda, "P-4 nunca vio un fijar aceptado").toBeGreaterThan(0);
    expect(vistos.mover_asignacion, "P-4 nunca vio un mover aceptado").toBeGreaterThan(0);
    expect(subidas, "P-4 nunca vio una asignación que SUBE y se acepta").toBeGreaterThan(0);
  });

  it("una subida que no alcanza se RECHAZA y el estado queda igual (el PA nunca pasa de ≥ 0 a < 0)", () => {
    let rechazadas = 0;
    fc.assert(
      fc.property(secuenciaLarga, (secuencia) => {
        recorrer(secuencia, (antes, op, r) => {
          if (op.tipo !== "fijar_celda" || r.ok) return;
          if (r.motivo === "insufficient_unassigned") {
            expect(r.estado).toBe(antes);
            rechazadas += 1;
          }
        });
      }),
      CORRIDAS,
    );
    expect(rechazadas, "P-4 nunca vio un insufficient_unassigned").toBeGreaterThan(0);
  });
});

describe("RN-18 [c45] P-8 y P-10, parte de D · una transferencia o un ajuste no cambian ningún D en ningún periodo", () => {
  const PERIODOS = [
    "2026-01-01",
    "2026-06-01",
    "2026-09-01",
    "2026-10-01",
    "2026-11-01",
    "2027-01-01",
  ];
  const todosLosD = (e: EstadoEspacio) =>
    e.categorias.map((c) => PERIODOS.map((p) => disponibleDe(e, c.id, p)));
  const transferenciaArb = opAbstractaArb.map((o): OpAbstracta => ({
    ...o,
    tipo: "transferencia",
    mala: false,
    fecha: { ...o.fecha, modo: "normal" },
  }));
  const ajusteArb = opAbstractaArb.map((o): OpAbstracta => ({
    ...o,
    tipo: "ajustar",
    mala: false,
  }));

  it("P-8 [c45]: tras cualquier prefijo, agregar una transferencia aceptada deja todos los D de todos los periodos", () => {
    let aceptadas = 0;
    fc.assert(
      fc.property(prefijoArb, transferenciaArb, (prefijo, o) => {
        const antes = prefijoDe(prefijo);
        const c = concretar(antes, o);
        fc.pre(c !== null);
        if (c === null) return;
        const r = aplicarOperacion(antes, c.op);
        fc.pre(r.ok);
        expect(todosLosD(r.estado)).toEqual(todosLosD(antes));
        aceptadas += 1;
      }),
      CORRIDAS,
    );
    expect(aceptadas, "P-8 casi nunca aceptó una transferencia").toBeGreaterThan(
      CORRIDAS.numRuns / 10,
    );
  });

  it("P-10 [c45]: agregar un ajuste de saldo aceptado (que sí escribe) deja todos los D de todos los periodos, y cambia E", () => {
    let conCambio = 0;
    fc.assert(
      fc.property(prefijoArb, ajusteArb, (prefijo, o) => {
        const antes = prefijoDe(prefijo);
        const c = concretar(antes, o);
        fc.pre(c !== null && c.op.tipo === "ajustar_saldo");
        if (c === null) return;
        const r = aplicarOperacion(antes, c.op);
        fc.pre(r.ok && r.estado.movimientos.length > antes.movimientos.length);
        expect(todosLosD(r.estado)).toEqual(todosLosD(antes));
        expect(derivados(r.estado).entradaCents).not.toBe(derivados(antes).entradaCents);
        conCambio += 1;
      }),
      CORRIDAS,
    );
    expect(conCambio, "P-10 casi nunca vio un ajuste que escribe").toBeGreaterThan(
      CORRIDAS.numRuns / 10,
    );
  });
});
