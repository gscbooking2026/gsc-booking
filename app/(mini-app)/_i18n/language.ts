import type { Lang, TextKey, Vars } from "./types";

export const STORAGE_KEY = "gsc.lang";

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

/** Storage can be missing or throw (private mode, blocked site data, SSR).
 *  Reads that throw give null; writes that throw are ignored. */
export function safeStorage(get: () => StorageLike | null | undefined): StorageLike | null {
  return {
    getItem(key) {
      try {
        return get()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        get()?.setItem(key, value);
      } catch {
        // Ignored: the choice still holds in memory for this session.
      }
    },
  };
}

function asLang(value: string | null | undefined): Lang | null {
  return value === "en" || value === "km" ? value : null;
}

/** Saved choice, then Telegram's language, then English. Never reads the browser locale. */
export function detectLanguage(input: { saved: Lang | null; telegramLanguageCode?: string | null }): Lang {
  if (input.saved) return input.saved;
  return input.telegramLanguageCode?.toLowerCase().startsWith("km") ? "km" : "en";
}

export function createLanguageStore(storage: StorageLike | null) {
  let saved: Lang | null = null;
  try {
    saved = asLang(storage?.getItem(STORAGE_KEY));
  } catch {
    saved = null;
  }
  let telegramCode: string | null | undefined;
  let current = detectLanguage({ saved, telegramLanguageCode: telegramCode });
  const listeners = new Set<() => void>();

  function update(next: Lang) {
    if (next === current) return;
    current = next;
    listeners.forEach((l) => l());
  }

  return {
    get: (): Lang => current,
    /** A pill pick: the only thing that writes storage. */
    choose(lang: Lang) {
      saved = lang;
      try {
        storage?.setItem(STORAGE_KEY, lang);
      } catch {
        // Ignored: kept in memory.
      }
      update(lang);
    },
    /** Telegram's hint. Changes the language only while nothing is saved. */
    setTelegramLanguageCode(code: string | null | undefined) {
      telegramCode = code;
      update(detectLanguage({ saved, telegramLanguageCode: telegramCode }));
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type LanguageStore = ReturnType<typeof createLanguageStore>;

/** Translates with the language current at call time, for text built in callbacks. */
export function createTranslateNow(
  store: Pick<LanguageStore, "get">,
  translate: (lang: Lang, key: TextKey, vars?: Vars) => string,
) {
  return (key: TextKey, vars?: Vars): string => translate(store.get(), key, vars);
}
