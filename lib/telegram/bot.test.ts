import { afterEach, describe, expect, it, vi } from "vitest";
import { sendTelegramMessage } from "./bot";

describe("sendTelegramMessage", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("posts an HTML message to the Bot API for the chat", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:abc");
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendTelegramMessage("555", "<b>hi</b>");

    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.telegram.org/bot123:abc/sendMessage");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      chat_id: "555",
      text: "<b>hi</b>",
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });
  });

  it("reports a Telegram refusal without throwing and without the token", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:abc");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response('{"ok":false,"description":"Forbidden: bot was blocked"}', { status: 403 }),
      ),
    );

    const result = await sendTelegramMessage("555", "x");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("403");
      expect(result.error).not.toContain("123:abc");
    }
  });

  it("reports a network failure or timeout without throwing", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:abc");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("The operation was aborted due to timeout")));

    await expect(sendTelegramMessage("555", "x")).resolves.toEqual({
      ok: false,
      error: "The operation was aborted due to timeout",
    });
  });

  it("does not call Telegram when no bot token is configured", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendTelegramMessage("555", "x");

    expect(result).toEqual({ ok: false, error: "TELEGRAM_BOT_TOKEN is not set" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
