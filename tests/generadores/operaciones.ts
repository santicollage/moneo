/**
 * F5-04c [c54] · Generador de operaciones de §3.1 (fast-check). UNO SOLO: lo usan las propiedades del dominio
 * (`src/domain/espacio/*.test.ts`) y el caso 61 (los servicios contra Postgres). No entra al código de producción.
 *
 * Una operación abstracta (`OpAbstracta`) no lleva ids: lleva selectores (`a`, `b`, `c`, `d`) que `concretar`
 * resuelve contra el estado actual del dominio (la cuenta número `a % n`, el movimiento número `a % n`…). Así
 * una misma secuencia es válida para el dominio y para los servicios, y fast-check puede reducirla.
 *
 * Operaciones inválidas A PROPÓSITO (`mala`): cuenta archivada o borrada, fecha antes de la apertura o futura,
 * misma cuenta en una transferencia, subcategoría de otra categoría, editar o anular un anulado, saldo esperado
 * viejo. Cada vez que la operación concreta de verdad cae en uno de esos casos, `concretar` lo anota en
 * `etiquetas`: la prueba del generador (c54) exige verlas todas, así que quitar una rama la pone en rojo.
 *
 * F5-05b (c41): entran `fijar_celda` (E-42), `mover` (E-43) y `crear_categoria` (categorías que nacen a mitad de la historia),
 * cada una con sus inválidas a propósito: subir sin PA, periodo futuro, categoría archivada, `version` vieja, misma
 * categoría y celda fuera de rango (etiquetas `asignacion_*`, `mover_*` y `celda_fuera_de_rango`). Una etiqueta de una inválida
 * se pone SOLO si el dominio rechaza de seguro esa operación, aunque otra regla también la rechace.
 *
 * F5-05c (c57): entra `repetir_mes` (E-45) con su inválida a propósito: PA insuficiente (etiqueta `repetir_sin_pa`, SOLO cuando
 * la vista previa tiene items y su total no cabe en PA: el dominio la rechaza de seguro). Con `mala`, busca un periodo (desde el
 * elegido, dando la vuelta a los seis meses) en que no quepa.
 */
import fc from "fast-check";
import { fusionar, type CambiosMovimiento } from "@/domain/movimientos";
import {
  aplicarOperacion,
  derivados,
  saldoDe,
  vistaRepetirDe,
  type CuentaEspacio,
  type EstadoEspacio,
  type OperacionEspacio,
  type ResultadoEspacio,
} from "@/domain/espacio";
import { MAX_AMOUNT_CENTS } from "@/contracts/shared/money";

export const HOY = "2026-11-20";
const MAX = MAX_AMOUNT_CENTS as bigint;
/** Meses hacia atrás desde «hoy»: el periodo actual primero. */
const MESES = ["2026-11", "2026-10", "2026-09", "2026-08", "2026-07", "2026-06"] as const;

export const TIPOS_OP = [
  "crear_cuenta",
  "ingreso",
  "gasto",
  "reembolso",
  "transferencia",
  "ajustar",
  "editar",
  "anular",
  "archivar_cuenta",
  "desarchivar_cuenta",
  "borrar_cuenta",
  "archivar_categoria",
  "desarchivar_categoria",
  "crear_categoria",
  "fijar_celda",
  "mover",
  "repetir_mes",
] as const;
export type TipoOp = (typeof TIPOS_OP)[number];

/** Frecuencia de cada tipo en una secuencia (peso relativo). */
const PESOS: Record<TipoOp, number> = {
  crear_cuenta: 3,
  ingreso: 3,
  gasto: 4,
  reembolso: 2,
  transferencia: 3,
  ajustar: 3,
  editar: 4,
  anular: 3,
  archivar_cuenta: 3,
  desarchivar_cuenta: 2,
  borrar_cuenta: 2,
  archivar_categoria: 2,
  desarchivar_categoria: 2,
  crear_categoria: 1,
  fijar_celda: 6,
  mover: 4,
  repetir_mes: 3,
};
const TIPOS_PONDERADOS = TIPOS_OP.flatMap((t) => Array.from({ length: PESOS[t] }, () => t));

export type FechaAbs = {
  /** Índice en `MESES` (0 = el mes actual). */
  mes: number;
  dia: "primero" | "medio" | "ultimo";
  modo: "normal" | "futura" | "antes_de_la_apertura";
  /** Días de más para una fecha futura. */
  desp: number;
};

export type OpAbstracta = {
  tipo: TipoOp;
  /** 0 = Ana, 1 = Beto: quién llama al servicio. */
  actor: 0 | 1;
  a: number;
  b: number;
  c: number;
  d: number;
  monto: bigint;
  fecha: FechaAbs;
  /** Intención de invalidar la operación (cuenta archivada, misma cuenta, subcategoría ajena, …). */
  mala: boolean;
  signo: boolean;
};

// ───────────────────────────── generadores ─────────────────────────────

/** Montos de 1 a `MAX_AMOUNT_CENTS`, con sesgo a chicos, a `x.01`, a `x.99` y al máximo. */
export const montoArb: fc.Arbitrary<bigint> = fc.oneof(
  { weight: 5, arbitrary: fc.bigInt({ min: 1n, max: 100_000n }) },
  { weight: 2, arbitrary: fc.bigInt({ min: 1n, max: 999_999n }).map((k) => k * 100n + 1n) },
  { weight: 2, arbitrary: fc.bigInt({ min: 0n, max: 999_999n }).map((k) => k * 100n + 99n) },
  { weight: 1, arbitrary: fc.constant(MAX) },
  { weight: 1, arbitrary: fc.constant(1n) },
  { weight: 1, arbitrary: fc.bigInt({ min: 1n, max: MAX }) },
);

export const fechaArb: fc.Arbitrary<FechaAbs> = fc.record({
  mes: fc.nat({ max: MESES.length - 1 }),
  // Sesgo al primer y al último día del mes.
  dia: fc.constantFrom("primero", "primero", "medio", "ultimo", "ultimo") as fc.Arbitrary<
    FechaAbs["dia"]
  >,
  modo: fc.constantFrom(
    "normal",
    "normal",
    "normal",
    "normal",
    "normal",
    "normal",
    "normal",
    "futura",
    "antes_de_la_apertura",
    "antes_de_la_apertura",
  ) as fc.Arbitrary<FechaAbs["modo"]>,
  desp: fc.nat({ max: 40 }),
});

export const opAbstractaArb: fc.Arbitrary<OpAbstracta> = fc.record({
  tipo: fc.constantFrom(...TIPOS_PONDERADOS),
  actor: fc.constantFrom<0 | 1>(0, 1),
  a: fc.nat({ max: 1000 }),
  b: fc.nat({ max: 1000 }),
  c: fc.nat({ max: 1000 }),
  d: fc.nat({ max: 1000 }),
  monto: montoArb,
  fecha: fechaArb,
  // Una de cada cuatro apunta a invalidar.
  mala: fc.constantFrom(false, false, false, true),
  signo: fc.boolean(),
});

export const secuenciaArb = (largo = 12): fc.Arbitrary<OpAbstracta[]> =>
  fc.array(opAbstractaArb, { minLength: largo, maxLength: largo });

/**
 * F5-05c (c58) · Una HISTORIA para el diferencial del plan: cuatro operaciones fijas al principio (dos gastos y dos asignaciones
 * en DOS meses distintos, el actual y el anterior, todas válidas porque el estado de partida las acepta) y después `largo`
 * operaciones aleatorias del mismo generador. Sin ese comienzo, el 98 % de las historias de 12 operaciones no tiene ni dos
 * periodos con asignaciones ni dos con gastos y el diferencial compararía casi solo el mes actual (vacuidad). Lo que sigue (anular,
 * editar, archivar, mover, repetir mes…) sí lo decide el azar. Mismo generador, mismos tipos: no hay operaciones nuevas.
 */
export const historiaArb = (largo = 12): fc.Arbitrary<OpAbstracta[]> =>
  fc
    .tuple(fc.array(opAbstractaArb, { minLength: 4, maxLength: 4 }), secuenciaArb(largo))
    .map(([base, resto]) => {
      const normal = (o: OpAbstracta, mes: number): OpAbstracta["fecha"] => ({
        ...o.fecha,
        mes,
        modo: "normal",
      });
      return [
        { ...base[0]!, tipo: "gasto", mala: false, fecha: normal(base[0]!, 0) },
        { ...base[1]!, tipo: "gasto", mala: false, fecha: normal(base[1]!, 1) },
        // `periodoDeCelda`: con `d % 3 ≠ 0` es el mes actual; con `d % 3 = 0`, el mes `fecha.mes`. `b = 1`: sube dentro de lo que alcanza.
        { ...base[2]!, tipo: "fijar_celda", mala: false, b: 1, d: 1, fecha: normal(base[2]!, 0) },
        { ...base[3]!, tipo: "fijar_celda", mala: false, b: 1, d: 0, fecha: normal(base[3]!, 1) },
        ...resto,
      ];
    });

// ───────────────────────────── el estado inicial ─────────────────────────────

/**
 * Lo que el caso 61 deja sembrado POR LOS SERVICIOS antes de la secuencia (mismos ids de dominio): tres cuentas
 * abiertas el 2026-06-01 (Ana con 500.000, Beto y la compartida en 0) y tres categorías con subcategorías.
 */
export function estadoInicial(): EstadoEspacio {
  const cuenta = (
    id: string,
    holder: CuentaEspacio["holder"],
    apertura: bigint,
  ): CuentaEspacio => ({
    id,
    holder,
    openedOn: "2026-06-01",
    openingBalanceCents: apertura,
    archived: false,
    deleted: false,
  });
  const categoria = (id: string, subs: string[]) => ({
    id,
    archived: false,
    subcategorias: subs.map((s) => ({ id: s, archived: false })),
  });
  return {
    hoy: HOY,
    miembros: ["ana", "beto"],
    cuentas: [
      cuenta("a1", { kind: "member", profileId: "ana" }, 50_000_000n),
      cuenta("a2", { kind: "member", profileId: "beto" }, 0n),
      cuenta("a3", { kind: "shared" }, 0n),
    ],
    categorias: [categoria("c1", ["s1", "s2"]), categoria("c2", ["s3"]), categoria("c3", [])],
    movimientos: [],
    asignaciones: [],
  };
}

// ───────────────────────────── fechas ─────────────────────────────

function ultimoDiaDe(mes: string): number {
  const [anio = 0, m = 1] = mes.split("-").map(Number);
  return new Date(Date.UTC(anio, m, 0)).getUTCDate();
}

export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** La fecha de la operación; `apertura` es la de la cuenta que toca, para «antes de la apertura». */
function fechaDe(f: FechaAbs, hoy: string, apertura: string | null): string {
  if (f.modo === "futura") return sumarDias(hoy, 1 + (f.desp % 30));
  if (f.modo === "antes_de_la_apertura" && apertura !== null) return sumarDias(apertura, -1);
  const mes = MESES[f.mes % MESES.length]!;
  const dia = f.dia === "primero" ? 1 : f.dia === "medio" ? 15 : ultimoDiaDe(mes);
  return `${mes}-${String(dia).padStart(2, "0")}`;
}

function etiquetasDeFecha(fecha: string, hoy: string): string[] {
  const et: string[] = [];
  if (fecha.endsWith("-01")) et.push("dia_1");
  if (Number(fecha.slice(8, 10)) === ultimoDiaDe(fecha.slice(0, 7))) et.push("dia_ultimo");
  if (fecha > hoy) et.push("fecha_futura");
  return et;
}

function etiquetasDeMonto(monto: bigint): string[] {
  const et: string[] = [];
  if (monto === 1n) et.push("monto_1");
  if (monto === MAX) et.push("monto_max");
  if (monto > 100n && monto % 100n === 1n) et.push("monto_x01");
  if (monto % 100n === 99n) et.push("monto_x99");
  return et;
}

// ───────────────────────────── concretar ─────────────────────────────

export type Concretada = { op: OperacionEspacio; etiquetas: string[] };

const pick = <T>(xs: readonly T[], sel: number): T | undefined =>
  xs.length === 0 ? undefined : xs[sel % xs.length];
const vivas = (e: EstadoEspacio) => e.cuentas.filter((c) => !c.deleted);
const activas = (e: EstadoEspacio) => e.cuentas.filter((c) => !c.deleted && !c.archived);
const esAjusteMov = (kind: string) =>
  kind === "balance_adjustment" || kind === "closing_adjustment";

/** La cuenta de un movimiento nuevo: activa; con `mala`, una archivada o borrada si hay. */
function cuentaDe(e: EstadoEspacio, sel: number, mala: boolean): CuentaEspacio | undefined {
  if (mala) {
    const rotas = e.cuentas.filter((c) => c.archived || c.deleted);
    if (rotas.length > 0) return pick(rotas, sel);
  }
  return pick(activas(e), sel) ?? pick(vivas(e), sel) ?? pick(e.cuentas, sel);
}

function etiquetasDeCuenta(c: CuentaEspacio): string[] {
  return c.deleted ? ["cuenta_borrada"] : c.archived ? ["cuenta_archivada"] : [];
}

const ya = (op: OperacionEspacio, etiquetas: string[]): Concretada => ({ op, etiquetas });

/**
 * Resuelve una operación abstracta contra el estado. `indice` separa los ids nuevos cuando se concretan varias
 * operaciones contra el MISMO estado (el bloque de P-9). `null` = no hay con qué (p. ej. anular sin movimientos).
 */
export function concretar(e: EstadoEspacio, o: OpAbstracta, indice = 0): Concretada | null {
  const idCuenta = `a${e.cuentas.length + 1 + indice}`;
  const idMov = `m${e.movimientos.length + 1 + indice}`;
  const aperturaDe = (id: string) => e.cuentas.find((c) => c.id === id)?.openedOn ?? null;
  switch (o.tipo) {
    case "crear_cuenta": {
      const openedOn =
        o.fecha.modo === "futura"
          ? sumarDias(e.hoy, 1 + (o.fecha.desp % 30))
          : o.fecha.modo === "antes_de_la_apertura"
            ? "1999-12-31"
            : fechaDe({ ...o.fecha, mes: 2 + (o.fecha.mes % 4) }, e.hoy, null);
      const holder: CuentaEspacio["holder"] =
        o.a % 3 === 0
          ? { kind: "shared" }
          : { kind: "member", profileId: o.a % 3 === 1 ? "ana" : "beto" };
      // Un tercio abre en 0: son las que luego se pueden archivar con saldo 0.
      const apertura = o.b % 3 === 0 ? 0n : o.signo ? o.monto : -o.monto;
      const et = [...etiquetasDeMonto(apertura < 0n ? -apertura : apertura)];
      if (openedOn > e.hoy) et.push("apertura_futura");
      if (openedOn < "2000-01-01") et.push("apertura_antes_de_2000");
      return ya(
        { tipo: "crear_cuenta", id: idCuenta, holder, openedOn, openingBalanceCents: apertura },
        et,
      );
    }
    case "ingreso": {
      const cuenta = cuentaDe(e, o.a, o.mala);
      if (!cuenta) return null;
      const fecha = fechaDe(o.fecha, e.hoy, cuenta.openedOn);
      const et = [
        ...etiquetasDeCuenta(cuenta),
        ...etiquetasDeFecha(fecha, e.hoy),
        ...etiquetasDeMonto(o.monto),
      ];
      if (fecha < cuenta.openedOn) et.push("fecha_antes_de_la_apertura");
      return ya(
        {
          tipo: "crear_movimiento",
          id: idMov,
          kind: "income",
          amountCents: o.monto,
          accountId: cuenta.id,
          counterAccountId: null,
          categoryId: null,
          subcategoryId: null,
          occurredOn: fecha,
        },
        et,
      );
    }
    case "gasto":
    case "reembolso": {
      const cuenta = cuentaDe(e, o.a, o.mala);
      if (!cuenta) return null;
      const activasCat = e.categorias.filter((c) => !c.archived);
      const rotas = e.categorias.filter((c) => c.archived);
      const categoria =
        (o.mala && o.c % 2 === 0 ? pick(rotas, o.b) : undefined) ??
        pick(activasCat, o.b) ??
        pick(e.categorias, o.b);
      if (!categoria) return null;
      let subcategoryId: string | null = null;
      const et = [...etiquetasDeCuenta(cuenta)];
      if (categoria.archived) et.push("categoria_archivada");
      if (o.d % 3 !== 0) {
        const propia = pick(categoria.subcategorias, o.d);
        const ajena = pick(
          e.categorias.filter((c) => c.id !== categoria.id).flatMap((c) => c.subcategorias),
          o.d,
        );
        if (o.mala && o.d % 3 === 2 && ajena) {
          subcategoryId = ajena.id;
          et.push("subcategoria_ajena");
        } else if (propia) subcategoryId = propia.id;
      }
      const fecha = fechaDe(o.fecha, e.hoy, cuenta.openedOn);
      et.push(...etiquetasDeFecha(fecha, e.hoy), ...etiquetasDeMonto(o.monto));
      if (fecha < cuenta.openedOn) et.push("fecha_antes_de_la_apertura");
      return ya(
        {
          tipo: "crear_movimiento",
          id: idMov,
          kind: o.tipo === "gasto" ? "expense" : "refund",
          amountCents: o.monto,
          accountId: cuenta.id,
          counterAccountId: null,
          categoryId: categoria.id,
          subcategoryId,
          occurredOn: fecha,
        },
        et,
      );
    }
    case "transferencia": {
      const origen = cuentaDe(e, o.a, o.mala && o.c % 3 === 0);
      if (!origen) return null;
      const otras = activas(e).filter((c) => c.id !== origen.id);
      let destino: CuentaEspacio | undefined;
      if (o.mala && o.b % 3 === 0) destino = origen;
      else if (o.mala && o.b % 3 === 1)
        destino = pick(
          e.cuentas.filter((c) => (c.archived || c.deleted) && c.id !== origen.id),
          o.b,
        );
      destino ??=
        pick(otras, o.b) ??
        pick(
          vivas(e).filter((c) => c.id !== origen.id),
          o.b,
        ) ??
        origen;
      const et = [...etiquetasDeCuenta(origen), ...etiquetasDeCuenta(destino)];
      if (destino.id === origen.id) et.push("misma_cuenta");
      const fecha = fechaDe(
        o.fecha,
        e.hoy,
        origen.openedOn > destino.openedOn ? origen.openedOn : destino.openedOn,
      );
      et.push(...etiquetasDeFecha(fecha, e.hoy), ...etiquetasDeMonto(o.monto));
      if (fecha < origen.openedOn || fecha < destino.openedOn) {
        et.push("fecha_antes_de_la_apertura");
      }
      return ya(
        {
          tipo: "crear_movimiento",
          id: idMov,
          kind: "transfer",
          amountCents: o.monto,
          accountId: origen.id,
          counterAccountId: destino.id,
          categoryId: null,
          subcategoryId: null,
          occurredOn: fecha,
        },
        et,
      );
    }
    case "ajustar": {
      const cuenta =
        (o.mala && o.d % 2 === 0
          ? pick(
              e.cuentas.filter((c) => c.archived),
              o.a,
            )
          : undefined) ??
        pick(activas(e), o.a) ??
        pick(vivas(e), o.a);
      if (!cuenta) return null;
      const saldo = saldoDe(e, cuenta.id);
      // Fuera de ±MAX el contrato no deja decir «saldo esperado»: no se genera.
      if (saldo > MAX || saldo < -MAX) return null;
      // Un 40 % de las veces el objetivo es 0: deja la cuenta lista para archivarla.
      const objetivo = o.b % 5 < 2 ? 0n : o.signo ? o.monto : -o.monto;
      const et = [
        ...etiquetasDeCuenta(cuenta),
        ...etiquetasDeMonto(objetivo < 0n ? -objetivo : objetivo),
      ];
      let esperado = saldo;
      if (o.mala && o.c % 2 === 0) {
        esperado = saldo === MAX ? saldo - 1n : saldo + 1n;
        et.push("saldo_esperado_viejo");
      }
      return ya(
        {
          tipo: "ajustar_saldo",
          id: idMov,
          accountId: cuenta.id,
          objetivoCents: objetivo,
          esperadoCents: esperado,
        },
        et,
      );
    }
    case "editar": {
      const editables = e.movimientos.filter((m) => !m.voided && !esAjusteMov(m.kind));
      const anulados = e.movimientos.filter((m) => m.voided);
      const m =
        (o.mala ? pick(anulados, o.a) : undefined) ??
        pick(editables, o.a) ??
        pick(e.movimientos, o.a);
      if (!m) return null;
      const et: string[] = [];
      if (m.voided) et.push("editar_anulado");
      if (esAjusteMov(m.kind)) et.push("editar_ajuste");
      const cambios: { -readonly [K in keyof CambiosMovimiento]: CambiosMovimiento[K] } = {};
      const bits = o.d;
      if (bits & 1) {
        // Un séptimo de las veces repite el monto guardado: «sin cambio».
        cambios.amountCents = o.b % 7 === 0 ? m.amountCents : o.monto;
        et.push(...etiquetasDeMonto(cambios.amountCents));
      }
      const otraCuenta = (sel: number, excluir: string | null) =>
        pick(
          activas(e).filter((c) => c.id !== excluir),
          sel,
        );
      if (m.kind === "transfer") {
        if (bits & 4) cambios.accountId = otraCuenta(o.a, m.counterAccountId)?.id;
        if (bits & 8) {
          cambios.counterAccountId =
            o.mala && bits & 16
              ? (cambios.accountId ?? m.accountId)
              : otraCuenta(o.b, m.accountId)?.id;
          if (cambios.counterAccountId === (cambios.accountId ?? m.accountId)) {
            et.push("misma_cuenta");
          }
        }
      } else {
        if (bits & 4) cambios.accountId = otraCuenta(o.a, null)?.id;
        if (m.kind === "expense" || m.kind === "refund") {
          if (bits & 8) {
            const nueva = pick(
              e.categorias.filter((c) => !c.archived && c.id !== m.categoryId),
              o.b,
            );
            if (nueva) {
              cambios.categoryId = nueva.id;
              // Sin `subcategoryId` en el cuerpo, la guardada (de la categoría vieja) queda mal.
              if (o.c % 3 === 1) cambios.subcategoryId = null;
              else if (o.c % 3 === 2)
                cambios.subcategoryId = pick(nueva.subcategorias, o.c)?.id ?? null;
            }
          } else if (bits & 16) {
            const cat = e.categorias.find((c) => c.id === m.categoryId);
            cambios.subcategoryId =
              o.c % 2 === 0 ? null : (pick(cat?.subcategorias ?? [], o.c)?.id ?? null);
          }
        }
      }
      if (bits & 2) {
        const fecha = fechaDe(o.fecha, e.hoy, aperturaDe(cambios.accountId ?? m.accountId));
        cambios.occurredOn = fecha;
        et.push(...etiquetasDeFecha(fecha, e.hoy));
      }
      if (Object.values(cambios).every((v) => v === undefined)) {
        cambios.amountCents = o.monto;
        et.push(...etiquetasDeMonto(o.monto));
      }
      const limpios = Object.fromEntries(
        Object.entries(cambios).filter(([, v]) => v !== undefined),
      ) as CambiosMovimiento;
      return ya({ tipo: "editar_movimiento", movementId: m.id, cambios: limpios }, et);
    }
    case "anular": {
      const vivos = e.movimientos.filter((m) => !m.voided);
      const m =
        (o.mala
          ? pick(
              e.movimientos.filter((x) => x.voided),
              o.a,
            )
          : undefined) ??
        pick(vivos, o.a) ??
        pick(e.movimientos, o.a);
      if (!m) return null;
      return ya(
        { tipo: "anular_movimiento", movementId: m.id },
        m.voided ? ["anular_anulado"] : [],
      );
    }
    case "archivar_cuenta": {
      // Prefiere una activa con saldo 0 (la única que se puede archivar).
      const ceros = activas(e).filter((c) => saldoDe(e, c.id) === 0n);
      const cuenta =
        (o.mala ? undefined : pick(ceros, o.a)) ?? pick(activas(e), o.a) ?? pick(vivas(e), o.a);
      if (!cuenta) return null;
      return ya({ tipo: "archivar_cuenta", accountId: cuenta.id }, []);
    }
    case "desarchivar_cuenta": {
      const cuenta =
        pick(
          e.cuentas.filter((c) => c.archived),
          o.a,
        ) ?? pick(vivas(e), o.a);
      if (!cuenta) return null;
      return ya({ tipo: "desarchivar_cuenta", accountId: cuenta.id }, []);
    }
    case "borrar_cuenta": {
      const sinMovimientos = vivas(e).filter(
        (c) => !e.movimientos.some((m) => m.accountId === c.id || m.counterAccountId === c.id),
      );
      const cuenta =
        (o.b % 2 === 0 ? pick(sinMovimientos, o.a) : undefined) ??
        pick(vivas(e), o.a) ??
        pick(e.cuentas, o.a);
      if (!cuenta) return null;
      return ya({ tipo: "borrar_cuenta", accountId: cuenta.id }, []);
    }
    case "archivar_categoria": {
      const categoria =
        pick(
          e.categorias.filter((c) => !c.archived),
          o.a,
        ) ?? pick(e.categorias, o.a);
      if (!categoria) return null;
      return ya({ tipo: "archivar_categoria", categoryId: categoria.id }, []);
    }
    case "desarchivar_categoria": {
      const categoria =
        pick(
          e.categorias.filter((c) => c.archived),
          o.a,
        ) ?? pick(e.categorias, o.a);
      if (!categoria) return null;
      return ya({ tipo: "desarchivar_categoria", categoryId: categoria.id }, []);
    }
    case "crear_categoria":
      return ya({ tipo: "crear_categoria", id: `c${e.categorias.length + 1 + indice}` }, []);
    case "fijar_celda":
      return concretarFijar(e, o);
    case "mover":
      return concretarMover(e, o);
    case "repetir_mes":
      return concretarRepetir(e, o);
  }
}

// ───────────────────────────── asignaciones (F5-05b) ─────────────────────────────

/** El primer día del mes que sigue a «hoy»: un periodo futuro para la app (la base lo aceptaría, D6). */
function periodoFuturo(hoy: string): string {
  const [anio = 0, mes = 1] = hoy.slice(0, 7).split("-").map(Number);
  return mes === 12 ? `${anio + 1}-01-01` : `${anio}-${String(mes + 1).padStart(2, "0")}-01`;
}

/** El periodo de la celda (`YYYY-MM-01`): el actual dos de cada tres veces; si no, uno de los últimos seis meses. */
function periodoDeCelda(e: EstadoEspacio, o: OpAbstracta): string {
  const mes = o.d % 3 === 0 ? MESES[o.fecha.mes % MESES.length]! : MESES[0];
  return `${mes}-01`;
}

const celdaDe = (e: EstadoEspacio, categoryId: string, periodo: string) =>
  e.asignaciones.find((a) => a.categoryId === categoryId && a.periodo === periodo);

/** `version` que NO es la vigente de la celda: `null` con celda, `vigente + 1`, o `1` sin celda. */
function versionVieja(celda: { version: number } | undefined, sel: number): number | null {
  if (!celda) return 1;
  return sel % 2 === 0 ? null : celda.version + 1;
}

const acotar = (x: bigint): bigint => (x > MAX ? MAX : x < -MAX ? -MAX : x);

function concretarFijar(e: EstadoEspacio, o: OpAbstracta): Concretada | null {
  const activasCat = e.categorias.filter((c) => !c.archived);
  const rotas = e.categorias.filter((c) => c.archived);
  // Las inválidas a propósito (una de cuatro `mala`): se reparten por `c`.
  const variante = o.mala ? o.c % 6 : -1;
  const categoria =
    (variante === 0 ? pick(rotas, o.a) : undefined) ??
    pick(activasCat, o.a) ??
    pick(e.categorias, o.a);
  if (!categoria) return null;
  const periodo = variante === 1 ? periodoFuturo(e.hoy) : periodoDeCelda(e, o);
  const celda = celdaDe(e, categoria.id, periodo);
  const actual = celda?.centavos ?? 0n;
  const pa = derivados(e).porAsignarCents;
  const quedaPorAsignar = pa > 0n ? pa : 0n;
  // El monto nuevo: quitar, subir dentro de lo que alcanza, bajar, repetir, o una celda negativa grande (sin PA que gastar).
  let nuevo: bigint;
  switch (o.b % 6) {
    case 0:
      nuevo = 0n;
      break;
    case 1:
    case 2:
      nuevo = acotar(actual + (o.monto % (quedaPorAsignar + 1n)));
      break;
    case 3:
      nuevo = acotar(actual - (o.monto % 100_000n));
      break;
    case 4:
      nuevo = actual;
      break;
    default:
      nuevo = o.signo ? acotar(actual + (o.monto % 10_000n)) : -o.monto;
  }
  let version: number | null = celda?.version ?? null;
  const et: string[] = [];
  if (variante === 0 && nuevo === actual) nuevo = actual === MAX ? actual - 1n : actual + 1n;
  if (variante === 1) et.push("asignacion_periodo_futuro");
  if (variante === 2) {
    version = versionVieja(celda, o.d);
    et.push("asignacion_version_vieja");
  }
  if (variante === 3) {
    // Subir más de lo que alcanza (si el tope A-1 lo permite).
    const quiere = actual + quedaPorAsignar + 1n;
    if (quiere <= MAX) nuevo = quiere;
  }
  if (nuevo > actual && pa - (nuevo - actual) < 0n) et.push("asignacion_sin_pa");
  // Archivada: se rechaza de seguro salvo con la versión vigente y el mismo monto (200 sin escribir).
  if (categoria.archived && !(version === (celda?.version ?? null) && nuevo === actual)) {
    et.push("asignacion_categoria_archivada");
  }
  et.push(...etiquetasDeMonto(nuevo < 0n ? -nuevo : nuevo));
  return ya(
    { tipo: "fijar_celda", categoryId: categoria.id, periodo, centavos: nuevo, version },
    et,
  );
}

function concretarMover(e: EstadoEspacio, o: OpAbstracta): Concretada | null {
  if (e.categorias.length < 2) return null;
  const activasCat = e.categorias.filter((c) => !c.archived);
  const rotas = e.categorias.filter((c) => c.archived);
  const variante = o.mala ? o.c % 6 : -1;
  const periodo = variante === 2 ? periodoFuturo(e.hoy) : periodoDeCelda(e, o);
  let origen = pick(activasCat, o.a) ?? pick(e.categorias, o.a);
  if (!origen) return null;
  let destino =
    pick(
      activasCat.filter((c) => c.id !== origen!.id),
      o.b,
    ) ??
    pick(
      e.categorias.filter((c) => c.id !== origen!.id),
      o.b,
    );
  if (!destino) return null;
  let monto = (o.monto % 100_000n) + 1n;
  const et: string[] = [];
  if (variante === 0) {
    destino = origen;
    et.push("mover_misma_categoria");
  } else if (variante === 1) {
    const archivada = pick(rotas, o.d);
    if (archivada) {
      // La archivada va de origen o de destino, y las dos nunca son la misma.
      if (o.d % 2 === 0) {
        destino = archivada;
        if (origen.id === destino.id)
          origen =
            pick(
              activasCat.filter((c) => c.id !== archivada.id),
              o.a,
            ) ?? origen;
      } else {
        origen = archivada;
        if (origen.id === destino.id)
          destino =
            pick(
              activasCat.filter((c) => c.id !== archivada.id),
              o.b,
            ) ?? destino;
      }
      if (origen.id !== destino.id) et.push("mover_categoria_archivada");
    }
  } else if (variante === 2) {
    et.push("asignacion_periodo_futuro");
  } else if (variante === 4) {
    // Una celda que se saldría de ±MAX: el origen negativo o el destino positivo de ESTE periodo.
    const celdas = e.asignaciones.filter((a) => a.periodo === periodo);
    const negativa = celdas.find((a) => a.centavos < 0n);
    const positiva = celdas.find((a) => a.centavos > 0n);
    if (negativa) {
      origen = e.categorias.find((c) => c.id === negativa.categoryId) ?? origen;
      destino =
        pick(
          e.categorias.filter((c) => c.id !== origen!.id),
          o.b,
        ) ?? destino;
      monto = MAX + negativa.centavos + 1n;
      et.push("celda_fuera_de_rango");
    } else if (positiva) {
      destino = e.categorias.find((c) => c.id === positiva.categoryId) ?? destino;
      origen =
        pick(
          e.categorias.filter((c) => c.id !== destino!.id),
          o.a,
        ) ?? origen;
      monto = MAX - positiva.centavos + 1n;
      et.push("celda_fuera_de_rango");
    }
  }
  const celdaO = celdaDe(e, origen.id, periodo);
  const celdaD = celdaDe(e, destino.id, periodo);
  let fromVersion: number | null = celdaO?.version ?? null;
  let toVersion: number | null = celdaD?.version ?? null;
  if (variante === 3) {
    if (o.d % 2 === 0) fromVersion = versionVieja(celdaO, o.d);
    else toVersion = versionVieja(celdaD, o.d);
    et.push("asignacion_version_vieja");
  }
  et.push(...etiquetasDeMonto(monto));
  return ya(
    {
      tipo: "mover_asignacion",
      fromCategoryId: origen.id,
      toCategoryId: destino.id,
      periodo,
      centavos: monto,
      fromVersion,
      toVersion,
    },
    et,
  );
}

/**
 * No vacuidad del diferencial (c58): el estado tiene asignaciones (celda ≠ 0) y gastos vigentes, y entre las dos cosas al menos
 * dos periodos distintos (`YYYY-MM`).
 */
export function tieneAsignacionesYGastosEnDosPeriodos(estado: EstadoEspacio): boolean {
  const asignados = new Set(
    estado.asignaciones.filter((a) => a.centavos !== 0n).map((a) => a.periodo.slice(0, 7)),
  );
  const gastados = new Set(
    estado.movimientos
      .filter((m) => !m.voided && (m.kind === "expense" || m.kind === "refund"))
      .map((m) => m.occurredOn.slice(0, 7)),
  );
  return (
    asignados.size >= 1 && gastados.size >= 1 && new Set([...asignados, ...gastados]).size >= 2
  );
}

// ───────────────────────────── repetir mes (F5-05c) ─────────────────────────────

/**
 * Lo que falta de PA para repetir el mes anterior en `periodo`: 0 si alcanza o si NO hay nada que copiar (con PA negativo y sin
 * items el faltante de la vista es > 0, pero el conjunto vacío se acepta sin mirar PA, D5).
 */
const faltanteDeRepetir = (e: EstadoEspacio, periodo: string): bigint => {
  const vista = vistaRepetirDe(e, periodo);
  return vista.items.length > 0 ? vista.faltanteCents : 0n;
};

function concretarRepetir(e: EstadoEspacio, o: OpAbstracta): Concretada | null {
  let periodo = periodoDeCelda(e, o);
  if (o.mala) {
    // La inválida a propósito: un periodo (desde el elegido) cuyo total no cabe en PA, si lo hay.
    const desde = Math.max(0, MESES.indexOf(periodo.slice(0, 7) as (typeof MESES)[number]));
    for (let i = 0; i < MESES.length; i++) {
      const candidato = `${MESES[(desde + i) % MESES.length]!}-01`;
      if (faltanteDeRepetir(e, candidato) > 0n) {
        periodo = candidato;
        break;
      }
    }
  }
  const et = faltanteDeRepetir(e, periodo) > 0n ? ["repetir_sin_pa"] : [];
  return ya({ tipo: "repetir_mes", periodo }, et);
}

// ───────────────────────────── correr una secuencia en el dominio ─────────────────────────────

export type Paso = {
  readonly abstracta: OpAbstracta;
  /** `null` si no había con qué armarla (se salta). */
  readonly concreta: OperacionEspacio | null;
  readonly etiquetas: string[];
  readonly antes: EstadoEspacio;
  readonly resultado: ResultadoEspacio | null;
};

/** La secuencia sobre el dominio: cada operación se concreta contra el estado de ESE momento. */
export function correrSecuencia(
  inicial: EstadoEspacio,
  secuencia: readonly OpAbstracta[],
): { pasos: Paso[]; final: EstadoEspacio } {
  const pasos: Paso[] = [];
  let estado = inicial;
  for (const abstracta of secuencia) {
    const c = concretar(estado, abstracta);
    if (!c) {
      pasos.push({ abstracta, concreta: null, etiquetas: [], antes: estado, resultado: null });
      continue;
    }
    const resultado = aplicarOperacion(estado, c.op);
    pasos.push({ abstracta, concreta: c.op, etiquetas: c.etiquetas, antes: estado, resultado });
    estado = resultado.estado;
  }
  return { pasos, final: estado };
}

/** P-7 (D-d): anular el viejo + insertar el resultado fusionado SIN validar (lo que dice el caso 56). */
export function anularEInsertar(
  estado: EstadoEspacio,
  movementId: string,
  cambios: CambiosMovimiento,
): EstadoEspacio {
  const viejo = estado.movimientos.find((m) => m.id === movementId);
  if (!viejo) throw new Error("anularEInsertar: el movimiento no existe");
  const r = fusionar(
    {
      kind: viejo.kind,
      amountCents: viejo.amountCents,
      accountId: viejo.accountId,
      counterAccountId: viejo.counterAccountId,
      categoryId: viejo.categoryId,
      subcategoryId: viejo.subcategoryId,
      occurredOn: viejo.occurredOn,
      note: null,
    },
    cambios,
  );
  return {
    ...estado,
    movimientos: [
      ...estado.movimientos.map((m) => (m.id === movementId ? { ...m, voided: true } : m)),
      {
        id: `${movementId}-nuevo`,
        kind: viejo.kind,
        direction: viejo.direction,
        amountCents: r.amountCents,
        accountId: r.accountId,
        counterAccountId: r.counterAccountId,
        categoryId: r.categoryId,
        subcategoryId: r.subcategoryId,
        occurredOn: r.occurredOn,
        voided: false,
        version: 1,
      },
    ],
  };
}
