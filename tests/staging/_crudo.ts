/**
 * F5-07d1 · Petición cruda para los ataques contra staging. `fetch` no deja mandar lo que un atacante manda: sin `Origin`,
 * `Origin: null`, bytes exactos, un cuerpo sin `Content-Length` (por trozos), otro `Content-Type`, `DELETE`, `OPTIONS`.
 * Con `node:http(s)` lo que se pide es lo que sale. La ruta se manda tal cual (sin que `URL` la normalice).
 *
 * No sabe de guardias ni de contadores: eso lo pone `crearCliente().crudo()`. Aquí solo se manda y se lee.
 */
import http from "node:http";
import https from "node:https";

export type OpcionesCrudas = {
  metodo: string;
  /** `string` → esa cabecera `Origin`; `null` o ausente → no se manda ninguna (ni `null`). */
  origin?: string | null;
  cuerpo?: Buffer | string;
  /** Sin `Content-Length`: `Transfer-Encoding: chunked`, en dos trozos o más. */
  porTrozos?: boolean;
  /** Ausente → `application/json` si hay cuerpo; `null` → ninguno. */
  contentType?: string | null;
  cookie?: string;
  cabeceras?: Readonly<Record<string, string>>;
  plazoMs?: number;
};

export type RespuestaCruda = {
  readonly status: number;
  readonly headers: Headers;
  readonly texto: string;
};

export function peticionCruda(
  base: string,
  ruta: string,
  op: OpcionesCrudas,
): Promise<RespuestaCruda> {
  const destino = new URL(base);
  const cliente = destino.protocol === "https:" ? https : http;
  const cuerpo = op.cuerpo === undefined ? undefined : Buffer.from(op.cuerpo);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (typeof op.origin === "string") headers.Origin = op.origin;
  if (cuerpo !== undefined && op.contentType !== null) {
    headers["Content-Type"] = op.contentType ?? "application/json";
  }
  if (op.cookie) headers.Cookie = op.cookie;
  if (cuerpo !== undefined) {
    if (op.porTrozos) headers["Transfer-Encoding"] = "chunked";
    else headers["Content-Length"] = String(cuerpo.length);
  }
  Object.assign(headers, op.cabeceras);

  return new Promise((resolver, rechazar) => {
    const peticion = cliente.request(
      {
        hostname: destino.hostname,
        port: destino.port === "" ? undefined : Number(destino.port),
        path: ruta,
        method: op.metodo,
        headers,
        agent: false,
      },
      (res) => {
        const partes: Buffer[] = [];
        res.on("data", (d: Buffer) => partes.push(d));
        res.on("error", rechazar);
        res.on("end", () => {
          const h = new Headers();
          for (let i = 0; i + 1 < res.rawHeaders.length; i += 2) {
            h.append(res.rawHeaders[i] ?? "", res.rawHeaders[i + 1] ?? "");
          }
          resolver({
            status: res.statusCode ?? 0,
            headers: h,
            texto: Buffer.concat(partes).toString("utf8"),
          });
        });
      },
    );
    peticion.setTimeout(op.plazoMs ?? 60_000, () => peticion.destroy(new Error("TimeoutError")));
    peticion.on("error", rechazar);
    if (cuerpo === undefined) {
      peticion.end();
    } else if (op.porTrozos) {
      const mitad = Math.max(1, Math.floor(cuerpo.length / 2));
      peticion.write(cuerpo.subarray(0, mitad));
      peticion.write(cuerpo.subarray(mitad));
      peticion.end();
    } else {
      peticion.end(cuerpo);
    }
  });
}
