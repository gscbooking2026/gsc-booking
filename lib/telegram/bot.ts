/**
 * Sends a message as the bot through the Telegram Bot API.
 *
 * Best-effort by contract: it never throws. A notification is a courtesy on
 * top of a booking or payment that has already been committed, so a
 * Telegram outage, a timeout, or a user who never started the bot (403) must
 * not fail the request that triggered it — callers log `error` and move on.
 * The token sits in the request URL, so it is never put in `error`.
 */
const SEND_TIMEOUT_MS = 5_000;

export async function sendTelegramMessage(
  chatId: string,
  html: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, error: "TELEGRAM_BOT_TOKEN is not set" };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: html,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { ok: false, error: `HTTP ${res.status}: ${body.slice(0, 200)}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
