/**
 * Server start-up hook (Next.js instrumentation). Turns on the per-request
 * API log (lib/request-log.ts) in production; in `next dev` only with
 * API_REQUEST_LOG=1, to keep the dev terminal quiet.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (
    process.env.NODE_ENV !== "production" &&
    process.env.API_REQUEST_LOG !== "1"
  )
    return;
  const { installRequestLog } = await import("./lib/request-log");
  installRequestLog();
}
