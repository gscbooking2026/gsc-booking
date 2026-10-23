# Mini App English / Khmer — design

Date: 2026-10-23 · Status: draft for review · Scope: customer Mini App only (`app/(mini-app)/`)

## Intent

Grand Sports Center's customers book courts from a Telegram Mini App that today is English only. Many Cambodian customers read Khmer more comfortably. Home already has an EN/KH pill (`_components/home-header.tsx`), but it only swaps the flag. This feature makes it work: picking KH turns all of the Mini App's own text into Khmer, immediately, and the choice is remembered.

Source: the user's feature brief (pasted 2026-10-23) plus the decisions recorded below. Where the brief and this document disagree, this document wins: it reflects later decisions.

## Goals

1. Customers can switch between English and Khmer from the existing EN/KH pill on Home. Every screen changes immediately, with no reload.
2. Every customer-facing string that the Mini App's frontend code writes is translated.
3. The choice persists on the device and is restored on the next open.
4. On a first open with no saved choice, a customer whose Telegram app reports Khmer (`language_code` "km") starts in Khmer. Everyone else starts in English. This will rarely fire (see decision 5).
5. A missing Khmer string falls back to English and never breaks the UI.
6. The Khmer reads naturally to Cambodian customers: polite, everyday shop-to-customer tone, with the same word used for the same thing everywhere.

## Non-goals (this phase)

- **Server-sent text stays English.** API responses carry English `error` strings (e.g. "Bookings can only be cancelled at least 2 hours before they start. Call the front desk.", "Pick a reason for cancelling.", "That note is too long.", "Insufficient credit balance.", "Temporarily unable to check this payment. Please try again shortly."). Where the UI shows `error.message` from `CustomerFetchError`, it keeps showing it as-is. *User decision: "translate only frontend first and server later."* Do not build a frontend lookup of server messages.
- **Telegram bot messages stay English**: the booking confirmation, the branch group notices, the top-up notice. They are sent by the server.
- **Admin dashboard**: untouched.
- **No backend or API changes**, no route changes, no new pages per language, no change to pricing, promo, credit, booking, cancellation or payment logic.
- **Not translated (names):** "Grand Sports" / brand, branch names, court names and codes, court type names from the database (e.g. "Badminton-L"), customer names, ABA, KHQR, Telegram. *User decision: "no need translate Grand Sports to khmer."*
- The page `<title>` metadata in `app/(mini-app)/layout.tsx`: Telegram doesn't show it. Leave it.

## Anti-goals (a failure even if it technically works)

- **A slower Mini App open.** The startup speed was fixed on 2026-10-21 (Telegram SDK preload, gated fetches). Resolving the language must not add a network call or wait on anything slower than `localStorage`.
- **A visible flash of English for a returning Khmer customer** on open. Telegram keeps its own loading placeholder up until `webApp.ready()` is called (`_components/telegram-provider.tsx`). The language must be resolved and rendered before that placeholder drops, or at least before first meaningful paint. Verify on a real device.
- **Breaking what the server receives.** Translated labels are display only. For example, the cancel sheet shows Khmer reasons, but must still POST the English `CANCEL_REASONS` values (`lib/cancel-reasons.ts`), which the server validates with `z.enum`. Booking statuses, payment method codes and the like stay as codes; only their display labels are translated.
- **Clipped or overlapping Khmer.** Khmer has stacked vowels and subscript consonants above and below the line. Headings and pills sized for Anton or Inter at `leading-none` will clip them.
- **Khmer that reads like machine translation.**

## Decisions made by the user

1. **Frontend first, server later** (see Non-goals).
2. **Khmer date format: "Sat, 25 តុលា"**: English short weekday, day number in Western digits, Khmer month name. English keeps its current format ("Sat, Oct 25"). The date strip's weekday chip stays the English short weekday in both languages.
3. **Khmer headings: option A, "Modern, slanted"**: Kantumruy Pro bold with the same `-skew-x-3` slant and the same gradient accent word as the English Anton headings. Mockup: `.superpowers/brainstorm/76174-1792736915/content/khmer-headings.html`. This resolves the open question in `docs/DESIGN.md` ("Khmer display/headline typeface"). Update that section to record it.
4. **Brand and proper names are not translated** (see Non-goals).
5. **No phone-language detection.** First-open detection uses only Telegram's `language_code`, then English. Do not read `navigator.language`. The user accepted that Telegram has no official Khmer interface, so most Khmer readers will open in English the first time and tap KH once.
6. **"Credit" in Khmer is ក្រេឌីត or កាបូបលុយ** (user's words), never ឥណទាន, which reads as a bank loan. Claude's call within that: use ក្រេឌីត for credit everywhere (balance, paying with credit, refund to credit, top-up amounts), for consistency. កាបូបលុយ is the user-approved alternative if the review prefers it for the balance card. Whichever is picked is used for the same thing everywhere.
7. **Review process:** Claude writes the Khmer. An AI agent set up as a Khmer localization expert reviews all of it for naturalness and consistency, and Claude applies its fixes. The user is the final reviewer and gets a side-by-side English | Khmer list of every string.

## Decisions made by Claude (open to change)

- **No i18n library.** A small in-house module: a React context, typed dictionaries, and `t()`. Why: the Mini App is client components, has two languages, needs no locale routing, and the brief says to avoid unnecessary dependencies. Libraries like next-intl are built around locale routes and server rendering, which the brief rules out.
- **Locale code `km`** internally: ISO 639-1 for Khmer, the value Telegram sends in `language_code`, and the correct `lang` attribute. The pill keeps showing "KH", as it does today. The brief's `kh` was illustrative.
- **Persistence: `localStorage`**, one key (e.g. `gsc.lang`), per device. Not Telegram CloudStorage: it is asynchronous and would slow the open (see Anti-goals). All storage access is wrapped in try/catch; a failing read behaves as "no saved choice". Nothing in the Mini App uses `localStorage` yet, so its survival across close and reopen inside Telegram (iOS, Android, Desktop, Web) is unproven. Test it on a device early, not last. If a client loses it, add Telegram's `DeviceStorage` (Bot API 9.0) as a write-through backup that is read only when `localStorage` is empty. Don't build that backup up front.
- **Detection order:** saved choice → Telegram `initDataUnsafe.user.language_code` starting with `km` → English (no phone language, user decision 5). Detection never writes storage; only an explicit pick on the pill does. So a later change to the Telegram language still applies until the customer picks, and a pick always wins. `TelegramUser` in `_lib/telegram.ts` gains the optional `language_code` field.
- **Numbers and money unchanged:** Western digits everywhere; `formatCurrency` output (`$12.00`) is not localized. Times stay "6:00 PM" in both languages, matching the user's date pick, which keeps English parts.
- **Khmer month names:** មករា, កុម្ភៈ, មីនា, មេសា, ឧសភា, មិថុនា, កក្កដា, សីហា, កញ្ញា, តុលា, វិច្ឆិកា, ធ្នូ. Hand-written table, not `Intl` (WebView ICU data for `km` varies by device).
- **Code-switching is allowed** where Cambodians naturally use the English term inside Khmer (DESIGN.md: "English terms code-switched inline inside Khmer sentences — this is normal for Cambodia"). The glossary records each such choice (e.g. whether "promo code" stays English) so it is consistent.

## How it works

### Translation module (`app/(mini-app)/_i18n/` or similar)

- **`en`**: the source dictionary, nested by screen or feature: common, nav, home, book, payment, checkout, ticket, bookings, booking detail, cancel, top-up, profile, status labels, the app's own error and toast messages, dates.
- **`km`**: same shape, typed so it may be partial at the type level (runtime fallback), plus a unit test that fails if any `en` key is missing from `km`, so a gap is caught before shipping rather than silently falling back.
- **`t(key, vars?)`**: keys typed from `en`, so a typo is a compile error. It interpolates `{name}`-style variables. English needs singular and plural forms where a count appears ("1 hour" / "2 hours", "1 booking" / "3 bookings"); Khmer doesn't. Pick a simple scheme, e.g. `_one` / `_other` keys chosen by `count`.
- **Fallback:** Khmer key missing at runtime → English string. Also missing in English → the key itself, so the UI never shows an empty label.
- **Provider** mounted in `app/(mini-app)/layout.tsx`, so every screen and the bottom nav share one language state. A language change re-renders in place.
- **`<html lang>`:** the root layout (`app/layout.tsx`, shared with admin) renders `lang="en"`. The Mini App provider sets `document.documentElement.lang` on the client to match the current language. Don't change the root layout's server output.

### Headings (title + accent word)

`ScreenHeader` and `HomeHeader` render `title` + a gradient `accent` word. Khmer word order differs: "My Bookings" is "ការកក់របស់ខ្ញុំ" with the accent word (ការកក់) first. Each heading's translation must carry both parts and their order per language, not assume "title then accent". The `step` captions (e.g. "BOOK A COURT", "STEP 2 OF 3") are translated too.

### Khmer typography

- Kantumruy Pro is already loaded in `app/layout.tsx` as `--font-khmer` (currently unused and not preloaded). Khmer text must render in it: a `lang`-scoped rule or class at the Mini App root that puts Kantumruy Pro first for body text and replaces Anton in headings.
- Anton stays for English headings and for numerals shown in Anton (date strip day numbers, prices, hero numbers), in both languages. Those are digits, so Anton can draw them.
- Uppercase transforms don't apply to Khmer. Leave them; they are harmless, but don't rely on uppercase for emphasis in Khmer.
- Check line height on every heading, pill, button and chip in Khmer. Khmer needs noticeably more than `leading-none`. Fix clipping without changing the English layout.
- Consider preloading Kantumruy Pro only when the language is Khmer, or accept the swap. The 2026-10-21 decision not to preload unused fonts still stands for English users.

### Dates

One helper replaces the scattered `toLocaleDateString("en-US", …)` calls in the Mini App (e.g. `book/book-client.tsx` lines ~718, ~727, ~1274, and the booking card, ticket and detail screens). It takes the current language: English keeps today's output; Khmer gives "Sat, 25 តុលា" (and "Sat, 25 តុលា 2026" wherever a year is shown today). Don't touch the timezone and venue wall-clock logic (`lib/time.ts`, `venueWallClockToInstant`, `bookingSlotStartsAt`). Change only how a date is displayed.

### What's in scope (inventory)

All non-test `.ts` and `.tsx` files under `app/(mini-app)/`, about 40 files and 6,200 lines. The biggest are `book/book-client.tsx` (1,711 lines), `_components/topup-confirming.tsx`, `_components/topup-sheet.tsx`, `_components/cancel-booking-sheet.tsx`, `_components/aba-popup-checkout.tsx`, `bookings/bookings-client.tsx`, `home-client.tsx`, `_components/booking-card.tsx` and `_components/booking-ticket.tsx`. This includes text in toasts (`sonner`), `aria-label`s, skeleton or loading captions, empty states, status pills, and constants such as `OPEN_FAILED` and `CHECKOUT_TIMED_OUT`.

Shared code outside `app/(mini-app)/` that produces Mini App text, such as `lib/cancel-reasons.ts` labels, gets translated at the display site. The exported values stay English because the server validates them.

## Testing and verification

- **Unit tests** for the module: key lookup, interpolation, plural choice, Khmer-to-English fallback, missing-key behaviour, the detection order (saved > Telegram `km` > English; detection doesn't write; a pick writes), storage failure, and the Khmer completeness test.
- **Unit tests** for the date helper in both languages, including all twelve months.
- **The existing suite** (`pnpm vitest run`, 642 tests as of 2026-10-23), `tsc --noEmit` and ESLint stay green.
- **A guard against leftover English:** some automated check (a test or script) that flags hard-coded English text in JSX and string literals in `app/(mini-app)/` outside the dictionaries, with an allowlist for names. The exact approach is left to the builder.
- **Visual check:** screenshots of every screen and every sheet in both languages at a phone width (360–430px), using the dev login (`MINI_APP_DEV_CUSTOMER_ID`, `lib/auth/customer-auth.ts`) and headless Chrome. Look for clipping, overlap and wrapping.
- **Real device:** switch language, close and reopen inside Telegram, and confirm the choice persists with no English flash. Unit tests alone don't count as verified for this. Say plainly if only tests ran.
- **Translation review:** the Khmer expert agent pass, then a side-by-side English | Khmer list for the user.

## Left to the builder

- File and folder names, the exact `t()` API and key naming, the plural scheme.
- How the provider avoids the English flash: e.g. resolving the language before the first client paint. It must not add startup latency.
- How Khmer fonts are applied (class vs `:lang(km)` selectors) and preload strategy, within the typography rules above.
- The leftover-English guard's mechanism.
- Order of work across files.

Notes from the builder check (Claude's calls):
- Keep message keys, not finished strings, in component state (e.g. an inline error set before a language switch), so switching language updates text already on screen.
- Toasts (`sonner`) and sheets that render outside the Mini App's root element still need the Khmer font and line height. Scope the Khmer font rule so portals get it too, e.g. on `<html lang="km">`.
- Every date format shown today gets a Khmer form in the same style: "Oct 25" → "25 តុលា"; a dated year keeps Western digits ("25 តុលា 2026").

## Later (not this phase)

- Server error messages and Telegram bot messages in Khmer: needs a server-side approach (e.g. error codes, or language-aware messages).
- More languages: the dictionary shape should allow adding one without touching components.
