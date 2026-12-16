/**
 * F5-07d3 [c14] · Base inalcanzable: con el cliente real (`crearPrisma`) y `manejar()`, una base que no
 * contesta se ve como «reintenta» (503 + Retry-After) y avisa (`reportar` una vez), sin filtrar el host
 * ni el puerto ni en el log ni en la respuesta.
 *
 * Tres formas de no alcanzarla: un puerto cerrado (se abre y se cierra un servidor propio para obtener
 * uno libre), un host `.invalid` (nunca resuelve) y un servidor que acepta la conexión y no escribe
 * nada (el connect timeout de `pg-pool`). Sin sueños fijos: el plazo lo pone el propio cliente.
 */
import net from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { crearPrisma } from "@/server/shared/db/client";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { manejar } from "@/server/shared/http/manejar";
import { crearLogger } from "@/server/shared/log";

const URL_APP = process.env.TEST_APP_DATABASE_URL;
if (!URL_APP)
  throw new Error("TEST_APP_DATABASE_URL no está definida (ver README, «Pruebas de la base»).");
const base = new URL(URL_APP);
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(base.hostname)) {
  throw new Error("Estas pruebas solo corren contra un Postgres local.");
}

const abiertos: PrismaClient[] = [];
const servidores: net.Server[] = [];
const conexiones = new Set<net.Socket>();
afterAll(async () => {
  await Promise.all(abiertos.map((c) => c.$disconnect()));
  // `server.close` espera a que cierren las conexiones abiertas: la del servidor mudo no se cierra sola.
  for (const c of conexiones) c.destroy();
  await Promise.all(servidores.map((s) => new Promise((r) => s.close(r))));
});

function escuchar(alConectar?: (s: net.Socket) => void): Promise<net.Server> {
  return new Promise((resolver, rechazar) => {
    const s = net.createServer((sock) => {
      conexiones.add(sock);
      sock.on("error", () => undefined);
      alConectar?.(sock);
    });
    s.once("error", rechazar);
    s.listen(0, "127.0.0.1", () => resolver(s));
  });
}
const puertoDe = (s: net.Server) => (s.address() as net.AddressInfo).port;

/** Un puerto que estuvo abierto un instante y ya no: nadie escucha. */
async function puertoCerrado(): Promise<number> {
  const s = await escuchar();
  const puerto = puertoDe(s);
  await new Promise((r) => s.close(r));
  return puerto;
}

function urlCon(host: string, puerto: number): string {
  const u = new URL(URL_APP!);
  u.hostname = host;
  u.port = String(puerto);
  return u.toString();
}

async function pedir(url: string) {
  const lineas: string[] = [];
  const log = crearLogger((l) => lineas.push(l));
  const prisma = crearPrisma(
    { url, local: true, ca: undefined },
    crearLogger(() => {}),
  );
  abiertos.push(prisma);
  const reportes: { err: unknown; errorCode: string }[] = [];
  const handler = manejar(
    { ruta: "/api/v1/health/ready", metodo: "GET" },
    async () => {
      await prisma.$queryRaw`SELECT 1`;
      return new Response("ok");
    },
    {
      log,
      reportar: (err, datos) => {
        reportes.push({ err, errorCode: datos.errorCode });
      },
    },
  );
  const res = await handler(new Request("http://localhost/api/v1/health/ready"));
  return { res, cuerpo: await res.text(), lineas, reportes };
}

function esperaSer503(
  r: Awaited<ReturnType<typeof pedir>>,
  secretos: string[],
  errorCodeEsperado: RegExp,
) {
  expect(r.res.status).toBe(503);
  expect(r.res.headers.get("Retry-After")).not.toBeNull();
  expect(r.reportes).toHaveLength(1);
  expect(r.reportes[0]!.errorCode).toMatch(errorCodeEsperado);
  const salida = r.lineas.join("\n") + r.cuerpo;
  for (const s of secretos) expect(salida, `la salida lleva «${s}»`).not.toContain(s);
}

describe("F5-07d3 [c14] base inalcanzable → 503 con Retry-After y aviso", () => {
  it("puerto cerrado (ECONNREFUSED)", async () => {
    const puerto = await puertoCerrado();
    const r = await pedir(urlCon("127.0.0.1", puerto));
    esperaSer503(r, [String(puerto), "127.0.0.1"], /^(DatabaseNotReachable|ECONNREFUSED)$/);
  });

  it("host .invalid (no resuelve)", async () => {
    const r = await pedir(urlCon("base-que-no-existe.invalid", 5432));
    esperaSer503(
      r,
      ["base-que-no-existe", ".invalid", "5432"],
      /^(DatabaseNotReachable|ENOTFOUND|EAI_AGAIN)$/,
    );
  });

  it("un servidor que acepta la conexión y nunca responde (connect timeout de pg-pool)", async () => {
    const mudo = await escuchar();
    servidores.push(mudo);
    const puerto = puertoDe(mudo);
    const r = await pedir(urlCon("127.0.0.1", puerto));
    esperaSer503(r, [String(puerto), "127.0.0.1"], /^connect_timeout$/);
  });
});
