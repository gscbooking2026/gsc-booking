# ABA In-App Popup Checkout (Telegram Desktop/Web) — Design

**Date:** 2026-09-24
**Status:** Draft, awaiting review
**Branch:** `feature/aba-payway-integration`

## Context

Every ABA payment in the Mini App — the booking wizard's bank remainder and a
credit top-up — currently leaves Telegram: `openExternal` opens `/pay/open` in a
real browser, which 302s to PayWay's hosted checkout. That exists for one reason,
recorded in `_components/aba-checkout.tsx`: on a phone, ABA's
`abamobilebank://` hand-off is dropped inside Telegram's WebView and inside a
cross-origin iframe.

`lt-marketplace-revamp` (Pointer's marketplace) keeps its customers on the page
instead, using ABA's `checkout2-0.js` plugin: the server creates the transaction,
the checkout URL becomes the `action` of a hidden
`<form id="aba_merchant_request" target="aba_webservice">`, and
`AbaPayway.checkout()` opens ABA's own modal (desktop) or bottom sheet (mobile)
with the checkout in an iframe
(`components/Evaluer/Page/Payment/index.vue`,
`components/Evaluer/Base/Modal/TopUp/index.vue`).

The goal is to **keep customers inside Telegram** using that pattern, wherever it
actually works.

### What the spike established (2026-09-24, real devices, ABA sandbox)

A throwaway probe (`app/(mini-app)/spike-aba-popup/`, `app/api/spike/aba-popup/`)
ran the plugin inside the Mini App on Telegram Desktop, iPhone (iOS 18.7) and
Android (Telegram 12.10.1):

| | Telegram Desktop | iPhone | Android |
|---|---|---|---|
| Popup opens in the Mini App (server-created transaction, form GETs the checkout URL) | ✅ modal | ✅ bottom sheet | ✅ bottom sheet |
| KHQR renders | ✅ scannable with a phone — fully in-app | renders, but can't be scanned from the same phone | same |
| ABA's own "open app" (`window.location = openApp`) | n/a | ❌ dropped | ❌ dropped |
| `window.location = deeplink` from a real tap | n/a | ❌ | ❌ |
| `openLink` → https page firing the deeplink | n/a | leaves to Safari, "Open in ABA?" prompt | ❌ |
| Browser POSTs signed purchase fields (ABA's documented plugin usage) | ❌ Error 6 "Requested Domain is not in whitelist" | ❌ | ❌ |

Also learned from reading the plugin (`checkout2-0.js` → `bs.js`, `bridge.js`,
`checkout.prod.js`):

- `checkout.prod.js` is injected by the loader after a **1-second `setTimeout`**
  and declares `const AbaPayway = new AbaPay()` — a global binding that is
  **not** a `window` property. It must be read by bare name
  (`typeof AbaPayway !== "undefined"`). This is why the marketplace waits 1 s.
- **None of the plugin's scripts use jQuery.** The marketplace's jQuery tag is
  not needed.
- The plugin appends its own containers (`#aba-checkout`, the bottom sheet) and
  only needs the page to provide `#aba_merchant_request`.
- Its "mini app" branch targets ABA's own app WebView (UA contains `abamobile`),
  not Telegram — irrelevant here.
- The iframe drives the parent with `postMessage`: `merchantUrl` /
  `miniAppSuccessUrl` make the plugin set `location.href` to our
  `continue_success_url`; closing sets it to `cancel_url`.

### Decision

Cards (the only way a phone customer could pay without leaving Telegram) were
**declined** — KHQR only. Without cards a phone can't complete payment in-app
anyway, and showing ABA's sheet there would show an "open app" button that
visibly does nothing. So:

- **Telegram Desktop / Web** → ABA's popup, in the Mini App.
- **iOS / Android / anything unrecognised** → unchanged: today's external
  `/pay/open` hand-off.

## Scope

In:
- A reusable popup-checkout component and a platform predicate.
- Branching the two hand-off call sites on that predicate.
- Desktop copy/button changes on the two waiting screens.
- Top-up return URL fix (below).
- Deleting the spike; fixing the stale `ABA_PAYMENT_OPTION` comment.

Out:
- Card payments.
- Any change to settlement: `settlePayment`, the poll
  (`GET /api/customer/payments/[tranId]`), resume
  (`GET /api/customer/payments/open`), the callback route.
- Any change to the phone flow.
- Solving checkout-token expiry on reopen (existing behaviour, see Risks).

## Design

### 1. Platform predicate

`usesInAppCheckout(platform: string | undefined): boolean` in
`app/(mini-app)/_components/aba-checkout.tsx`. True only for Telegram's
desktop/web platform values: `tdesktop`, `macos`, `weba`, `webk`, `unigram`.
Everything else — `ios`, `android`, `android_x`, `unknown`, `undefined` (opened
outside Telegram) — is false. Allow-list, not deny-list: a new or unknown client
falls back to the flow known to work everywhere.

Read from `useTelegram().webApp?.platform`.

### 2. `AbaPopupCheckout` component

New file `_components/aba-popup-checkout.tsx`, next to `aba-checkout.tsx`
(which keeps the pure, node-testable pieces: `usesInAppCheckout`,
`checkoutBridgeUrl`, `OpenAbaCheckout`). Client-only.

- Loads `https://checkout.payway.com.kh/plugins/checkout2-0.js` via
  `next/script`, rendered **only when `usesInAppCheckout` is true** — phones
  never download it. No jQuery.
- Readiness: polls (200 ms) for the bare-name `AbaPayway` global with a
  `checkout` function; ready state gates `open`.
- Renders the plugin's form:
  `<form id="aba_merchant_request" method="GET" target="aba_webservice" action="{origin}/pay/open">`
  with one hidden input `tranId`. A GET form submission replaces the action's
  query string with its fields, so `tranId` must be an input, not part of
  `action`.
- `open(tranId)`: sets the input, calls `AbaPayway.checkout()`. If the plugin
  isn't ready (script blocked, still loading after a timeout), falls back to
  `openExternal(checkoutBridgeUrl(...))` so the customer is never stuck.
- `close()`: `AbaPayway.closeCheckoutByContinueUrl()`, only if this hook opened
  the popup. **Not** `closeCheckout(false)` — despite reading like "close
  without asking", its `false` branch calls `location.reload()`, which would
  wipe the receipt the poll just rendered. `closeCheckoutByContinueUrl()` only
  clears the plugin's own DOM on desktop.
- Exposed as a hook, `useAbaPopupCheckout()` returning
  `{ inApp, open, close, element }`: the screen renders `element` once and
  calls `open` / `close` from its own handlers. `open` on a phone is the
  existing `openExternal` hand-off, so call sites don't branch themselves.
- `AbaCheckoutButton` in the same file: "Show QR code" (reopens the popup) when
  `inApp`, otherwise the existing `OpenAbaCheckout`.

**Why the form targets `/pay/open`, not PayWay directly:** zero API changes
(neither `POST /api/customer/bookings` nor `payments/open` has to expose the
checkout URL), and the iframe inherits `/pay/open`'s guards — it refuses a
payment that is no longer `pending` and only ever redirects to an https
`payway.com.kh` URL. The spike confirmed the GET-the-checkout-URL shape works;
`/pay/open` adds one same-origin 302 in front of it.

### 3. Call sites

`book/book-client.tsx` `confirmBooking` and `_components/topup-sheet.tsx`
`startCheckout` currently call
`openExternal(checkoutBridgeUrl(origin, tranId))` after the POST returns.
Each becomes:

- `popup.open(tranId)` — which on desktop opens the popup and otherwise does
  exactly the existing `openExternal(checkoutBridgeUrl(...))`.

Opening the popup after an `await` is reliable — unlike `openLink` it isn't a
Telegram call and needs no user gesture.

`topup-sheet.tsx` closes itself after starting the checkout; the popup element
therefore must live in the parent that outlives it (`balance-card.tsx`), and be
passed as a prop to both `TopUpSheet` and `TopUpConfirming`.

### 4. Waiting screens (desktop only)

The Processing screen (`book-client.tsx`) and `TopUpConfirming` both render
`OpenAbaCheckout` ("Pay with ABA", opens the external browser). On desktop:

- The button becomes **"Show QR code"** and reopens the popup for the same
  `tranId`.
- Copy changes from "Finish paying in the ABA checkout…" to
  "Scan the QR code with ABA Mobile or any KHQR banking app…".

```
Desktop — Processing screen            ABA's popup, over it
┌──────────────────────────┐          ┌──────────────────────┐
│        ◌ (spinner)        │          │ ABA KHQR           ✕ │
│ CONFIRMING YOUR PAYMENT   │   ──▶    │   [ QR  0.10 USD ]   │
│ Scan the QR code with     │          │ Scan with ABA Mobile │
│ ABA Mobile or any KHQR…   │          └──────────────────────┘
│ [   SHOW QR CODE   ]      │
│ Ref: GSC-260924-…         │
└──────────────────────────┘
```

Phones: both screens unchanged.

### 5. Completion and cancellation

No new settlement path.

- **Poll settles first** (normal case): the screen flips to the receipt / updated
  balance as today, and calls `popup.close()`.
- **ABA's page redirects first** (`merchantUrl` / `miniAppSuccessUrl` →
  `continue_success_url`, or close → `cancel_url`): the plugin navigates the
  Mini App itself. Bookings return to `/book?tranId=…`, which already resumes
  via `payments/open` — the return path built for exactly this.
- **Top-up return URL fix:** top-ups currently use
  `${ABA_PAYWAY_CONTINUE_SUCCESS_URL}?tranId=…` (app root → Home), but
  `TopUpConfirming` only mounts on `/bookings` (via `BalanceCard`). A desktop
  customer redirected by the popup would land on Home with nothing
  acknowledging the top-up. Change `createTopupPayment`
  (`lib/core/payments.ts`) to return to `/bookings?tranId=…`, mirroring how
  `createBookingPayment` builds `/book?tranId=…`. Harmless for phones, where
  these URLs only ever open in the external browser.

### 6. Cleanup

- Delete `app/(mini-app)/spike-aba-popup/` and `app/api/spike/`; drop
  `SPIKE_ABA_POPUP` from any env file.
- Fix the `ABA_PAYMENT_OPTION` doc comment in `aba-checkout.tsx`, which
  describes `abapay_khqr_deeplink` while the value is `abapay_khqr`.
- Update the header comments in `aba-checkout.tsx`, `book-client.tsx`
  (Processing screen) and `topup-sheet.tsx` that state the checkout is never
  embedded — true for phones only now.

## Risks and open items

- **Checkout-token expiry on reopen.** `/pay/open`'s comment says the token in
  the stored checkout URL lives ~180 s. "Show QR code" after that will show
  ABA's own expired/error screen inside the popup — the same limit today's
  "Pay with ABA" reopen has. Verify the actual behaviour during the manual pass;
  not fixed here.
- **`ABA_PAYWAY_CONTINUE_SUCCESS_URL` = `https://gsc-booking-dev-ev2di.ondigitalocean.app`**
  (confirmed 2026-09-24) — the Mini App's own deployed origin, so a
  redirect-first completion is a same-origin navigation and the Telegram SDK's
  per-origin `sessionStorage` launch data keeps the customer signed in. **Test
  caveat:** when the Mini App runs from an ngrok tunnel, that redirect crosses
  to the DigitalOcean origin and arrives without a Telegram session. Run the
  redirect-first manual cases on the DigitalOcean deploy, or temporarily point
  the variable at the tunnel.
- **Merchant account is Pointer's** (confirmed 2026-09-24) — ABA's checkout
  shows the merchant as "POINTER" to GSC's customers. A client-facing note, not
  a code change. The popup flow creates transactions server-side, so it never
  depends on ABA's domain whitelist (Error 6 only hits browser-posted purchase
  fields).
- **ABA's own exits are the only way out of the popup** — its overlay is
  `position: fixed; z-index: 99999` over the whole Mini App. As shipped, its ✕
  calls `closeCheckout(true)` (needs `window.confirm()`, then navigates or
  reloads) and its `{close}` message calls `closeCheckout(false)` (reloads).
  Resolved in the final review: `installQuietClose` (`_lib/aba-plugin.ts`)
  replaces `closeCheckout` on the instance with a DOM-only close. Still verify
  ✕ and ABA's error-screen "OK" on each desktop client in the manual pass.
- **Our `/pay/open` refusal pages inside the popup** would sit under the
  plugin's loading spinner (removed only on a `{frameHeight}` message).
  Resolved: `page()` posts `{frameHeight}` when framed.
- **Telegram Web in a phone browser** reports `weba`/`webk` but has a mobile
  UA, which makes the plugin use its phone sheet and a navigating close.
  Resolved: `usesInAppCheckout(platform, userAgent)` also requires a
  non-mobile UA (the plugin's own `_abaCheckoutIsMobile` pattern). `macos`,
  `weba`, `webk`, `unigram` were not in the spike — cover them manually.
- **Plugin is a third-party script loaded from ABA at runtime**, desktop only.
  If it fails to load, `open` falls back to the external hand-off.

## Testing

- **Unit (vitest, node env):** `usesInAppCheckout` across every platform value
  above plus `undefined`. A new test in `lib/core/payments.test.ts` asserting
  `createTopupPayment` passes `continueSuccessUrl` / `cancelUrl` ending in
  `/bookings?tranId=…`, mirroring the existing booking-payment return-URL tests.
- **Existing suite** stays green (`pnpm test`, `pnpm lint`, `tsc`).
- **Manual, Telegram Desktop, ABA sandbox:** booking with a bank remainder —
  pay by scanning, cancel via ✕, reopen via "Show QR code"; top-up — same three,
  confirming the landing screen after a redirect-first completion.
- **Manual regression, iPhone + Android:** booking and top-up still hand off to
  the external browser exactly as before; `checkout2-0.js` is not requested
  (network tab / no plugin DOM).

## Amendment (2026-09-24, later): bottom sheet on phones

The user reversed the phones-stay-external decision: phones now get ABA's
bottom sheet inside the Mini App too (`usesInAppCheckout` includes `ios`,
`android`, `android_x`; the mobile-UA gate from the final review is removed).

- **Payment option** is `abapay_khqr` (user decision, final). Its PayWay page
  is QR-only and it returns no `abapay_deeplink`, so on phones the sheet shows
  the KHQR (+ "Download QR") with no app button, and /pay/open's iPhone
  "Open ABA app" page never triggers. `abapay_khqr_deeplink` is the option
  that would restore the app hand-off; the interception and the iPhone page
  remain in code for that case.
- **ABA's in-sheet app button** posts `{openApp}`; the plugin would answer with
  `window.location = openApp` (dropped on iOS, an "Oops" page on Android).
  `interceptOpenApp` wraps the plugin's `window.onmessage`: openApp from
  PayWay goes out through `openLink` → `/pay/open`; nothing else changes.
- **`/pay/open` on iPhone** serves an "Opening the ABA app…" page (fire on
  load + tap + "Pay with QR instead"), verified end to end in the sandbox.
  Android and desktop still get PayWay's page.
- **Phone close** removes `#payway_cancel_url` before
  `closeCheckoutByContinueUrl()` (`quietClose`), since the phone path
  (`_abaCheckoutDestroyDrawer`) would otherwise navigate to cancel_url.
- **Waiting screens have no action button at all** (user decision): no "Pay
  with ABA", no "Show QR code". This supersedes §4 and the
  `AbaCheckoutButton` / `OpenAbaCheckout` parts of §2, both now deleted. The
  popup opens automatically when the checkout starts; the waiting screen only
  waits (copy + poll). The "Scan the QR code…" copy is desktop-only.
  Consequences: a customer who closes the popup can't reopen it — they wait
  for the poll, dismiss, or start a new payment; and `openLink` from ABA's
  in-sheet app button is not a user gesture, so if Telegram refuses it a
  phone customer's only routes are the QR ("Download QR") or another device.
- **Unverified:** whether Telegram honours that `openLink`; Android's app
  hand-off (lands on PayWay's QR page).
- **Never leaves Telegram** (user decision, final): `open()` has no browser
  fallback. A Pay tap before the plugin is ready is held and shown once it is
  (`createDeferredCheckout`); if the plugin fails to load or isn't ready
  within 10 s, or outside Telegram, a toast says the checkout couldn't open.
  ABA's in-sheet `openApp` is intercepted and ignored. Verified on-device:
  the sheet opens on Pay and closes when the payment confirms.
