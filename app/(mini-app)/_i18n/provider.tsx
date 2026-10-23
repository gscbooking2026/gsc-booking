"use client";

import {
  createContext,
  Fragment,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useTelegram } from "../_components/telegram-provider";
import { languageStore } from "./store";
import { headingOf, richParts, translate } from "./translate";
import type { Heading, HeadingKey, Lang, TextKey, Vars } from "./types";

interface I18n {
  lang: Lang;
  /** A pill pick: saved on this device, and every screen re-renders in it. */
  setLang(lang: Lang): void;
  t(key: TextKey, vars?: Vars): string;
  heading(key: HeadingKey): Heading;
  /** `t()` with `{slot}` placeholders filled by React nodes, as keyed fragments. */
  rich(key: TextKey, slots: Record<string, ReactNode>, vars?: Vars): ReactNode[];
}

function i18nFor(lang: Lang): I18n {
  return {
    lang,
    setLang: (next) => languageStore.choose(next),
    t: (key, vars) => translate(lang, key, vars),
    heading: (key) => headingOf(lang, key),
    rich: (key, slots, vars) =>
      richParts(translate(lang, key, vars), slots).map((part, i) => (
        <Fragment key={i}>{part as ReactNode}</Fragment>
      )),
  };
}

/** One value per language, so the context only changes when the language does. */
const I18N: Record<Lang, I18n> = { en: i18nFor("en"), km: i18nFor("km") };

/** English without a provider, e.g. a component rendered on its own. */
const I18nContext = createContext<I18n>(I18N.en);

const serverLanguage = (): Lang => "en";

/**
 * The Mini App's language, for every screen under it.
 *
 * The server always renders English, so hydration does too. The saved choice
 * is applied by a layout effect: its state update re-renders before the
 * browser paints, so a returning Khmer customer's first client paint is
 * already Khmer, with no hydration mismatch. Telegram's `language_code`
 * arrives with the commit that sets `webApp`, and its layout effect switches
 * the language before that commit paints. `TelegramProvider`'s passive effect
 * calls `webApp.ready()`; when the SDK had loaded before hydration, React
 * flushes that passive effect before the Khmer re-render, but in the same
 * synchronous task, so no frame is painted in between and the first frame
 * Telegram shows after its loading placeholder is already Khmer. Nothing here
 * waits on anything slower than `localStorage`, read once when the store is
 * created.
 */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const stored = useSyncExternalStore(languageStore.subscribe, languageStore.get, serverLanguage);
  const [hydrated, setHydrated] = useState(false);
  const telegramLanguageCode = useTelegram().user?.language_code;

  useLayoutEffect(() => {
    languageStore.setTelegramLanguageCode(telegramLanguageCode);
  }, [telegramLanguageCode]);

  useLayoutEffect(() => {
    // Deliberate: this is the pre-paint re-render described above.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHydrated(true);
  }, []);

  const lang = hydrated ? stored : "en";

  // <html lang> drives the Khmer font rules in globals.css, which reach
  // sheets and toasts outside this tree. Back to the server's "en" on leaving.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    return () => {
      root.lang = "en";
    };
  }, [lang]);

  return <I18nContext.Provider value={I18N[lang]}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  return useContext(I18nContext);
}
