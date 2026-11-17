import { describe, expect, it, vi } from "vitest";
import {
  createLanguageStore,
  createTranslateNow,
  detectLanguage,
  safeStorage,
  type StorageLike,
} from "./language";
import { createTranslator } from "./translate";

function fake(initial: Record<string, string>) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

const throwingStorage: StorageLike = {
  getItem() {
    throw new Error("blocked");
  },
  setItem() {
    throw new Error("blocked");
  },
};

describe("detectLanguage", () => {
  it("prefers the saved choice", () =>
    expect(detectLanguage({ saved: "en", telegramLanguageCode: "km" })).toBe("en"));
  it("uses Telegram km when nothing is saved", () =>
    expect(detectLanguage({ saved: null, telegramLanguageCode: "km" })).toBe("km"));
  it("accepts a km region tag", () =>
    expect(detectLanguage({ saved: null, telegramLanguageCode: "km-KH" })).toBe("km"));
  it("defaults to English", () => {
    expect(detectLanguage({ saved: null, telegramLanguageCode: "ru" })).toBe("en");
    expect(detectLanguage({ saved: null })).toBe("en");
  });
});

describe("createLanguageStore", () => {
  it("restores a saved km on creation", () =>
    expect(createLanguageStore(fake({ "gsc.lang": "km" })).get()).toBe("km"));
  it("ignores a junk saved value", () =>
    expect(createLanguageStore(fake({ "gsc.lang": "fr" })).get()).toBe("en"));
  it("detection does not write storage", () => {
    const s = fake({});
    const store = createLanguageStore(s);
    store.setTelegramLanguageCode("km");
    expect(store.get()).toBe("km");
    expect(s.data["gsc.lang"]).toBeUndefined();
  });
  it("a pick writes storage and beats Telegram", () => {
    const s = fake({});
    const store = createLanguageStore(s);
    store.setTelegramLanguageCode("km");
    store.choose("en");
    expect(store.get()).toBe("en");
    expect(s.data["gsc.lang"]).toBe("en");
    store.setTelegramLanguageCode("km");
    expect(store.get()).toBe("en");
  });
  it("notifies subscribers on change, and not after unsubscribe", () => {
    const store = createLanguageStore(fake({}));
    const listener = vi.fn();
    const off = store.subscribe(listener);
    store.choose("km");
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    store.choose("en");
    expect(listener).toHaveBeenCalledTimes(1);
  });
  it("notifies when Telegram detection changes the language", () => {
    const store = createLanguageStore(fake({}));
    const listener = vi.fn();
    store.subscribe(listener);
    store.setTelegramLanguageCode("km");
    expect(listener).toHaveBeenCalledTimes(1);
    store.setTelegramLanguageCode("km");
    expect(listener).toHaveBeenCalledTimes(1);
  });
  it("survives storage that throws on read and write", () => {
    const store = createLanguageStore(safeStorage(() => throwingStorage));
    expect(store.get()).toBe("en");
    store.choose("km");
    expect(store.get()).toBe("km");
  });
  it("survives a getter that throws", () => {
    const s = safeStorage(() => {
      throw new Error("denied");
    });
    expect(createLanguageStore(s).get()).toBe("en");
  });
  it("survives no storage at all", () => {
    expect(createLanguageStore(null).get()).toBe("en");
    expect(createLanguageStore(safeStorage(() => null)).get()).toBe("en");
  });
});

describe("createTranslateNow", () => {
  const fixture = createTranslator({
    en: { a: { done: "Done", hi: "Hi {name}" } },
    km: { a: { done: "រួចរាល់" } },
  });
  it("reads the current language after choose()", () => {
    const store = createLanguageStore(fake({}));
    const now = createTranslateNow(store, fixture.translate);
    expect(now("a.done" as never)).toBe("Done");
    store.choose("km");
    expect(now("a.done" as never)).toBe("រួចរាល់");
  });
  it("passes vars through", () => {
    const now = createTranslateNow(createLanguageStore(null), fixture.translate);
    expect(now("a.hi" as never, { name: "Sok" })).toBe("Hi Sok");
  });
});
