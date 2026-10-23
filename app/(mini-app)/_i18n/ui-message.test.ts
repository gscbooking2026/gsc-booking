import { describe, expect, it } from "vitest";
import { CustomerFetchError } from "../_lib/api";
import { translate } from "./translate";
import type { Lang, TextKey, Vars } from "./types";
import { messageFromError, messageText } from "./ui-message";

/** What a caller renders for `e` in `lang`, with the real dictionaries. */
const shown = (e: unknown, fallback: TextKey, lang: Lang) =>
  messageText(messageFromError(e, fallback), lang, (key: TextKey, vars?: Vars) => translate(lang, key, vars));

describe("messageFromError", () => {
  it("passes server text through", () =>
    expect(messageFromError(new CustomerFetchError("Insufficient credit balance.", 402), "errors.generic" as never)).toEqual({
      raw: "Insufficient credit balance.",
    }));
  it("translates our own request fallback", () =>
    expect(
      messageFromError(new CustomerFetchError("Request to /api/x failed (502)", 502, false, "/api/x"), "errors.generic" as never),
    ).toEqual({ key: "errors.requestFailed", vars: { url: "/api/x", status: 502 } }));
  it("keeps a plain Error's message for English, with the fallback for Khmer", () =>
    expect(messageFromError(new TypeError("Failed to fetch"), "errors.generic" as never)).toEqual({
      key: "errors.generic",
      enRaw: "Failed to fetch",
    }));
  it("uses the fallback for an empty server message", () =>
    expect(messageFromError(new CustomerFetchError("", 500), "book.errors.paymentFailed")).toEqual({
      key: "book.errors.paymentFailed",
    }));
  it("uses the fallback for a plain Error with no message", () =>
    expect(messageFromError(new Error(""), "topup.startFailed")).toEqual({ key: "topup.startFailed" }));
  it("uses the fallback for a non-Error", () =>
    expect(messageFromError("boom", "book.errors.createFailed" as never)).toEqual({ key: "book.errors.createFailed" }));
});

describe("messageText", () => {
  it("renders either kind", () => {
    const t = (k: string) => `T(${k})`;
    expect(messageText({ raw: "x" }, "km", t as never)).toBe("x");
    expect(messageText({ key: "a.b" as never }, "en", t as never)).toBe("T(a.b)");
  });
  it("shows the raw English text only in English", () => {
    const t = (k: string) => `T(${k})`;
    const m = { key: "a.b" as never, enRaw: "Load failed" };
    expect(messageText(m, "en", t as never)).toBe("Load failed");
    expect(messageText(m, "km", t as never)).toBe("T(a.b)");
  });
});

describe("what a failed request shows", () => {
  const network = new TypeError("Load failed");
  it("English: a network error's own message, as before", () =>
    expect(shown(network, "topup.startFailed", "en")).toBe("Load failed"));
  it("Khmer: the translated fallback instead", () =>
    expect(shown(network, "topup.startFailed", "km")).toBe(translate("km", "topup.startFailed")));
  it("server text is shown as-is in both languages", () => {
    const server = new CustomerFetchError("Insufficient credit balance.", 402);
    expect(shown(server, "topup.startFailed", "en")).toBe("Insufficient credit balance.");
    expect(shown(server, "topup.startFailed", "km")).toBe("Insufficient credit balance.");
  });
  it("an empty server message shows the fallback, never an empty box", () => {
    const empty = new CustomerFetchError("", 500);
    expect(shown(empty, "book.errors.createFailed", "en")).toBe("Failed to create booking.");
    expect(shown(empty, "book.errors.createFailed", "km")).toBe(translate("km", "book.errors.createFailed"));
  });
});
