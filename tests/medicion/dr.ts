/**
 * Plan del dataset de referencia, DR (F5-05d, c61). PURO y DETERMINISTA: `planDR(semilla)` devuelve la lista de operaciones del
 * dominio (`OperacionEspacio`) que la carga ejecuta por los servicios. Sin reloj, sin azar del sistema y sin UUID: un PRNG propio
 * con semilla y ids por contador. Misma semilla → misma huella.
 *
 * Volúmenes por espacio (c61 con las enmiendas E1 a E4):
 *   · 60 periodos, de 2021-12 a 2026-11, con el reloj de la app en 2026-11-20 (`HOY_DR`).
 *   · 8 cuentas abiertas el 2021-12-01 (3 de Ana, 3 de Beto y 2 conjuntas; dos marcadas como tarjeta por el cargador, E-21).
 *   · 40 categorías: las 20 de la semilla de E-11 y 20 más (E-33); 2 (las dos últimas) se archivan por E-35 al cierre de 2026-10
 *     con D = 0 exacto (así su celda de 2026-11 no existe y quedan 2.398 celdas).
 *   · 18.000 movimientos en la tabla: 17.992 por E-29 (gastos, ingresos, transferencias y reembolsos) y 8 ajustes de saldo.
 *     Además 120 anulaciones (E-31) y 60 ediciones (E-30) sobre movimientos ya creados, que no cuentan en los 18.000.
 *   · Celdas: una por categoría y periodo (E-42), 14 meses por «repetir mes» (E-45) y 1 movimiento de asignación (E-43) por mes.
 *
 * El plan es válido por construcción: aplicado con `aplicarOperacion` sobre `estadoInicialDR()` no se rechaza ninguna operación.
 * Para eso lleva su propia contabilidad (E, PA, celdas y versiones, saldos y D) y NUNCA pide subir una celda sin Por asignar.
 *
 * Lo que `OperacionEspacio` no representa se omite y se anota: las subcategorías de la semilla (ningún movimiento las usa) y el
 * tipo de cuenta (`crear_cuenta` no lo trae; el cargador marca `CUENTAS_TARJETA_DR` con E-21).
 */
import { createHash } from "node:crypto";
import { SEMILLA } from "@/domain/categorias/semilla";
import type { EstadoEspacio, OperacionEspacio } from "@/domain/espacio";

export const HOY_DR = "2026-11-20";
export const PRIMER_PERIODO_DR = "2021-12";
export const ULTIMO_PERIODO_DR = "2026-11";
export const APERTURA_DR = "2021-12-01";
export const VOLUMENES_DR = {
  periodos: 60,
  cuentas: 8,
  categorias: 40,
  archivadas: 2,
  movimientos: 18_000,
  celdas: 2_398,
} as const;
/** Cuentas del plan que el cargador marca como tarjeta de crédito (E-21): `OperacionEspacio` no representa el tipo. */
export const CUENTAS_TARJETA_DR: readonly string[] = ["cuenta-3", "cuenta-6"];
/** Las claves de la semilla de E-11 (las 20), que `crearEspacio` recibe como `seedCategories`. */
export const CLAVES_SEMILLA_DR: readonly string[] = SEMILLA.map((c) => c.clave);
/** El id del dominio de una categoría de la semilla. */
export const idCategoriaSemilla = (clave: string): string => `cat-${clave}`;

// ───────────────────────────── PRNG con semilla ─────────────────────────────

type Prng = { siguiente(): number };

/** mulberry32: 32 bits de estado, uniforme en [0, 1). */
function crearPrng(semilla: number): Prng {
  let s = semilla >>> 0;
  return {
    siguiente(): number {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

// ───────────────────────────── calendario ─────────────────────────────

const MESES = 60;
const pad = (n: number) => String(n).padStart(2, "0");
/** `YYYY-MM` del mes `m` (0 = 2021-12, 59 = 2026-11). */
function periodoDeMes(m: number): string {
  const anio = 2021 + Math.floor((11 + m) / 12);
  const mes = ((11 + m) % 12) + 1;
  return `${anio}-${pad(mes)}`;
}
const ULTIMO_MES = MESES - 1;

// ───────────────────────────── el estado inicial ─────────────────────────────

/** El espacio recién creado por E-11: las 20 categorías de la semilla, sin cuentas ni movimientos. Ana y Beto son miembros. */
export function estadoInicialDR(): EstadoEspacio {
  return {
    hoy: HOY_DR,
    miembros: ["ana", "beto"],
    cuentas: [],
    categorias: SEMILLA.map((c) => ({
      id: idCategoriaSemilla(c.clave),
      archived: false,
      subcategorias: [],
    })),
    movimientos: [],
    asignaciones: [],
  };
}

// ───────────────────────────── volúmenes por mes ─────────────────────────────

const TRANSFERENCIAS_MES = 24;
const REEMBOLSOS_MES = 6;
const GASTOS_MES = 267;
const EDICIONES_MES = 1;
const ANULACIONES_MES = 2;
/** En estos meses hay un ajuste de saldo (8 en total) y un gasto menos, para que el mes siga en 300 movimientos. */
const MESES_CON_AJUSTE: readonly number[] = [7, 14, 21, 28, 35, 42, 49, 56];
/** 14 meses con «repetir mes» (E-45). */
const MESES_CON_REPETIR: readonly number[] = [
  8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 51, 54, 57,
];
/** Una celda nunca vale menos que 1,00 (100 centavos): una celda en 0 no existe (E-42 «sin cambio»). */
const MIN_CELDA = 100n;

// ───────────────────────────── las cuentas ─────────────────────────────

type CuentaPlan = {
  id: string;
  holder: "ana" | "beto" | "shared";
  apertura: bigint;
  pesoGasto: number;
};
const CUENTAS: readonly CuentaPlan[] = [
  { id: "cuenta-1", holder: "ana", apertura: 60_000_000n, pesoGasto: 20 },
  { id: "cuenta-2", holder: "ana", apertura: 100_000_000n, pesoGasto: 2 },
  { id: "cuenta-3", holder: "ana", apertura: 0n, pesoGasto: 25 },
  { id: "cuenta-4", holder: "beto", apertura: 50_000_000n, pesoGasto: 15 },
  { id: "cuenta-5", holder: "beto", apertura: 20_000_000n, pesoGasto: 1 },
  { id: "cuenta-6", holder: "beto", apertura: 0n, pesoGasto: 20 },
  { id: "cuenta-7", holder: "shared", apertura: 150_000_000n, pesoGasto: 15 },
  { id: "cuenta-8", holder: "shared", apertura: 0n, pesoGasto: 2 },
];

// ───────────────────────────── las categorías ─────────────────────────────

/** Las 8 que se llevan ≈ 70 % del gasto: [clave, gastos al mes, ticket en centavos]. */
const PESADAS: readonly (readonly [string, number, bigint])[] = [
  ["housing", 2, 65_000_000n],
  ["food", 50, 1_800_000n],
  ["debts", 2, 25_000_000n],
  ["transport", 33, 1_200_000n],
  ["education", 2, 15_000_000n],
  ["eating_out", 10, 2_500_000n],
  ["shopping", 5, 4_000_000n],
  ["health", 6, 3_500_000n],
];
/** Se quedan sin plata a propósito (celda mínima) en el mes indicado: terminan ese mes en `overspent`. */
const ESTRES: readonly { cat: string; mes: number }[] = [
  { cat: "cat-clothing", mes: 13 },
  { cat: "cat-leisure", mes: 27 },
  { cat: "cat-giving", mes: 41 },
];

type CatPlan = {
  id: string;
  pesada: boolean;
  /** Se archiva al cierre de 2026-10 (E-35). */
  archivada: boolean;
  /** Gastos esperados al mes (el peso al elegir categoría). */
  n: number;
  /** Ticket típico en centavos. */
  ticket: bigint;
};

// ───────────────────────────── el control de Por asignar ─────────────────────────────

/**
 * RN-16: lo más que se puede subir una celda es lo que hay en Por asignar. Es EL control que garantiza PA suficiente antes de
 * cada asignación: sin él, el plan pediría subir una celda sin PA y E-42 lo rechazaría (`insufficient_unassigned`).
 */
function acotarPorPA(deseado: bigint, hueco: bigint): bigint {
  return deseado < hueco ? deseado : hueco;
}

// ───────────────────────────── el plan ─────────────────────────────

type Kind = "income" | "expense" | "refund" | "transfer" | "balance_adjustment";
type Mov = {
  id: string;
  kind: Kind;
  amount: bigint;
  cuenta: string;
  contra: string | null;
  cat: string | null;
  fecha: string;
  anulado: boolean;
  /** Solo en los ajustes: +1 entra, −1 sale. */
  signo: 1 | -1;
};

const clave = (cat: string, periodo01: string) => `${cat}|${periodo01}`;
const absB = (x: bigint) => (x < 0n ? -x : x);

/** Redondea a pesos enteros (múltiplo de 100 centavos), mínimo 10,00. */
function aPesos(x: number): bigint {
  return BigInt(Math.max(1_000, Math.round(x / 100) * 100));
}

export function planDR(semilla: number): OperacionEspacio[] {
  const rng = crearPrng(semilla);
  const entero = (n: number) => Math.floor(rng.siguiente() * n);
  const elegir = <T>(xs: readonly T[]): T => xs[entero(xs.length)]!;
  const barajar = <T>(xs: readonly T[]): T[] => {
    const r = [...xs];
    for (let i = r.length - 1; i > 0; i--) {
      const j = entero(i + 1);
      [r[i], r[j]] = [r[j]!, r[i]!];
    }
    return r;
  };
  const ponderado = <T>(xs: readonly T[], peso: (x: T) => number): T => {
    const total = xs.reduce((s, x) => s + peso(x), 0);
    let r = rng.siguiente() * total;
    for (const x of xs) {
      r -= peso(x);
      if (r < 0) return x;
    }
    return xs[xs.length - 1]!;
  };

  const ops: OperacionEspacio[] = [];
  let contador = 0;
  const nuevoId = () => `mov-${String(++contador).padStart(5, "0")}`;

  // Las categorías: 20 de la semilla + 20 extras; las pesadas, fijas; las ligeras, con n y ticket de la semilla del plan.
  const pesadas = new Map(PESADAS.map(([k, n, t]) => [idCategoriaSemilla(k), { n, t }]));
  const extras = Array.from({ length: 20 }, (_, i) => `cat-x${pad(i + 1)}`);
  const idsCategorias = [...CLAVES_SEMILLA_DR.map(idCategoriaSemilla), ...extras];
  const archivadas = new Set(extras.slice(-2));
  const categorias: CatPlan[] = idsCategorias.map((id) => {
    const p = pesadas.get(id);
    if (p) return { id, pesada: true, archivada: false, n: p.n, ticket: p.t };
    return {
      id,
      pesada: false,
      archivada: archivadas.has(id),
      n: 2 + entero(6),
      ticket: BigInt(800_000 + entero(900_001)),
    };
  });
  const estres = new Set(ESTRES.map((e) => e.cat));
  const idsPesadas = categorias.filter((c) => c.pesada).map((c) => c.id);
  // Orden de las asignaciones de cada mes: primero las pesadas.
  const ordenAsignar = [
    ...categorias.filter((c) => c.pesada),
    ...categorias.filter((c) => !c.pesada),
  ];

  // ── cuentas y categorías extra ──
  for (const c of CUENTAS) {
    ops.push({
      tipo: "crear_cuenta",
      id: c.id,
      holder: c.holder === "shared" ? { kind: "shared" } : { kind: "member", profileId: c.holder },
      openedOn: APERTURA_DR,
      openingBalanceCents: c.apertura,
    });
  }
  for (const id of extras) ops.push({ tipo: "crear_categoria", id });

  // ── contabilidad del plan ──
  let entrada = CUENTAS.reduce((s, c) => s + c.apertura, 0n); // E
  let asignadoTotal = 0n; // Σ celdas
  const celdas = new Map<string, bigint>();
  const versiones = new Map<string, number>();
  const dAcum = new Map<string, bigint>(); // D al cierre del mes anterior
  const todos: Mov[] = []; // todos los movimientos del plan (para los saldos de los ajustes)

  const saldoDe = (cuenta: string): bigint => {
    let s = CUENTAS.find((c) => c.id === cuenta)!.apertura;
    for (const m of todos) {
      if (m.anulado) continue;
      if (m.kind === "income" || m.kind === "refund") {
        if (m.cuenta === cuenta) s += m.amount;
      } else if (m.kind === "expense") {
        if (m.cuenta === cuenta) s -= m.amount;
      } else if (m.kind === "transfer") {
        if (m.cuenta === cuenta) s -= m.amount;
        if (m.contra === cuenta) s += m.amount;
      } else if (m.cuenta === cuenta) {
        s += m.signo === 1 ? m.amount : -m.amount;
      }
    }
    return s;
  };

  let ajustes = 0;
  for (let m = 0; m < MESES; m++) {
    const periodo = periodoDeMes(m);
    const periodo01 = `${periodo}-01`;
    const maxDia = m === ULTIMO_MES ? 20 : 28;
    const fecha = (dia: number) => `${periodo}-${pad(dia)}`;
    const vivas = categorias.filter((c) => !(c.archivada && m === ULTIMO_MES));
    const conAjuste = MESES_CON_AJUSTE.includes(m);
    const delMes: Mov[] = [];
    const mov = (
      kind: Kind,
      amount: bigint,
      cuenta: string,
      dia: number,
      extra: Partial<Mov> = {},
    ) => {
      const x: Mov = {
        id: "",
        kind,
        amount,
        cuenta,
        contra: null,
        cat: null,
        fecha: fecha(dia),
        anulado: false,
        signo: 1,
        ...extra,
      };
      delMes.push(x);
      return x;
    };

    // ── ingresos (el primer mes entra una fracción: se empieza a usar Moneo a mitad de camino) ──
    const escala = m === 0 ? 0.25 : 1;
    mov("income", aPesos(450_000_000 * escala), "cuenta-1", 1);
    mov("income", aPesos(300_000_000 * escala), "cuenta-4", 2);
    mov(
      "income",
      m === 0 ? 30_000_000n : aPesos(20_000_000 + rng.siguiente() * 70_000_000),
      elegir(["cuenta-2", "cuenta-7"]),
      1 + entero(maxDia),
    );

    // ── gastos: uno por categoría viva (en orden barajado) y el resto por peso ──
    const nGastos = conAjuste ? GASTOS_MES - 1 : GASTOS_MES;
    const cats: CatPlan[] = barajar(vivas);
    while (cats.length < nGastos) cats.push(ponderado(vivas, (c) => c.n));
    const cuentaGasto = () => ponderado(CUENTAS, (c) => c.pesoGasto).id;
    const gastos = cats.map((c) =>
      mov(
        "expense",
        aPesos(Number(c.ticket) * (0.4 + 1.2 * rng.siguiente())),
        cuentaGasto(),
        1 + entero(maxDia),
        { cat: c.id },
      ),
    );
    // El gasto grande de las categorías que se sobregiran este mes: más que lo que les queda y que la celda mínima.
    for (const e of ESTRES.filter((x) => x.mes === m)) {
      const grande = gastos.find((g) => g.cat === e.cat)!;
      const ticket = categorias.find((c) => c.id === e.cat)!.ticket;
      const arrastre = dAcum.get(e.cat) ?? 0n;
      grande.amount = (arrastre > 0n ? arrastre : 0n) + 4n * ticket;
    }

    // ── reembolsos: de categorías ni archivadas ni sobregiradas, ≤ 60 % de uno de sus gastos del mes ──
    const reembolsables = vivas.filter((c) => !c.archivada && !estres.has(c.id));
    for (let i = 0; i < REEMBOLSOS_MES; i++) {
      const c = elegir(reembolsables);
      const gasto = elegir(gastos.filter((g) => g.cat === c.id));
      mov(
        "refund",
        aPesos((Number(gasto.amount) * (20 + entero(41))) / 100),
        gasto.cuenta,
        1 + entero(maxDia),
        { cat: c.id },
      );
    }

    // ── transferencias ──
    for (let i = 0; i < TRANSFERENCIAS_MES; i++) {
      const origen = elegir(CUENTAS).id;
      const destino = elegir(CUENTAS.filter((c) => c.id !== origen)).id;
      mov(
        "transfer",
        aPesos(3_000_000 + rng.siguiente() * 77_000_000),
        origen,
        1 + entero(maxDia),
        {
          contra: destino,
        },
      );
    }

    // ── emitir los movimientos del mes, por fecha ──
    const ordenados = [...delMes].sort((a, b) =>
      a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0,
    );
    for (const x of ordenados) {
      x.id = nuevoId();
      todos.push(x);
      if (x.kind === "income") entrada += x.amount;
      ops.push({
        tipo: "crear_movimiento",
        id: x.id,
        kind: x.kind as "income" | "expense" | "refund" | "transfer",
        amountCents: x.amount,
        accountId: x.cuenta,
        counterAccountId: x.contra,
        categoryId: x.cat,
        subcategoryId: null,
        occurredOn: x.fecha,
      });
    }

    // ── ediciones (E-30) y anulaciones (E-31) sobre movimientos de este mes ya creados ──
    // Solo gastos y transferencias; no las categorías sobregiradas ni las que se archivan (su D tiene que quedar exacto).
    const tocables = ordenados.filter(
      (x) =>
        (x.kind === "expense" || x.kind === "transfer") &&
        (x.cat === null || (!estres.has(x.cat) && !archivadas.has(x.cat))),
    );
    const elegidos = barajar(tocables);
    for (let i = 0; i < EDICIONES_MES; i++) {
      const x = elegidos.pop()!;
      const variante = (m + i) % 3;
      if (variante === 0 && x.amount >= 4_000n) {
        const nuevo = aPesos(Number(x.amount) * (0.5 + 0.3 * rng.siguiente()));
        if (nuevo < x.amount) {
          ops.push({
            tipo: "editar_movimiento",
            movementId: x.id,
            cambios: { amountCents: nuevo },
          });
          x.amount = nuevo;
          continue;
        }
      }
      if (variante === 1) {
        const cuenta = elegir(CUENTAS.filter((c) => c.id !== x.cuenta && c.id !== x.contra)).id;
        ops.push({ tipo: "editar_movimiento", movementId: x.id, cambios: { accountId: cuenta } });
        x.cuenta = cuenta;
        continue;
      }
      const dia = Number(x.fecha.slice(8)) === 1 ? 2 : 1;
      ops.push({
        tipo: "editar_movimiento",
        movementId: x.id,
        cambios: { occurredOn: fecha(dia) },
      });
      x.fecha = fecha(dia);
    }
    for (let i = 0; i < ANULACIONES_MES; i++) {
      const x = elegidos.pop()!;
      ops.push({ tipo: "anular_movimiento", movementId: x.id });
      x.anulado = true;
    }

    // ── ajuste de saldo (A-15): del saldo que tiene la cuenta a uno cercano ──
    if (conAjuste) {
      const cuenta = CUENTAS[ajustes % CUENTAS.length]!.id;
      const actual = saldoDe(cuenta);
      const delta = BigInt((ajustes % 2 === 0 ? 1 : -1) * (10_000 + entero(8) * 10_000));
      const x: Mov = {
        id: nuevoId(),
        kind: "balance_adjustment",
        amount: absB(delta),
        cuenta,
        contra: null,
        cat: null,
        fecha: HOY_DR,
        anulado: false,
        signo: delta > 0n ? 1 : -1,
      };
      todos.push(x);
      entrada += delta;
      ops.push({
        tipo: "ajustar_saldo",
        id: x.id,
        accountId: cuenta,
        objetivoCents: actual + delta,
        esperadoCents: actual,
      });
      ajustes++;
    }

    // ── lo que se gastó de verdad en cada categoría este mes (neto de reembolsos y anulaciones) ──
    const neto = new Map<string, bigint>();
    for (const x of delMes) {
      if (x.anulado || x.cat === null) continue;
      if (x.kind === "expense") neto.set(x.cat, (neto.get(x.cat) ?? 0n) + x.amount);
      else if (x.kind === "refund") neto.set(x.cat, (neto.get(x.cat) ?? 0n) - x.amount);
    }

    // ── asignaciones del mes ──
    const porAsignar = () => entrada - asignadoTotal;
    const escribir = (cat: string, nuevo: bigint) => {
      const k = clave(cat, periodo01);
      const actual = celdas.get(k) ?? 0n;
      ops.push({
        tipo: "fijar_celda",
        categoryId: cat,
        periodo: periodo01,
        centavos: nuevo,
        version: versiones.get(k) ?? null,
      });
      versiones.set(k, (versiones.get(k) ?? 0) + 1);
      celdas.set(k, nuevo);
      asignadoTotal += nuevo - actual;
    };

    // E-45: copia a las categorías vivas la celda del mes anterior (si todas caben en PA).
    if (MESES_CON_REPETIR.includes(m)) {
      const anterior = `${periodoDeMes(m - 1)}-01`;
      const items = vivas.filter((c) => (celdas.get(clave(c.id, anterior)) ?? 0n) > 0n);
      const total = items.reduce((s, c) => s + celdas.get(clave(c.id, anterior))!, 0n);
      if (total <= porAsignar()) {
        ops.push({ tipo: "repetir_mes", periodo: periodo01 });
        for (const c of items) {
          const k = clave(c.id, periodo01);
          const v = celdas.get(clave(c.id, anterior))!;
          celdas.set(k, v);
          versiones.set(k, 1);
          asignadoTotal += v;
        }
      }
    }

    const deseadoDe = (c: CatPlan): bigint => {
      if (estres.has(c.id) && ESTRES.some((e) => e.cat === c.id && e.mes === m)) return MIN_CELDA;
      const gastado = neto.get(c.id) ?? 0n;
      const arrastre = dAcum.get(c.id) ?? 0n;
      let colchon = 0n;
      if (!c.archivada) {
        if (m === 0)
          colchon = gastado / 2n; // el primer mes se presupuesta de más: PA se acaba y el control actúa
        else if (c.pesada) colchon = (gastado * BigInt(6 + entero(9))) / 100n;
        else colchon = (gastado * BigInt(entero(4))) / 100n;
      }
      const d = gastado + colchon - arrastre;
      return d > MIN_CELDA ? d : MIN_CELDA;
    };
    const objetivo = new Map(
      ordenAsignar.filter((c) => vivas.includes(c)).map((c) => [c.id, deseadoDe(c)]),
    );
    const orden = ordenAsignar.filter((c) => vivas.includes(c));
    // Primero lo que baja (libera PA), después lo que sube, con el control de PA.
    for (const c of orden) {
      const actual = celdas.get(clave(c.id, periodo01));
      if (actual !== undefined && objetivo.get(c.id)! < actual) escribir(c.id, objetivo.get(c.id)!);
    }
    for (const [i, c] of orden.entries()) {
      const k = clave(c.id, periodo01);
      const actual = celdas.get(k) ?? 0n;
      const deseado = objetivo.get(c.id)!;
      if (deseado <= actual) continue;
      // Lo que falta por tener su primera celda (≥ 1,00 cada una) se reserva de PA.
      const sinCelda = orden.slice(i + 1).filter((x) => !celdas.has(clave(x.id, periodo01))).length;
      const hueco = porAsignar() - MIN_CELDA * BigInt(sinCelda);
      const sube = acotarPorPA(deseado - actual, hueco > 0n ? hueco : 0n);
      let nuevo = actual + sube;
      if (nuevo < MIN_CELDA) nuevo = MIN_CELDA;
      escribir(c.id, nuevo);
    }

    // ── E-43: un movimiento de asignación por mes, de una pesada con colchón a otra categoría ──
    const dFin = (c: string) =>
      (dAcum.get(c) ?? 0n) + (celdas.get(clave(c, periodo01)) ?? 0n) - (neto.get(c) ?? 0n);
    const origenes = idsPesadas.filter(
      (c) => dFin(c) >= 2_000n && celdas.get(clave(c, periodo01))! >= 2_000n,
    );
    if (origenes.length > 0) {
      const origen = elegir(origenes);
      const destinos = vivas.filter((c) => c.id !== origen && !c.archivada && !estres.has(c.id));
      const destino = elegir(destinos).id;
      const kO = clave(origen, periodo01);
      const kD = clave(destino, periodo01);
      const tope =
        dFin(origen) < celdas.get(kO)! - MIN_CELDA ? dFin(origen) : celdas.get(kO)! - MIN_CELDA;
      const monto = (tope / BigInt(5 + entero(5)) / 100n) * 100n;
      if (monto >= MIN_CELDA) {
        ops.push({
          tipo: "mover_asignacion",
          fromCategoryId: origen,
          toCategoryId: destino,
          periodo: periodo01,
          centavos: monto,
          fromVersion: versiones.get(kO) ?? null,
          toVersion: versiones.get(kD) ?? null,
        });
        celdas.set(kO, celdas.get(kO)! - monto);
        celdas.set(kD, celdas.get(kD)! + monto);
        versiones.set(kO, versiones.get(kO)! + 1);
        versiones.set(kD, versiones.get(kD)! + 1);
      }
    }

    // ── D al cierre del mes ──
    for (const c of vivas) dAcum.set(c.id, dFin(c.id));

    // ── E-35: al cierre de 2026-10 se archivan las dos últimas (D = 0, sin asignación de devolución) ──
    if (m === ULTIMO_MES - 1) {
      for (const id of archivadas) ops.push({ tipo: "archivar_categoria", categoryId: id });
    }
  }
  return ops;
}

// ───────────────────────────── la huella ─────────────────────────────

/** SHA-256 hex del plan serializado (los `bigint` como texto). Mismo plan → misma huella. */
export function huellaPlan(ops: readonly OperacionEspacio[]): string {
  const texto = JSON.stringify(ops, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
  return createHash("sha256").update(texto).digest("hex");
}
