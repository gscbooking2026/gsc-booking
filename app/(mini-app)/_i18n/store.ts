import { createLanguageStore, createTranslateNow, safeStorage } from "./language";
import { translate } from "./translate";

/** The app's one language store. No `window` on the server, so it gets null storage there. */
export const languageStore = createLanguageStore(
  typeof window === "undefined" ? null : safeStorage(() => window.localStorage),
);

/** For toasts and other text built outside render. */
export const translateNow = createTranslateNow(languageStore, translate);
