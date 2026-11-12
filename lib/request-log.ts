import http from "node:http";
import { randomUUID } from "node:crypto";

/**
 * One JSON line per /api/* request on stdout (2026-11-12) — method, path,
 * status, duration — so DigitalOcean's runtime logs (and the Better Stack
 * forwarding) show the API traffic. `next start` prints nothing per request
 * on its own.
 *
 * Hooks the `request` event of Node's http.Server: `next start` serves from
 * a plain `http.createServer` in this same process, so every request passes
 * here. The query string is left out (paths only), and so are headers — the
 * Telegram init data rides in one.
 */
const INSTALLED = Symbol.for("gsc.requestLog");

type Emit = http.Server["emit"];

export function installRequestLog(): void {
  const proto = http.Server.prototype as http.Server & {
    [INSTALLED]?: boolean;
  };
  if (proto[INSTALLED]) return;
  proto[INSTALLED] = true;

  const emit: Emit = proto.emit;
  proto.emit = function (
    this: http.Server,
    event: string | symbol,
    ...args: unknown[]
  ) {
    if (event === "request") {
      logWhenDone(args[0] as http.IncomingMessage, args[1] as http.ServerResponse);
    }
    return (emit as (...a: unknown[]) => boolean).call(this, event, ...args);
  } as Emit;
}

function logWhenDone(req: http.IncomingMessage, res: http.ServerResponse) {
  const path = (req.url ?? "").split("?")[0];
  if (!path.startsWith("/api/")) return;
  const start = performance.now();
  const header = req.headers["x-request-id"];
  const reqId = (Array.isArray(header) ? header[0] : header) || randomUUID();
  // `close` fires both when the response finished and when the client went
  // away first — the latter marked `aborted`.
  res.once("close", () => {
    console.log(
      JSON.stringify({
        type: "api",
        method: req.method,
        path,
        status: res.statusCode,
        ms: Math.round(performance.now() - start),
        reqId,
        ...(res.writableFinished ? {} : { aborted: true }),
      }),
    );
  });
}
