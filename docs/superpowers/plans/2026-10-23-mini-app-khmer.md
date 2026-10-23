# Mini App English / Khmer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Home EN/KH pill switch every Mini App screen between English and Khmer, instantly, remembered per device.

**Architecture:** A small in-house i18n module under `app/(mini-app)/_i18n/`. Pure functions hold the logic and are unit-tested in Vitest's node environment: lookup, plurals, headings, rich text, language detection, dates. A module-level language store sits on top, with a thin React provider and hook. Dictionaries are split per screen namespace so screen tasks don't collide. Khmer typography is CSS scoped to `html[lang="km"]`, plus a new `.font-headline` class for translated headings. Numerals keep Anton.

**Tech Stack:** Next.js 16.3, React 19.2, TypeScript 5.9, Tailwind v4, Vitest 5 (node environment, no DOM), sonner toasts, the TypeScript compiler API (already installed) for the leftover-English guard. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-10-23-mini-app-khmer-design.md`. Read it first; this plan argues from it.

## Global Constraints

- **Never commit.** The user reviews uncommitted changes (standing rule). Every task ends with "leave uncommitted", not `git commit`.
- **No new dependencies.** No i18n library, no jsdom or testing-library.
- **English copy unchanged:** every English string moves into `en` dictionaries byte-for-byte. Don't reword English.
- **Server values unchanged:** status codes, payment method codes, `CANCEL_REASONS` values, `abapay_khqr`, request bodies. Translate display only.
- **Server-sent messages shown as-is** (`CustomerFetchError.message` from `payload.error`). No lookup table for them. The frontend's own fallback strings are translated.
- **Names never translated:** Grand Sports / GSC, branch names, court names and codes, court type names from the DB, customer names, package names and badges entered by admin, ABA, KHQR, "ABA KHQR", Telegram.
- **Locale codes:** `type Lang = "en" | "km"`. The pill shows "EN" / "KH". Storage key `gsc.lang`, value `"en"` or `"km"`.
- **Detection:** saved choice → Telegram `language_code` starting with `"km"` → `"en"`. Never `navigator.language`. Detection never writes storage; only a pill pick writes.
- **Khmer formats:** Western digits; money via the existing `formatCurrency` (`$12.00`); times via the existing `hhmmTo12Hour` ("6:00 PM"); short date "Sat, 25 តុលា" (English short weekday, day, Khmer month); with year "Sat, 25 តុលា 2026"; month-day "25 តុលា".
- **Khmer months, in order:** មករា, កុម្ភៈ, មីនា, មេសា, ឧសភា, មិថុនា, កក្កដា, សីហា, កញ្ញា, តុលា, វិច្ឆិកា, ធ្នូ.
- **Credit is ក្រេឌីត** everywhere. កាបូបលុយ is the user-approved alternative. Never ឥណទាន.
- **Khmer tone:** polite everyday shop-to-customer Khmer. Use the glossary (Task 1) for every term it lists.
- **Khmer headings:** Kantumruy Pro bold, same `-skew-x-3` and the same accent colour as English (user's mockup pick "A").
- **Scope fence:** change only `app/(mini-app)/**`, `app/globals.css` (Khmer rules scoped to `html[lang="km"]` and the new `.font-headline` class), `docs/DESIGN.md` (Task 10) and the new `_i18n` folder. Not `app/layout.tsx`'s server output, not admin, not `lib/**` (`lib/cancel-reasons.ts` stays as is), not `app/api/**`.
- **Verification commands:** `pnpm vitest run` (642 tests passing before this work), `npx tsc --noEmit`, `npx eslint 'app/(mini-app)' app/globals.css`.

## Review Focus

1. **Switching language while a sheet, overlay or inline error is open.** The text already on screen must change too. Components keep message keys in state, never translated strings. Pinned by the key-in-state rule in Tasks 5–9 and the switch-mid-flow pass in Task 11.
2. **A toast fired from an async callback after the customer switched language.** It must use the language at fire time. Pinned in Task 2 (`translateNow reads the current language after choose()`).
3. **The cancel sheet in Khmer posting a reason.** The POST body must carry the English `CANCEL_REASONS` value. Pinned in Task 8 (`cancelReasonOptions` test: Khmer labels, English values).
4. **`localStorage` missing or throwing** (private mode, a WebView that blocks storage). The app opens in the detected language, picking still switches, nothing crashes. Pinned in Task 2 (throwing-storage tests).
5. **Khmer stacked glyphs clipped** in `leading-none` headings, 10–11px tracked uppercase labels, and nowrap chips. Pinned by the `.font-headline` CSS in Task 3 and the screenshot pass in Task 11, which checks each listed risk site.

---

## File Structure

```
app/(mini-app)/_i18n/
  types.ts                  Lang, Plural, Heading, Messages + key types (TextKey, HeadingKey)
  translate.ts              pure: translate(), headingOf(), richParts(), placeholdersOf()
  language.ts               pure: STORAGE_KEY, safeStorage(), detectLanguage(), createLanguageStore()
  store.ts                  the app's one language store instance + translateNow()
  dates.ts                  pure: KM_MONTHS, formatShortDate(), formatMonthDay(), weekdayShort()
  provider.tsx              LanguageProvider, useI18n()
  glossary.md               EN → KM term list (for translators and reviewers)
  messages/en/index.ts      assembles namespaces into `en` (typed `as const` shape)
  messages/en/<ns>.ts       one file per namespace (see below)
  messages/km/index.ts      assembles `km` (DeepPartial<Messages>)
  messages/km/<ns>.ts
  translate.test.ts
  language.test.ts
  dates.test.ts
  messages.test.ts          km completeness + same {placeholders} as en
  no-hardcoded-text.test.ts the leftover-English guard (TypeScript AST scan)
```

Namespaces, one file each in both languages: `common` (shared buttons and words), `nav`, `home`, `book`, `payment`, `topup`, `bookings` (list, card, ticket, detail), `cancel`, `status`, `profile`, `errors` (frontend-authored error fallbacks). Task 1 creates every namespace file, empty (`{}`). Each screen task fills only its own namespaces, so screen tasks can run in parallel without touching the same file. The exception is `common`/`status`: add a key to them only in Task 4, or append under a clearly named sub-object to avoid merge collisions.

---

### Task 1: Translation core (types, lookup, plurals, headings, rich text, dates) + glossary

**Files:**
- Create: `app/(mini-app)/_i18n/types.ts`, `translate.ts`, `dates.ts`, `glossary.md`, `messages/en/index.ts`, `messages/km/index.ts`, `messages/{en,km}/{common,nav,home,book,payment,topup,bookings,cancel,status,profile,errors}.ts`
- Test: `app/(mini-app)/_i18n/translate.test.ts`, `dates.test.ts`, `messages.test.ts`

**Interfaces:**
- Produces:
  - `type Lang = "en" | "km"`; `const LANGS: readonly Lang[] = ["en", "km"]`
  - `type Plural = { one?: string; other: string }` (a dictionary leaf; English has both, Khmer only `other`)
  - `type Heading = { before: string; accent: string; after: string }` (a dictionary leaf; render order is before → accent → after, with a space between non-empty parts in English only. Khmer writes no spaces between words, so the KM entry includes any spacing it wants inside the strings)
  - `type Vars = Record<string, string | number>`
  - `type TextKey`: union of dot paths whose leaf is `string | Plural`. `type HeadingKey`: union of dot paths whose leaf is `Heading`. Both derived from `typeof en`.
  - `translate(lang: Lang, key: TextKey, vars?: Vars): string`
  - `headingOf(lang: Lang, key: HeadingKey): Heading`
  - `richParts(template: string, slots: Record<string, unknown>): unknown[]`: splits `"+{amount} in credits"` into `[slot.amount, " in credits"]`. Placeholders without a slot stay literal. React callers pass ReactNodes.
  - `placeholdersOf(s: string): string[]`: sorted unique `{name}` names
  - `KM_MONTHS: readonly string[]` (12, exact values from Global Constraints)
  - `formatShortDate(ymd: string, lang: Lang, opts?: { year?: boolean }): string`. `ymd` is `"YYYY-MM-DD"`. English output must equal today's `new Date(`${ymd}T00:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })` (e.g. "Sat, Oct 24"), plus `", 2026"` when `year`. Khmer: "Sat, 24 តុលា" / "Sat, 24 តុលា 2026".
  - `formatMonthDay(ymd: string, lang: Lang): string`: "Oct 25" / "25 តុលា"
  - `weekdayShort(ymd: string): string`: "Sat" (English in both languages, user decision)
  - `formatTicketDate(ymd: string, lang: Lang): string`. English must equal today's `ticketDate` in `_components/booking-ticket.tsx` ("Thu, Oct 01, 2026": 2-digit day). Khmer: "Thu, 01 តុលា 2026" (same zero-padding, Claude's call).
  - `formatDuration(minutes: number, lang: Lang): string`. English delegates to `formatDurationMinutes` (`lib/time.ts`, shared with admin, unchanged): "1h 30m" / "1h" / "30m". Khmer: "1 ម៉ោង 30 នាទី" / "1 ម៉ោង" / "30 នាទី" (Claude's call: units are words, so they're translated, unlike the "PM" in times).
  - `en` (`as const`), `km` (`DeepPartial<typeof en>`, leaves typed `string | Plural | Heading`)

- [ ] **Step 1: Write the failing tests**

`translate.test.ts`. Use small inline fixture dictionaries via a test-only `createTranslator(dicts)` factory exported from `translate.ts`; `translate` is that factory bound to the real `en`/`km`:

```ts
const t = createTranslator({
  en: { a: { hi: "Hello {name}", hours: { one: "{count} hour", other: "{count} hours" }, onlyEn: "Only English",
             title: { before: "My", accent: "Bookings", after: "" } } },
  km: { a: { hi: "សួស្តី {name}", hours: { other: "{count} ម៉ោង" },
             title: { before: "", accent: "ការកក់", after: "របស់ខ្ញុំ" } } },
});
it("looks up and interpolates", () => expect(t.translate("km", "a.hi", { name: "Dara" })).toBe("សួស្តី Dara"));
it("picks English singular and plural by count", () => {
  expect(t.translate("en", "a.hours", { count: 1 })).toBe("1 hour");
  expect(t.translate("en", "a.hours", { count: 2 })).toBe("2 hours");
});
it("uses Khmer `other` for any count", () => expect(t.translate("km", "a.hours", { count: 1 })).toBe("1 ម៉ោង"));
it("falls back to English when Khmer is missing", () => expect(t.translate("km", "a.onlyEn")).toBe("Only English"));
it("returns the key when English is missing too", () => expect(t.translate("km", "a.nope" as never)).toBe("a.nope"));
it("leaves an unfilled placeholder as written", () => expect(t.translate("en", "a.hi")).toBe("Hello {name}"));
it("returns heading parts per language", () => {
  expect(t.headingOf("en", "a.title")).toEqual({ before: "My", accent: "Bookings", after: "" });
  expect(t.headingOf("km", "a.title")).toEqual({ before: "", accent: "ការកក់", after: "របស់ខ្ញុំ" });
});
it("splits a template around rich slots", () =>
  expect(richParts("+{amount} in credits", { amount: "<b>" })).toEqual(["+", "<b>", " in credits"]));
it("lists placeholders", () => expect(placeholdersOf("{b} and {a} and {b}")).toEqual(["a", "b"]));
```

`dates.test.ts`:

```ts
it("matches today's English short date", () => expect(formatShortDate("2026-10-24", "en")).toBe("Sat, Oct 24"));
it("formats the Khmer short date", () => expect(formatShortDate("2026-10-24", "km")).toBe("Sat, 24 តុលា"));
it("adds the year", () => {
  expect(formatShortDate("2026-10-24", "en", { year: true })).toBe("Sat, Oct 24, 2026");
  expect(formatShortDate("2026-10-24", "km", { year: true })).toBe("Sat, 24 តុលា 2026");
});
it("names all twelve Khmer months", () =>
  expect(["01","02","03","04","05","06","07","08","09","10","11","12"].map((m) => formatMonthDay(`2026-${m}-01`, "km")))
    .toEqual(["1 មករា","1 កុម្ភៈ","1 មីនា","1 មេសា","1 ឧសភា","1 មិថុនា","1 កក្កដា","1 សីហា","1 កញ្ញា","1 តុលា","1 វិច្ឆិកា","1 ធ្នូ"]));
it("keeps the weekday English", () => expect(weekdayShort("2026-10-24")).toBe("Sat"));
it("never shifts the day across timezones", () => expect(formatShortDate("2026-01-01", "km")).toBe("Thu, 1 មករា"));
it("formats ticket dates", () => {
  expect(formatTicketDate("2026-10-01", "en")).toBe("Thu, Oct 01, 2026");
  expect(formatTicketDate("2026-10-01", "km")).toBe("Thu, 01 តុលា 2026");
});
it("formats durations", () => {
  expect([30, 60, 90].map((m) => formatDuration(m, "en"))).toEqual(["30m", "1h", "1h 30m"]);
  expect([30, 60, 90].map((m) => formatDuration(m, "km"))).toEqual(["30 នាទី", "1 ម៉ោង", "1 ម៉ោង 30 នាទី"]);
});
```

`messages.test.ts` (iterates the real dictionaries; passes trivially while namespaces are empty and guards every later task):

```ts
it("km has every en key", () => expect(missingKmKeys()).toEqual([]));
it("km uses the same placeholders as en", () => expect(placeholderMismatches()).toEqual([]));
it("km plural leaves have `other`", () => expect(kmPluralsWithoutOther()).toEqual([]));
```

The three helpers are local to the test file and walk `en`/`km` recursively.

- [ ] **Step 2: Run the tests to make sure they fail**

Run: `pnpm vitest run 'app/(mini-app)/_i18n'`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `types.ts`, `translate.ts`, `dates.ts`, the empty namespace files and both `index.ts` files**

`dates.ts` builds the weekday and month from the `YYYY-MM-DD` parts with a UTC `Date` (`Date.UTC(y, m-1, d)` + `getUTCDay()`), so the server's or phone's timezone can never shift the day. The English weekday and month abbreviations come from fixed arrays. Use the same arrays for English output so it equals today's `toLocaleDateString` output.

- [ ] **Step 4: Write `glossary.md`**

A two-column EN → KM table with one line per term, a short "how to use" header, and a note that the Task 10 expert review may revise it, after which revisions apply everywhere. Starting terms (draft): court ទីលាន · book (verb) កក់ · booking ការកក់ · my bookings ការកក់របស់ខ្ញុំ · branch សាខា · date/day ថ្ងៃ · time ម៉ោង · duration រយៈពេល · hour ម៉ោង · price តម្លៃ · subtotal សរុបរង · total សរុប · discount បញ្ចុះតម្លៃ · promo code កូដបញ្ចុះតម្លៃ · credit ក្រេឌីត · balance សមតុល្យ · top up បញ្ចូលក្រេឌីត · pay បង់ប្រាក់ · payment ការបង់ប្រាក់ · payment method វិធីបង់ប្រាក់ · confirm បញ្ជាក់ · cancel (a booking) បោះបង់ · refund សងប្រាក់វិញ · refunded to credit សងវិញជាក្រេឌីត · upcoming ខាងមុខ · past កន្លងមក · home ទំព័រដើម · profile ប្រវត្តិរូប · try again ព្យាយាមម្តងទៀត · done រួចរាល់ · back ត្រឡប់ក្រោយ · status ស្ថានភាព · paid បានបង់ប្រាក់ · unpaid មិនទាន់បង់ · pending កំពុងរង់ចាំ · cancelled បានបោះបង់ · failed បរាជ័យ · expired ផុតកំណត់ · loading កំពុងផ្ទុក · QR code កូដ QR · people (classifier) នាក់ · today ថ្ងៃនេះ · tomorrow ថ្ងៃស្អែក · minute នាទី · booking ID លេខកូដការកក់ · cash សាច់ប្រាក់ · "and" in lists និង. Unchanged: ABA, KHQR, ABA KHQR, Telegram, branch/court/court-type names.

- [ ] **Step 5: Run the tests to make sure they pass**

Run: `pnpm vitest run 'app/(mini-app)/_i18n' && npx tsc --noEmit`
Expected: all `_i18n` tests PASS; tsc exit 0.

- [ ] **Step 6: Leave uncommitted**

---

### Task 2: Language store, detection, persistence, `translateNow`

**Files:**
- Create: `app/(mini-app)/_i18n/language.ts`, `app/(mini-app)/_i18n/store.ts`
- Modify: `app/(mini-app)/_lib/telegram.ts:12-18` (add `language_code?: string` to `TelegramUser`)
- Test: `app/(mini-app)/_i18n/language.test.ts`

**Interfaces:**
- Consumes: `Lang`, `translate` (Task 1)
- Produces:
  - `STORAGE_KEY = "gsc.lang"`
  - `type StorageLike = Pick<Storage, "getItem" | "setItem">`
  - `safeStorage(get: () => StorageLike | null | undefined): StorageLike | null`: wraps every call in try/catch; reads that throw return `null`; writes that throw are ignored
  - `detectLanguage(input: { saved: Lang | null; telegramLanguageCode?: string | null }): Lang`
  - `createLanguageStore(storage: StorageLike | null)` → `{ get(): Lang; choose(lang: Lang): void; setTelegramLanguageCode(code: string | null | undefined): void; subscribe(listener: () => void): () => void }`. It reads the saved value once at creation. `choose` writes storage and notifies. `setTelegramLanguageCode` changes the result only while nothing is saved.
  - `store.ts`: `languageStore` (one instance; uses `window.localStorage` via `safeStorage` in the browser, `null` on the server) and `translateNow(key: TextKey, vars?: Vars): string`, which translates with `languageStore.get()` at call time. It's for toasts and other text built in callbacks.

- [ ] **Step 1: Write the failing tests** (in-memory fake storage; a throwing fake for the failure cases)

```ts
it("prefers the saved choice", () => expect(detectLanguage({ saved: "en", telegramLanguageCode: "km" })).toBe("en"));
it("uses Telegram km when nothing is saved", () => expect(detectLanguage({ saved: null, telegramLanguageCode: "km" })).toBe("km"));
it("accepts a km region tag", () => expect(detectLanguage({ saved: null, telegramLanguageCode: "km-KH" })).toBe("km"));
it("defaults to English", () => {
  expect(detectLanguage({ saved: null, telegramLanguageCode: "ru" })).toBe("en");
  expect(detectLanguage({ saved: null })).toBe("en");
});
it("restores a saved km on creation", () => expect(createLanguageStore(fake({ "gsc.lang": "km" })).get()).toBe("km"));
it("ignores a junk saved value", () => expect(createLanguageStore(fake({ "gsc.lang": "fr" })).get()).toBe("en"));
it("detection does not write storage", () => {
  const s = fake({}); const store = createLanguageStore(s);
  store.setTelegramLanguageCode("km");
  expect(store.get()).toBe("km"); expect(s.data["gsc.lang"]).toBeUndefined();
});
it("a pick writes storage and beats Telegram", () => {
  const s = fake({}); const store = createLanguageStore(s);
  store.setTelegramLanguageCode("km"); store.choose("en");
  expect(store.get()).toBe("en"); expect(s.data["gsc.lang"]).toBe("en");
  store.setTelegramLanguageCode("km"); expect(store.get()).toBe("en");
});
it("notifies subscribers on change", () => { /* subscribe, choose("km"), expect listener called once */ });
it("survives storage that throws on read and write", () => {
  const store = createLanguageStore(safeStorage(() => throwingStorage));
  expect(store.get()).toBe("en"); store.choose("km"); expect(store.get()).toBe("km");
});
it("survives no storage at all", () => expect(createLanguageStore(null).get()).toBe("en"));
it("translateNow reads the current language after choose()", () => {
  const store = createLanguageStore(fake({}));
  const now = createTranslateNow(store, fixtureTranslator); // fixture: a.done = "Done" / "រួចរាល់"
  expect(now("a.done" as never)).toBe("Done");
  store.choose("km");
  expect(now("a.done" as never)).toBe("រួចរាល់");
});
```

`createTranslateNow(store, translator): (key, vars?) => string` lives in `language.ts`. `store.ts` binds it to the real store and the real `translate`.

- [ ] **Step 2: Run them to make sure they fail**

Run: `pnpm vitest run 'app/(mini-app)/_i18n/language.test.ts'`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `language.ts`, `store.ts`, and the `TelegramUser.language_code` field**

- [ ] **Step 4: Run them to make sure they pass**

Run: `pnpm vitest run 'app/(mini-app)/_i18n' && npx tsc --noEmit`
Expected: PASS, tsc exit 0.

- [ ] **Step 5: Leave uncommitted**

---

### Task 3: Provider, hook, the working EN/KH pill, `html[lang]`, Khmer typography, the leftover-English guard

**Files:**
- Create: `app/(mini-app)/_i18n/provider.tsx`, `app/(mini-app)/_i18n/no-hardcoded-text.test.ts`
- Modify: `app/(mini-app)/layout.tsx` (wrap children in `LanguageProvider` inside `TelegramProvider`), `app/(mini-app)/_components/home-header.tsx` (pill drives the store), `app/(mini-app)/_components/screen-header.tsx` (takes a `Heading`), `app/globals.css`
- Test: `app/(mini-app)/_i18n/no-hardcoded-text.test.ts`

**Interfaces:**
- Consumes: `languageStore`, `translate`, `headingOf`, `richParts` (Tasks 1–2); `useTelegram()` (`_components/telegram-provider.tsx`)
- Produces:
  - `LanguageProvider({ children })`: subscribes to `languageStore` with `useSyncExternalStore` (server snapshot `"en"`). It exposes `"en"` until a `useLayoutEffect` marks the component hydrated, then the store's value. A state update in a layout effect re-renders before the browser paints, so a returning Khmer customer's first client paint is already Khmer, without a hydration mismatch. Also in `useLayoutEffect`: it forwards `useTelegram().user?.language_code` to `languageStore.setTelegramLanguageCode`, and sets `document.documentElement.lang`. Telegram's user arrives with the commit that sets `webApp`; that commit's layout effects run before `TelegramProvider`'s passive effect calls `webApp.ready()`, so Khmer lands before Telegram's placeholder drops.
  - `useI18n(): { lang: Lang; setLang(lang: Lang): void; t(key: TextKey, vars?: Vars): string; heading(key: HeadingKey): Heading; rich(key: TextKey, slots: Record<string, ReactNode>, vars?: Vars): ReactNode[] }`. Without a provider (e.g. a component rendered in isolation) it works in English. `rich` returns keyed fragments.
  - `ScreenHeader` props: `title?: string; accent?: string` replaced by `heading?: Heading`. Render `before` + accent span (`brand-gradient-text`) + `after`. `step` and `eyebrow` stay `string` (callers pass `t(...)`).
  - CSS: `.font-headline` = Anton (`var(--font-display)`). Under `html[lang="km"]`: `.font-headline` = `var(--font-khmer)` at `font-weight: 700`, `line-height: 1.35`. The body/`html` font stack becomes `var(--font-sans), var(--font-khmer), sans-serif`, so Khmer glyphs (toasts included) render in Kantumruy Pro. `.tracking-wide` / `.tracking-wider` get `letter-spacing: normal`. Keep these rules outside `@layer` so they beat Tailwind utilities. Add `@custom-variant km (&:lang(km));` so screen tasks can write per-site Khmer fixes like `km:leading-normal`; `:lang()` inherits from `<html lang>`, so it reaches toasts too. Kantumruy Pro stays `preload: false`: with `unicode-range` it downloads only when Khmer glyphs render, so English users never fetch it (the font swap on first Khmer render is accepted). English rendering must not change.
  - Guard: `no-hardcoded-text.test.ts` parses every `.tsx` under `app/(mini-app)/` (excluding `_i18n/` and tests) with `ts.createSourceFile(..., ts.ScriptKind.TSX)`. It reports `file:line text` for: (a) `JsxText` with two or more consecutive Latin letters; (b) string or template literals in JSX attributes `aria-label`, `placeholder`, `title`, `alt`, `label`; (c) string or template literals passed as the first argument to `toast`, `toast.error`, `toast.success`, `toast.message`; (d) string literals in a JSX expression container containing a space and a letter; (e) initialisers of SCREAMING_CASE `const`s that are sentences (a space, a letter, and no `-` class-like tokens). It also exports `ALLOWED` (exact strings that stay English: names from Global Constraints and symbols) and `PENDING_FILES` (files not yet converted, skipped). This task sets `PENDING_FILES` to every file still containing English, so the guard passes. Each later task removes its files first, and that is its failing test.

- [ ] **Step 1: Write the guard test with the rules above and `PENDING_FILES` = all Mini App `.tsx` files except `home-header.tsx`, `screen-header.tsx`, `layout.tsx`, `flag-icon.tsx`**

- [ ] **Step 2: Run it to make sure it fails on `home-header.tsx`** (its "BOOK A COURT" and "Open until" text and the pill `aria-label` are flagged)

Run: `pnpm vitest run 'app/(mini-app)/_i18n/no-hardcoded-text.test.ts'`
Expected: FAIL listing `home-header.tsx` lines.

- [ ] **Step 3: Implement `provider.tsx`, mount it in `layout.tsx`, wire the pill, convert `ScreenHeader`'s signature, add the CSS**

`home-header.tsx`: replace `languageIndex` state with `const { lang, setLang, t, heading } = useI18n()`. The pill shows `lang === "km" ? "KH" : "EN"` and its `FlagIcon`. Menu rows call `setLang("en" | "km")`. The headline renders `heading("home.title")` with `.font-headline` replacing the inline `fontFamily: "var(--font-display)"`. Add keys `home.title` (EN `{before:"BOOK A", accent:"COURT", after:""}`, KM `{before:"កក់", accent:"ទីលាន", after:""}`), `home.openUntil` ("{branch} · Open until {time}" / "{branch} · បើកដល់ម៉ោង {time}"), and `home.chooseLanguage` (the pill's aria-label). `ScreenHeader`'s back button `aria-label="Back"` becomes `t("nav.back")`. Update every existing `ScreenHeader` caller to pass `heading={heading("…")}`, adding those heading keys to the callers' namespaces now (`bookings.title`, `bookings.detailTitle`, `profile.title`, plus the book step headings). Leave all other text in those caller files for their own tasks.

- [ ] **Step 4: Run the guard, the suite, tsc and lint**

Run: `pnpm vitest run && npx tsc --noEmit && npx eslint 'app/(mini-app)' app/globals.css`
Expected: all PASS (642 + new tests); tsc exit 0; no lint errors.

- [ ] **Step 5: See it switch**

With `pnpm dev` running and `MINI_APP_DEV_CUSTOMER_ID` set, open `http://localhost:3000/` at 390×844 (headless Chrome screenshot or a browser). Tap KH: the Home headline becomes "កក់ទីលាន" in slanted Kantumruy Pro bold, the pill shows KH, and `document.documentElement.lang === "km"`. Reload: still KH. Clear `gsc.lang` in localStorage and reload: back to EN.

- [ ] **Step 6: Leave uncommitted**

---

## Screen tasks: shared rules (Tasks 4–9)

The per-file inventory, with every string, date site, heading, server-value label, toast and layout risk at its 2026-10-23 line number, is `docs/superpowers/plans/2026-10-23-mini-app-khmer-inventory.json`. Each screen task starts by reading its files' entries there. Line numbers drift as files are edited; the text doesn't.

Every screen task follows the same loop:

1. **Red:** remove the task's files from `PENDING_FILES` in `no-hardcoded-text.test.ts`, run it, see those files' lines flagged.
2. **Move strings:** move every customer-facing English string into the task's namespace in `messages/en/<ns>.ts`, byte-for-byte, and write its Khmer in `messages/km/<ns>.ts` using `glossary.md`.
3. **Render with `t()`:** in render, use `const { t, heading, rich, lang } = useI18n()`, called with the other hooks and above any early `return`.
4. **Text outside render** (toasts in callbacks, intervals, module-level functions): call `translateNow(key, vars)` at the moment the text is shown. Never capture `t` in a long-lived closure.
5. **Messages in state:** store a `UiMessage` (Task 4), never a finished string. Render it with `messageText(m, t)`.
6. **Headings:** translated headings use `className="font-headline"` instead of `style={{ fontFamily: "var(--font-display)" }}`. Numerals (prices, balances, date-strip day numbers) keep the inline Anton style.
7. **Khmer layout fixes:** use the `km:` variant (Task 3), e.g. `km:leading-snug`, so the English layout is untouched.
8. **Green:** the guard, the suite, tsc and lint pass. Leave uncommitted.

Plain helper functions that return text take a `lang: Lang` parameter, and their tests pass `"en"` for today's exact strings plus one `"km"` case. Tests assert Khmer structure (key glossary words present, no English left), not exact Khmer copy, so the Task 10 review can change wording without breaking tests.

### Task 4: Shared message plumbing and shared display helpers

**Files:**
- Create: `app/(mini-app)/_i18n/ui-message.ts`, `app/(mini-app)/_i18n/labels.ts`
- Modify: `app/(mini-app)/_lib/api.ts` (`CustomerFetchError` gains `readonly fromServer: boolean`, a third constructor parameter defaulting to `true`; the two `Request to ${url} failed (${res.status})` fallbacks pass `false`), `app/(mini-app)/_lib/booking-detail.ts`, `app/(mini-app)/_components/booking-ticket.tsx` (`ticketDate`), `messages/{en,km}/{common,status,errors}.ts`
- Test: `app/(mini-app)/_i18n/ui-message.test.ts`, `app/(mini-app)/_i18n/labels.test.ts`, `app/(mini-app)/_lib/booking-detail.test.ts`

**Interfaces:**
- Consumes: `translate`, `TextKey`, `Vars`, `formatTicketDate`, `formatDuration` (Task 1)
- Produces:
  - `type UiMessage = { key: TextKey; vars?: Vars } | { raw: string }`
  - `messageFromError(e: unknown, fallback: TextKey): UiMessage`. A `CustomerFetchError` with `fromServer` → `{ raw: e.message }` (server text, English as-is). A `CustomerFetchError` without `fromServer` → `{ key: "errors.requestFailed", vars: { url, status } }`. Any other `Error` → `{ raw: e.message }`, exactly what the screen shows today. Anything else → `{ key: fallback }`.
  - `messageText(m: UiMessage, t: (key: TextKey, vars?: Vars) => string): string`
  - `statusLabel(lang: Lang, code: string): string`: keyed by raw status code (`pending unpaid paid completed cancelled expired failed refunded`). Unknown codes fall back to `formatEnum(code)` (`lib/format.ts`, unchanged).
  - `paymentMethodLabel(lang: Lang, code: string): string`: `credits` → "Credit"/ក្រេឌីត, `khqr` → "KHQR", `cash` → "Cash"/សាច់ប្រាក់, unknown → code
  - `paidWithLabel(codes: string[], lang: Lang): string | null` (`_lib/booking-detail.ts`): English unchanged ("Paid by Credit & KHQR"); Khmer joins with និង
  - `bookingDuration(hours: string[], lang: Lang): string` → `formatDuration(hours.length * 30, lang)`
  - `ticketDate(day: string, lang: Lang): string` → `formatTicketDate(day, lang)`
  - `errors.requestFailed`: EN "Request to {url} failed ({status})" (today's text)

- [ ] **Step 1: Write the failing tests**

```ts
// ui-message.test.ts
it("passes server text through", () =>
  expect(messageFromError(new CustomerFetchError("Insufficient credit balance.", 402), "errors.generic" as never))
    .toEqual({ raw: "Insufficient credit balance." }));
it("translates our own request fallback", () =>
  expect(messageFromError(new CustomerFetchError("Request to /api/x failed (502)", 502, false), "errors.generic" as never))
    .toEqual({ key: "errors.requestFailed", vars: { url: "/api/x", status: 502 } }));
it("keeps a plain Error's message", () =>
  expect(messageFromError(new TypeError("Failed to fetch"), "errors.generic" as never)).toEqual({ raw: "Failed to fetch" }));
it("uses the fallback for a non-Error", () =>
  expect(messageFromError("boom", "book.errors.createFailed" as never)).toEqual({ key: "book.errors.createFailed" }));
it("renders either kind", () => {
  const t = (k: string) => `T(${k})`;
  expect(messageText({ raw: "x" }, t as never)).toBe("x");
  expect(messageText({ key: "a.b" as never }, t as never)).toBe("T(a.b)");
});
// labels.test.ts
it("labels statuses by code", () => {
  expect(statusLabel("en", "cancelled")).toBe("Cancelled");
  expect(statusLabel("km", "cancelled")).not.toMatch(/[A-Za-z]/);
  expect(statusLabel("km", "weird_code")).toBe("Weird code");
});
// booking-detail.test.ts: keep the three existing English cases, now passing "en"
it("joins Khmer methods with និង and keeps KHQR", () => {
  const s = paidWithLabel(["credits", "khqr"], "km")!;
  expect(s).toContain("ក្រេឌីត"); expect(s).toContain("និង"); expect(s).toContain("KHQR"); expect(s).not.toContain("&");
});
```

`CustomerFetchError` stores `url` and `status` for the request fallback: add `readonly url?: string`, set by the two fallback throws.

- [ ] **Step 2: Run them to make sure they fail**

Run: `pnpm vitest run 'app/(mini-app)/_i18n' 'app/(mini-app)/_lib/booking-detail.test.ts'`
Expected: FAIL (modules or exports missing; `paidWithLabel` arity).

- [ ] **Step 3: Implement**

Update every caller of `paidWithLabel`, `bookingDuration` and `ticketDate` to pass `lang` from `useI18n()`: `book/book-client.tsx` receipt, `bookings/[id]/booking-detail-client.tsx`. Only touch those call lines in files owned by later tasks. Fill `common` with the words several screens share, per the inventory: Done, Back, Cancel, Try again, Loading, Total, Credit, Promo code, Pay, Processing…, Close. Fill `status` and `errors`.

- [ ] **Step 4: Run the suite, tsc, lint**

Run: `pnpm vitest run && npx tsc --noEmit && npx eslint 'app/(mini-app)'`
Expected: PASS.

- [ ] **Step 5: Leave uncommitted**

### Task 5: Home, profile and navigation

**Files:**
- Modify: `app/(mini-app)/home-client.tsx`, `app/(mini-app)/_components/bottom-nav.tsx`, `app/(mini-app)/me/me-client.tsx`, `app/(mini-app)/_components/summary-row.tsx`, `app/(mini-app)/_components/skeletons.tsx`, `app/(mini-app)/_components/balance-card.tsx`, `messages/{en,km}/{home,nav,profile}.ts`
- Test: `no-hardcoded-text.test.ts` (remove these files from `PENDING_FILES`)

**Interfaces:**
- Consumes: `useI18n`, `heading` keys `home.title` and `profile.title` (Task 3)
- Produces: nothing other tasks use

- [ ] **Step 1: Red.** Remove the six files from `PENDING_FILES`; run the guard; expect their lines flagged.
- [ ] **Step 2: Convert.** `bottom-nav`'s `ITEMS` keeps `href` and swaps `label` for a `TextKey` rendered with `t`. In `balance-card`: "Welcome back", "Credit" (10px, `leading-none`: add `km:leading-normal`), and the two top-up aria-labels (`{amount}` via `formatCurrency`). Keep the balance numeral in Anton.
- [ ] **Step 3: Green.** Run: `pnpm vitest run && npx tsc --noEmit && npx eslint 'app/(mini-app)'`. Expected: PASS.
- [ ] **Step 4: Leave uncommitted**

### Task 6: Booking wizard, steps 1–2 (court type, date, time, duration and courts)

**Files:**
- Modify: `app/(mini-app)/book/book-client.tsx` (the court and duration-courts steps: roughly inventory lines L1170–L1460), `app/(mini-app)/book/book-skeletons.tsx`, `app/(mini-app)/_components/court-art.tsx` (only if it holds text), `messages/{en,km}/book.ts` (sub-objects `book.court`, `book.duration`)
- Test: `no-hardcoded-text.test.ts`, `app/(mini-app)/book/book-client.test.ts` (unchanged here)

**Interfaces:**
- Consumes: `formatShortDate`, `weekdayShort`, `formatDuration` (Task 1); heading keys `book.durationHeading` and `book.summaryHeading` (Task 3)
- Produces: `book.court.*` and `book.duration.*` keys. `book-skeletons.tsx` reuses `book.court.courtType`, `book.court.pickDate`, `book.court.chooseTime` and `book.court.step` ("BOOK A COURT"), so the skeleton and the live step can't drift.

- [ ] **Step 1: Red.** Remove `book/book-skeletons.tsx` from `PENDING_FILES`. `book-client.tsx` stays pending until Task 7; meanwhile assert on it with a narrower guard call: the guard exports `scanFile(path)`, and this task adds a temporary test that `scanFile('app/(mini-app)/book/book-client.tsx')` reports no lines inside the step 1–2 JSX range. Delete that temporary test in Task 7 when the whole file leaves `PENDING_FILES`.
- [ ] **Step 2: Convert.** Replace the date `toLocaleDateString("en-US", …)` calls at the context lines (inventory L718, L727) with `formatShortDate(date, lang)`. The date-strip chip uses `weekdayShort(day)` (English in both languages). The day number keeps Anton. The duration display in Anton (inventory L1425) switches to `formatDuration(duration, lang)` with `font-headline`. "STEP 2 OF 3" becomes a key with `{n}` and `{total}`. "Ends at {time} — courts below show availability…" becomes one key with `{time}`.
- [ ] **Step 3: Green.** Run: `pnpm vitest run && npx tsc --noEmit && npx eslint 'app/(mini-app)'`. Expected: PASS.
- [ ] **Step 4: Leave uncommitted**

### Task 7: Booking wizard, step 3 (summary, promo, payment), receipt, credited screen, ABA popup

**Files:**
- Modify: `app/(mini-app)/book/book-client.tsx` (the rest), `app/(mini-app)/_components/payment-method-card.tsx`, `app/(mini-app)/_components/aba-popup-checkout.tsx` (`OPEN_FAILED`), `messages/{en,km}/{book,payment}.ts` (sub-objects `book.summary`, `book.receipt`, `book.credited`, `book.errors`)
- Test: `app/(mini-app)/book/book-client.test.ts`, `no-hardcoded-text.test.ts`

**Interfaces:**
- Consumes: `UiMessage`, `messageFromError`, `messageText`, `paidWithLabel`, `ticketDate`, `paymentMethodLabel` (Task 4); `translateNow` (Task 2)
- Produces (changed exports of `book-client.tsx`):
  - `paymentTotalRow(creditApplied: number, total: number): { label: TextKey; amount: number }`. Same figures as today; `label` is `"book.summary.total"`.
  - `creditedScreenCopy(reason: CreditedReason): { body: TextKey; detail: { label: TextKey; value: TextKey } | null }`

- [ ] **Step 1: Write the failing tests** (rewrite the English-asserting cases in `book-client.test.ts`)

```ts
it("labels the total row Total", () => {
  expect(paymentTotalRow(9, 24)).toEqual({ label: "book.summary.total", amount: 9 });
  expect(translate("en", paymentTotalRow(9, 24).label)).toBe("Total");
});
// keep every existing figure case (L52–74) with label "book.summary.total"
it("hold-expired copy says it lapsed (EN)", () => {
  const c = creditedScreenCopy("hold-expired");
  expect(translate("en", c.body)).toMatch(/lapsed/);
  expect(translate("en", c.detail!.label)).toBe("Reason");
  expect(translate("en", c.detail!.value)).toBe("Hold expired before payment confirmed");
});
// the balance-spent and null cases keep their regex rules, applied to translate("en", …)
it("every reason has Khmer copy, different per reason", () => {
  const bodies = (["hold-expired", "balance-spent", null] as const).map((r) => translate("km", creditedScreenCopy(r).body));
  bodies.forEach((b) => expect(b).not.toMatch(/[A-Za-z]{3}/));
  expect(new Set(bodies).size).toBe(3);
});
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `pnpm vitest run 'app/(mini-app)/book/book-client.test.ts'`
Expected: FAIL (`label` is "Total", not a key).

- [ ] **Step 3: Convert**

Remove `book/book-client.tsx`, `payment-method-card.tsx` and `aba-popup-checkout.tsx` from `PENDING_FILES`, and delete Task 6's temporary range test.
- `error` and `promoError` state become `UiMessage | null`. `CHECKOUT_TIMED_OUT` becomes the key `book.errors.timedOut`. The payment-failed text, "Couldn't apply that code." and "Failed to create booking." become keys, set via `messageFromError(e, fallbackKey)` in the catch blocks.
- Toasts in the poll interval, in `expireClosedCheckout` (module-level, can fire about 5 minutes later), and in the 409 handler use `translateNow`, with `{ no }` for "Payment received — booking {no} is confirmed." The 409 toast and banner share one key.
- `OPEN_FAILED` becomes a key, toasted with `translateNow` at its four call sites. Don't add `t` to `useAbaPopupCheckout`'s dependency lists.
- The receipt rows ("1x Court · {duration}", "Promo · {code}", "Total") use `formatDuration` and `book.receipt.*`. The "YOU'VE BEEN CREDITED" h1 renders `heading("book.credited.heading")` with `font-headline`.
- Delete the commented-out JSX blocks the inventory lists (inventory L1043–1056, L1368–1411); they are dead code.
- `payWith`, `paidVia`, payment status codes and `redeemCode` values are untouched.

- [ ] **Step 4: Green**

Run: `pnpm vitest run && npx tsc --noEmit && npx eslint 'app/(mini-app)'`
Expected: PASS; `book-client.test.ts` green with the new assertions.

- [ ] **Step 5: Leave uncommitted**

### Task 8: My Bookings, booking detail and the cancel sheet

**Files:**
- Create: `app/(mini-app)/_lib/cancel-reason-options.ts`
- Modify: `app/(mini-app)/bookings/bookings-client.tsx`, `app/(mini-app)/bookings/[id]/booking-detail-client.tsx`, `app/(mini-app)/_components/booking-card.tsx`, `app/(mini-app)/_components/booking-ticket.tsx` (labels), `app/(mini-app)/_components/cancel-booking-sheet.tsx`, `app/(mini-app)/_components/status-pill.tsx`, `app/(mini-app)/_components/time-left.tsx`, `messages/{en,km}/{bookings,cancel}.ts`
- Test: `app/(mini-app)/_lib/cancel-reason-options.test.ts`, `app/(mini-app)/_components/booking-card.test.ts`, `no-hardcoded-text.test.ts`

**Interfaces:**
- Consumes: `statusLabel`, `ticketDate`, `bookingDuration`, `paidWithLabel`, `UiMessage` (Task 4); `formatMonthDay` (Task 1); `CANCEL_REASONS`, `type CancelReason` (`lib/cancel-reasons.ts`, unchanged)
- Produces:
  - `cancelReasonOptions(lang: Lang): { value: CancelReason; label: string }[]`: in `CANCEL_REASONS` order; `value` is always the English enum value
  - `relativeOrShortDate(startsAt: string | null, lang: Lang, now?: Date): string`: "Today"/"Tomorrow"/"Oct 25" in English (unchanged); ថ្ងៃនេះ/ថ្ងៃស្អែក/`formatMonthDay` in Khmer
  - `formatStartAndDuration(hours: string[], lang: Lang): string`: the hours count via the plural key `bookings.hoursCount` (`{count} hour` / `{count} hours`; Khmer `{count} ម៉ោង`)
  - `formatBookingWhen(booking: CustomerBooking, lang: Lang, now?: Date): string`

- [ ] **Step 1: Write the failing tests**

```ts
// cancel-reason-options.test.ts
it("keeps English values in Khmer", () => {
  const km = cancelReasonOptions("km");
  expect(km.map((o) => o.value)).toEqual([...CANCEL_REASONS]);
  km.forEach((o) => expect(o.label).not.toMatch(/[A-Za-z]/));
});
it("shows the values themselves in English", () =>
  expect(cancelReasonOptions("en").map((o) => o.label)).toEqual([...CANCEL_REASONS]));
// booking-card.test.ts
const now = new Date(2026, 9, 24, 10, 0); // local Sat 24 Oct 2026
it("says today and tomorrow", () => {
  expect(relativeOrShortDate(new Date(2026, 9, 24, 18).toISOString(), "en", now)).toBe("Today");
  expect(relativeOrShortDate(new Date(2026, 9, 25, 18).toISOString(), "km", now)).toBe("ថ្ងៃស្អែក");
  expect(relativeOrShortDate(new Date(2026, 9, 28, 18).toISOString(), "km", now)).toBe("28 តុលា");
});
it("counts hours in both languages", () => {
  expect(formatStartAndDuration(["18:00", "18:30"], "en")).toBe("6:00 PM · 1 hour");
  expect(formatStartAndDuration(["18:00", "18:30", "19:00", "19:30"], "en")).toBe("6:00 PM · 2 hours");
  expect(formatStartAndDuration(["18:00", "18:30"], "km")).toBe("6:00 PM · 1 ម៉ោង");
});
```

The last assertion pins exact Khmer copy for `{count} ម៉ោង`. That is a glossary term, so it's allowed; if Task 10 changes it, update this test.

- [ ] **Step 2: Run them to make sure they fail**

Run: `pnpm vitest run 'app/(mini-app)/_lib/cancel-reason-options.test.ts' 'app/(mini-app)/_components/booking-card.test.ts'`
Expected: FAIL.

- [ ] **Step 3: Convert**

Remove the seven component files from `PENDING_FILES`.
- The cancel sheet renders `cancelReasonOptions(lang)`: labels for display, values for state and the POST. Its three headings ("Cancel booking?", "Why are you cancelling?", "Are you sure?") become `Heading` keys with the accent first where Khmer needs it, rendered with `font-headline` (it uses Anton inline at inventory L157). "Step {step} of 3" takes vars.
- `bookings-client` tabs map the filter ids `upcoming`/`past` to keys; the ids stay. The SWR `onError` toasts and the cancel toasts use `translateNow`. "Booking cancelled. {amount} returned to your credit." keeps `formatCurrency(amount)`. The cancel failure shows `messageFromError(e, "bookings.errors.cancelFailed")`.
- `status-pill` uses `statusLabel(lang, status)`.
- `time-left` is unused but converted anyway (one key), so the guard has no exceptions.

- [ ] **Step 4: Green**

Run: `pnpm vitest run && npx tsc --noEmit && npx eslint 'app/(mini-app)'`
Expected: PASS.

- [ ] **Step 5: Leave uncommitted**

### Task 9: Top-up sheet, confirming overlay, failed and success sheets

**Files:**
- Modify: `app/(mini-app)/_components/topup-sheet.tsx`, `app/(mini-app)/_components/topup-confirming.tsx`, `messages/{en,km}/topup.ts`
- Test: `no-hardcoded-text.test.ts`

**Interfaces:**
- Consumes: `useI18n` (`rich`, `heading`), `translateNow`, `UiMessage` (Tasks 2–4)
- Produces: nothing other tasks use

- [ ] **Step 1: Red.** Remove both files from `PENDING_FILES`; run the guard; expect their lines flagged.
- [ ] **Step 2: Convert.**
  - `FAILURE_COPY` becomes a map of keys.
  - "Top-up cancelled." and "Could not start the payment" toasts use `translateNow`. A server message still shows as-is via `messageFromError`.
  - "+{amount} in credits added to your balance." uses `rich("topup.added", { amount: <span className="font-bold tabular-nums">…</span> })`.
  - The package subtitle's two nowrap halves ("Get {credits} credits", "save {bonus}") stay two keys, so each half can wrap as a unit.
  - The package aria-label is built from keys: `topup.packageLabel` plus the optional `topup.packageBadge` and `topup.packageSave` parts.
  - The four headings ("Confirming payment", "Top-up failed", "Thank you!", "Top up credits") become `Heading` keys with `font-headline`. "Top-up failed" keeps its red accent class.
  - "Ref: {tranId}": only `{tranId}` stays `font-mono`; the label renders in the body font.
  - Admin-entered package names and badges, the `/popular/i` featured-package test, and the payment status codes are untouched.
- [ ] **Step 3: Green.** Run: `pnpm vitest run && npx tsc --noEmit && npx eslint 'app/(mini-app)'`. Expected: PASS, and `PENDING_FILES` is now empty. Add an assertion `expect(PENDING_FILES).toEqual([])` to the guard.
- [ ] **Step 4: Leave uncommitted**

### Task 10: Khmer expert review and the side-by-side list for the user

**Files:**
- Create: `app/(mini-app)/_i18n/export-review.ts` (a Node script, run with `node --experimental-strip-types`; dictionaries import only relative paths and use `import type`, so this works without a bundler), `docs/superpowers/plans/2026-10-23-mini-app-khmer-review.md` (generated)
- Modify: `messages/km/*.ts`, `glossary.md`, and any test that pins a Khmer glossary term that changes

**Interfaces:**
- Consumes: `en`, `km`, `glossary.md`
- Produces: the review file, a table with columns `Key | English | Khmer`, grouped by namespace with one row per leaf. Plural leaves show `one` / `other`; headings show `before · [accent] · after`.

- [ ] **Step 1: Run three independent expert reviews of every Khmer string**

Each reviewer is a fresh agent set up as a native Khmer localization expert for Cambodian consumer apps. Each sees the English, the Khmer, `glossary.md`, the tone rule and the credit rule, with a different lens:
- (a) naturalness and tone: would a Phnom Penh customer find this natural in a sports-booking app?
- (b) consistency: the same term for the same thing, glossary adherence, code-switching only where natural
- (c) meaning and fit: same meaning as the English, the same `{placeholders}`, button and chip text short enough for its UI slot

Each returns findings `{ key, current, suggested, reason, severity }`.

- [ ] **Step 2: Apply findings**

Apply every finding raised by two or more reviewers, and every single-reviewer finding of high severity. For the rest, use judgment, and record the ones not applied, with reasons, at the bottom of the review file. Update `glossary.md` where a term changed. Run `pnpm vitest run` (placeholder and completeness tests, plus the few tests pinning glossary terms).

- [ ] **Step 3: Generate the review file**

Run: `node --experimental-strip-types 'app/(mini-app)/_i18n/export-review.ts' > docs/superpowers/plans/2026-10-23-mini-app-khmer-review.md`
Expected: one row per key; the row count equals the leaf count of `en`.

- [ ] **Step 4: Leave uncommitted**, and hand the review file to the user as the final Khmer sign-off.

### Task 11: Visual and flow verification, DESIGN.md

**Files:**
- Modify: whichever screen files need `km:` layout fixes; `docs/DESIGN.md` (the Khmer heading decision)

- [ ] **Step 1: Screenshot every reachable screen and sheet in both languages at 390×844**

Use `pnpm dev` with the dev login (`MINI_APP_DEV_CUSTOMER_ID`) and whatever browser automation the session has (the `run` skill, or a Chrome browser skill), driving the real pill to switch language. States:
- Home, with and without an upcoming booking, and with the language menu open
- Book steps 1, 2 and 3, Credit and KHQR, a promo applied and a promo error
- the booked receipt
- My Bookings: upcoming, past, empty
- the booking detail ticket
- cancel sheet steps 1–3 and the cancel toast
- top-up sheet and the confirming overlay
- profile

List any state that couldn't be reached in dev (likely the credited screen and the top-up failed/success sheets).

- [ ] **Step 2: Check the Khmer screenshots against the inventory's `layoutRisks`**, site by site, and fix clipping or overflow with `km:` utilities only. Re-shoot the fixed screens. Expected: no clipped glyphs, no overlap, English screenshots unchanged from before this work.

- [ ] **Step 3: Switch mid-flow**

With the cancel sheet open, with an inline error showing on step 3, and on the top-up sheet, switch language (via a second tab's pill and a reload, or by exposing the pill). The text on screen changes language, and nothing resets or crashes.

- [ ] **Step 4: Update `docs/DESIGN.md`**

Replace the open question "Khmer display/headline typeface" with the decision: Kantumruy Pro 700, the same −3° skew and gradient accent, line-height 1.35, via `.font-headline`. Numerals stay Anton.

- [ ] **Step 5: Final verification**

Run: `pnpm vitest run && npx tsc --noEmit && npx eslint 'app/(mini-app)' app/globals.css`
Expected: all green; report the counts.

- [ ] **Step 6: Hand the user a device checklist** (an agent can't run Telegram on a phone):
  - Open the Mini App in Telegram (iOS and Android). Tap KH: every screen turns Khmer.
  - Close and reopen: still Khmer, with no English flash.
  - Make a booking and a cancel in Khmer: Khmer toasts, the booking succeeds, and the admin shows the English cancel reason.
  - Tap EN: back to English.
  - Telegram Desktop: does the choice survive reopening? If not, raise the `DeviceStorage` fallback from the spec.

  Leave everything uncommitted.

## Execution notes

- **Order:** Tasks 1 → 2 → 3 → 4, then 5, 8 and 9 in any order or in parallel, and 6 → 7 in sequence (both edit `book-client.tsx`). Then 10, then 11.
- **Parallel safety:** Tasks 5, 8 and 9 own disjoint files and namespaces. `common`/`status`/`errors` are filled in Task 4; a later task that needs a shared word adds it to its own namespace instead.
- **Dev server:** no Prisma change, so no restart is needed.
