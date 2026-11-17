import * as Sentry from "@sentry/nextjs";

/**
 * Server start-up hook (Next.js instrumentation). Starts Sentry for the
 * server/edge runtime, then turns on the per-request API log
 * (lib/request-log.ts) in production; in `next dev` only with
 * API_REQUEST_LOG=1, to keep the dev terminal quiet.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }

  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (
    process.env.NODE_ENV !== "production" &&
    process.env.API_REQUEST_LOG !== "1"
  )
    return;
  const { installRequestLog } = await import("./lib/request-log");
  installRequestLog();
}

// Capture errors from Server Components, route handlers and the proxy.
export const onRequestError = Sentry.captureRequestError;
