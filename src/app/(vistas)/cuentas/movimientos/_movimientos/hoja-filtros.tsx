"use client";

import { useState } from "react";
import type { SalidaListaCuentas } from "@/contracts/accounts";
import type { SalidaListaCategorias } from "@/contracts/categories";
import { textoDeProblema } from "../../../../_cliente/api";
import { Aviso } from "../../../../_cliente/campos";
import { periodoActual, periodoAnterior } from "../../../../_cliente/fechas";
import { Button } from "../../../../_ui/button";
import { Correo } from "../../../../_ui/correo";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "../../../../_ui/drawer";
import { Grupo, OpcionBoton, OpcionRadio } from "../../../movimiento/_movimiento/controles";
import { problemaDe } from "../../_cuentas/consultas";
import { ListaCuenta } from "../../_cuentas/controles";
import { cuentaConTitular, etiquetaTitular } from "../../_cuentas/etiquetas";
import {
  elegirCategoria,
  etiquetaTipo,
  mesesOfrecidos,
  nombreDeMes,
  TIPOS_FILTRO,
  valorDeTitular,
  type Filtros,
} from "./filtros";

/** Lo que la hoja necesita de una consulta de TanStack Query. */
type Consulta<T> = {
  data: T | undefined;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
};
type PropsCuerpo = {
  filtros: Filtros;
  cuentas: Consulta<SalidaListaCuentas>;
  categorias: Consulta<SalidaListaCategorias>;
  /** «Ver movimientos». */
  alAplicar: (filtros: Filtros) => void;
};

/** La hoja de filtros. Lo elegido vive aquí hasta «Ver movimientos»: cerrarla de otra forma no cambia nada (c29). */
export function HojaFiltros({
  abierta,
  alCerrar,
  ...resto
}: PropsCuerpo & { abierta: boolean; alCerrar: () => void }) {
  return (
    <Drawer open={abierta} onOpenChange={(abre) => !abre && alCerrar()}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Filtrar movimientos</DrawerTitle>
          <DrawerDescription className="sr-only">Elige qué movimientos ver.</DrawerDescription>
        </DrawerHeader>
        <Cuerpo {...resto} />
      </DrawerContent>
    </Drawer>
  );
}

function Cuerpo({ filtros, cuentas, categorias, alAplicar }: PropsCuerpo) {
  const [f, setF] = useState(filtros);
  const cambiar = (parcial: Partial<Filtros>) => setF((previo) => ({ ...previo, ...parcial }));
  const actual = periodoActual();
  const categoria = categorias.data?.categories.find((c) => c.id === f.categoria);
  return (
    <div className="flex min-h-0 flex-col overflow-y-auto">
      <div className="px-6 pb-2">
        <Grupo titulo="Mes">
          <Opciones>
            {(
              [
                [null, "Todos los meses"],
                [actual, "Este mes"],
                [periodoAnterior(actual), "Mes pasado"],
              ] as const
            ).map(([mes, texto]) => (
              <OpcionRadio
                key={texto}
                nombre="filtro-mes"
                valor={mes ?? ""}
                elegido={f.mes === mes}
                alElegir={() => cambiar({ mes })}
              >
                {texto}
              </OpcionRadio>
            ))}
          </Opciones>
        </Grupo>
        <Grupo titulo="Tipo">
          <Opciones>
            {TIPOS_FILTRO.map((t) => {
              const puesto = f.tipos.includes(t);
              return (
                <OpcionBoton
                  key={t}
                  activo={puesto}
                  aria-pressed={puesto}
                  onClick={() =>
                    cambiar({
                      tipos: TIPOS_FILTRO.filter((x) => (x === t ? !puesto : f.tipos.includes(x))),
                    })
                  }
                >
                  {etiquetaTipo(t)}
                </OpcionBoton>
              );
            })}
          </Opciones>
        </Grupo>
        {cuentas.data ? (
          <CamposDeCuentas f={f} datos={cuentas.data} actual={actual} alCambiar={cambiar} />
        ) : (
          <SinDatos consulta={cuentas} />
        )}
        {categorias.data ? (
          <>
            <Lista
              etiqueta="Categoría"
              valor={f.categoria}
              opciones={categorias.data.categories}
              alCambiar={(id) => setF((previo) => elegirCategoria(previo, id))}
            />
            {f.categoria !== null ? (
              <Lista
                etiqueta="Subcategoría"
                valor={f.subcategoria}
                opciones={categoria?.subcategories ?? []}
                alCambiar={(subcategoria) => cambiar({ subcategoria })}
              />
            ) : null}
          </>
        ) : (
          <SinDatos consulta={categorias} />
        )}
        <Grupo titulo="Anulados">
          <Opciones>
            <OpcionBoton
              activo={f.sinAnulados}
              aria-pressed={f.sinAnulados}
              onClick={() => cambiar({ sinAnulados: !f.sinAnulados })}
            >
              Sin anulados
            </OpcionBoton>
          </Opciones>
        </Grupo>
      </div>
      <DrawerFooter className="mt-4">
        <Button onClick={() => alAplicar(f)}>Ver movimientos</Button>
        <DrawerClose render={<Button variant="ghost" type="button" />}>Cancelar</DrawerClose>
      </DrawerFooter>
    </div>
  );
}

/** Lo que sale de E-18: «Otro mes» (hasta la apertura más antigua), el titular y la cuenta. */
function CamposDeCuentas({
  f,
  datos,
  actual,
  alCambiar,
}: {
  f: Filtros;
  datos: SalidaListaCuentas;
  actual: string;
  alCambiar: (parcial: Partial<Filtros>) => void;
}) {
  const ofrecidos = mesesOfrecidos(
    actual,
    datos.accounts.map((c) => c.openedOn),
  );
  // Un mes de la URL que no se ofrece se muestra igual: la lista ya lo está usando.
  const meses =
    f.mes === null || ofrecidos.includes(f.mes)
      ? ofrecidos
      : [...ofrecidos, f.mes].sort().reverse();
  return (
    <>
      <ListaCuenta
        etiqueta="Otro mes"
        value={f.mes ?? ""}
        onChange={(e) => alCambiar({ mes: e.target.value || null })}
      >
        <option value="">Todos los meses</option>
        {meses.map((m) => (
          <option key={m} value={m}>
            {nombreDeMes(m)}
          </option>
        ))}
      </ListaCuenta>
      <Grupo titulo="Titular">
        <Opciones>
          <OpcionRadio
            nombre="filtro-titular"
            valor=""
            elegido={f.titular === null}
            alElegir={() => alCambiar({ titular: null })}
          >
            Todos
          </OpcionRadio>
          {datos.totals.byHolder.map(({ holder }) => {
            const valor = valorDeTitular(holder);
            return (
              <OpcionRadio
                key={valor}
                nombre="filtro-titular"
                valor={valor}
                elegido={f.titular === valor}
                alElegir={() => alCambiar({ titular: valor })}
                className="max-w-full"
              >
                <span className="block min-w-0 break-words">
                  <Correo valor={etiquetaTitular(holder)} />
                </span>
              </OpcionRadio>
            );
          })}
        </Opciones>
      </Grupo>
      <Lista
        etiqueta="Cuenta"
        valor={f.cuenta}
        opciones={datos.accounts.map((c) => ({ ...c, name: cuentaConTitular(c.name, c.holder) }))}
        alCambiar={(cuenta) => alCambiar({ cuenta })}
      />
    </>
  );
}

function Opciones({ children }: { children: React.ReactNode }) {
  return <div className="mt-1 flex flex-wrap gap-2">{children}</div>;
}

/** Lista nativa con lo archivado aparte (c32). */
function Lista({
  etiqueta,
  valor,
  opciones,
  alCambiar,
}: {
  etiqueta: string;
  valor: string | null;
  opciones: { id: string; name: string; archived: boolean }[];
  alCambiar: (id: string | null) => void;
}) {
  const pintar = (archivadas: boolean) =>
    opciones
      .filter((o) => o.archived === archivadas)
      .map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ));
  const viejas = pintar(true);
  return (
    <ListaCuenta
      etiqueta={etiqueta}
      value={valor ?? ""}
      onChange={(e) => alCambiar(e.target.value || null)}
    >
      <option value="">Todas</option>
      {/* Un id de la URL que no está en la lista: se muestra que hay algo puesto. */}
      {valor !== null && !opciones.some((o) => o.id === valor) ? (
        <option value={valor}>{etiqueta}</option>
      ) : null}
      {pintar(false)}
      {viejas.length > 0 ? <optgroup label="Archivadas">{viejas}</optgroup> : null}
    </ListaCuenta>
  );
}

/** En lugar de los campos que dependen de una consulta que no ha llegado o falló (c34). */
function SinDatos({ consulta }: { consulta: Consulta<unknown> }) {
  if (!consulta.isError) {
    return (
      <p role="status" className="mt-5 text-base text-foreground">
        Cargando…
      </p>
    );
  }
  return (
    <>
      <Aviso tipo="error">
        {textoDeProblema(problemaDe(consulta.error) ?? { code: "internal", status: 0 })}
      </Aviso>
      <Button variant="outline" className="mt-3 w-full" onClick={() => void consulta.refetch()}>
        Reintentar
      </Button>
    </>
  );
}
