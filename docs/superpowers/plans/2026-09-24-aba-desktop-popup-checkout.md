# ABA In-App Popup Checkout (Telegram Desktop/Web) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On Telegram Desktop/Web, open ABA PayWay's own checkout popup inside the Mini App instead of sending the customer to an external browser; phones keep today's external hand-off.

**Architecture:** A hook, `useAbaPopupCheckout()`, loads ABA's `checkout2-0.js` (desktop/web only), renders the hidden `#aba_merchant_request` form that GETs our existing `/pay/open?tranId=…` into ABA's iframe, and exposes `open(tranId)` / `close()`. `open` falls back to the existing `openExternal(checkoutBridgeUrl(...))` on phones or when the plugin isn't ready, so call sites never branch. Settlement (poll, resume, callback) is untouched; the only server change is the top-up return URL.

**Tech Stack:** Next.js 16 (App Router, `next/script`), React 19, TypeScript, Vitest (node environment — no jsdom), pnpm.

**Spec:** `docs/superpowers/specs/2026-09-24-aba-desktop-popup-checkout-design.md`

## Global Constraints

- In-app popup only when Telegram `platform` ∈ `tdesktop`, `macos`, `weba`, `webk`, `unigram`. Everything else (incl. `ios`, `android`, `android_x`, `unknown`, `undefined`) → unchanged external hand-off.
- Plugin URL: `https://checkout.payway.com.kh/plugins/checkout2-0.js`. **No jQuery.** Phones must never load it.
- Read the plugin as the bare global `AbaPayway` (`typeof AbaPayway !== "undefined"`), never `window.AbaPayway`. It appears ~1 s after the script loads.
- Close with `AbaPayway.closeCheckoutByContinueUrl()`. **Never** `closeCheckout(false)` — it calls `location.reload()`.
- Form: `id="aba_merchant_request" method="GET" target="aba_webservice"`, `action` = `${origin}/pay/open`, `tranId` as a hidden input (a GET submission discards the action's query string).
- KHQR only (`ABA_PAYMENT_OPTION = "abapay_khqr"`); no card payments.
- No change to `settlePayment`, `/api/customer/payments/[tranId]`, `/api/customer/payments/open`, `/api/payments/aba/callback`, or `/pay/open`.
- Package manager is pnpm. Tests: `pnpm test`. Lint: `pnpm lint`. Types: `npx tsc --noEmit -p .`. Do **not** run `pnpm build` (it runs `prisma migrate deploy`).
- Next.js here has breaking changes vs. training data (see `AGENTS.md`); `next/script`'s `onReady` is the callback to use (fires on first load and on every later mount).

## Review Focus

1. **Poll settles while the popup is open** → the popup disappears and the receipt / updated balance stays on screen (no page reload). Pinned by Task 4 Step 6 and Task 5 Step 7 manual checks.
2. **Plugin script blocked or slow on desktop** → tapping Pay still gets the customer to a checkout (external browser fallback), never a dead button. Pinned by Task 3 Step 5 manual check.
3. **Opened outside Telegram, or on a phone** (`platform` undefined / `ios` / `android`) → no plugin request, today's behaviour byte-for-byte. Pinned by Task 2 unit tests and Task 6 Step 5 regression.
4. **Client-side navigation `/book` ↔ `/bookings`** (script already loaded) → popup still opens on the second screen. Pinned by Task 5 Step 7 manual check (uses `onReady`, which re-fires on remount).
5. **ABA's ✕ in Telegram Desktop** (uses `window.confirm()`) and **"Show QR code" after the checkout token expires** → no stuck overlay, poll continues. Pinned by Task 6 Step 5 manual checks.

---

## File Structure

| File | Responsibility |
|---|---|
| `lib/core/payments.ts` (modify) | Top-up return URL → `/bookings?tranId=…` |
| `lib/core/payments.test.ts` (modify) | Pin the top-up return URLs |
| `app/(mini-app)/_components/aba-checkout.tsx` (modify) | + pure `usesInAppCheckout(platform)`; comment fixes |
| `app/(mini-app)/_components/aba-checkout.test.ts` (modify) | Tests for `usesInAppCheckout` |
| `app/(mini-app)/_components/aba-popup-checkout.tsx` (create) | `useAbaPopupCheckout()` hook + `AbaCheckoutButton` |
| `app/(mini-app)/book/book-client.tsx` (modify) | Wrapper owning the hook; open/close wiring; desktop copy + button |
| `app/(mini-app)/_components/balance-card.tsx` (modify) | Owns the hook for the top-up; passes it down |
| `app/(mini-app)/_components/topup-sheet.tsx` (modify) | `abaPopup.open(tranId)` instead of `openExternal` |
| `app/(mini-app)/_components/topup-confirming.tsx` (modify) | Close on settle; desktop copy + button |
| `app/(mini-app)/spike-aba-popup/`, `app/api/spike/` (delete) | Throwaway spike |

---

### Task 1: Top-up returns to `/bookings`

**Files:**
- Modify: `lib/core/payments.ts:132-141`
- Test: `lib/core/payments.test.ts` (inside `describe("createTopupPayment — failed is terminal only on positive proof", …)`, after the `"stores ABA's checkout page URL on the row for /pay/open to look up"` test, ~line 905)

**Interfaces:**
- Consumes: nothing new.
- Produces: `createTopupPayment` passes `continueSuccessUrl = ${appUrl without trailing /}/bookings?tranId=${tranId}` and `cancelUrl = ${that}&cancelled=1` to `createTransaction`.

- [ ] **Step 1: Write the failing tests**

Insert after the `"stores ABA's checkout page URL on the row for /pay/open to look up"` test:

```ts
  /* A popup checkout (Telegram Desktop/Web) is navigated by ABA's plugin to
   * these URLs INSIDE the Mini App. TopUpConfirming — the only thing that
   * resumes an unsettled top-up — mounts on /bookings (via BalanceCard), so a
   * return to the app root would land the customer on Home with nothing
   * acknowledging the top-up. */
  it("returns the customer to /bookings, carrying the tranId, on both success and cancel", async () => {
    vi.stubEnv("ABA_PAYWAY_CONTINUE_SUCCESS_URL", "https://app.example.com");
    creditPackageDb.findFirst.mockResolvedValue({ id: BigInt(1), price: 20, credits: 100 });
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({ statusCode: "0", message: "ok" });

    await createTopupPayment({ creditPackageId: "1", paymentOption: "abapay_khqr" }, BigInt(7));

    const [call] = paywayMocks.createTransaction.mock.calls[0];
    const tranId = paymentDb.create.mock.calls[0][0].data.tranId;
    expect(call.continueSuccessUrl).toBe(`https://app.example.com/bookings?tranId=${tranId}`);
    expect(call.cancelUrl).toBe(`https://app.example.com/bookings?tranId=${tranId}&cancelled=1`);
    vi.unstubAllEnvs();
  });

  it("does not double up the slash when the configured app URL has a trailing one (top-up)", async () => {
    vi.stubEnv("ABA_PAYWAY_CONTINUE_SUCCESS_URL", "https://app.example.com/");
    creditPackageDb.findFirst.mockResolvedValue({ id: BigInt(1), price: 20, credits: 100 });
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({ statusCode: "0", message: "ok" });

    await createTopupPayment({ creditPackageId: "1", paymentOption: "abapay_khqr" }, BigInt(7));

    const [call] = paywayMocks.createTransaction.mock.calls[0];
    expect(call.continueSuccessUrl).toContain("https://app.example.com/bookings?tranId=");
    vi.unstubAllEnvs();
  });
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm test lib/core/payments.test.ts -t "top-up|/bookings"`
Expected: FAIL — received `https://app.example.com?tranId=GSC-260915-TESTMOCK` (and `https://app.example.com/?tranId=…` for the trailing-slash case).

- [ ] **Step 3: Implement**

In `lib/core/payments.ts`, inside `createTopupPayment`, replace:

```ts
    const result = await createTransaction({
      tranId,
      amount,
      paymentOption: input.paymentOption,
      continueSuccessUrl: `${appUrl}?tranId=${tranId}`,
      cancelUrl: `${appUrl}?tranId=${tranId}&cancelled=1`,
      lifetimeMinutes: TOPUP_LIFETIME_MINUTES,
    });
```

with:

```ts
    // Back to /bookings, not the app root. On Telegram Desktop/Web ABA's
    // popup navigates the Mini App itself to these URLs, and TopUpConfirming
    // — the one thing that resumes an unsettled top-up — mounts on /bookings
    // (via BalanceCard). The root would land the customer on Home with a paid
    // top-up and nothing on screen acknowledging it.
    const returnUrl = `${appUrl.replace(/\/+$/, "")}/bookings?tranId=${tranId}`;
    const result = await createTransaction({
      tranId,
      amount,
      paymentOption: input.paymentOption,
      continueSuccessUrl: returnUrl,
      cancelUrl: `${returnUrl}&cancelled=1`,
      lifetimeMinutes: TOPUP_LIFETIME_MINUTES,
    });
```

- [ ] **Step 4: Run to verify they pass, and the rest of the file still does**

Run: `pnpm test lib/core/payments.test.ts`
Expected: PASS (all tests).

- [ ] **Step 5: Commit**

```bash
git add lib/core/payments.ts lib/core/payments.test.ts
git commit -m "fix(payments): return top-up checkouts to /bookings where the confirming card lives"
```

---

### Task 2: `usesInAppCheckout` platform predicate

**Files:**
- Modify: `app/(mini-app)/_components/aba-checkout.tsx` (add export after `ABA_PAYMENT_OPTION`, ~line 31; rewrite the `ABA_PAYMENT_OPTION` doc comment, lines 19-30)
- Test: `app/(mini-app)/_components/aba-checkout.test.ts`

**Interfaces:**
- Produces: `export function usesInAppCheckout(platform: string | undefined): boolean` from `app/(mini-app)/_components/aba-checkout.tsx`.

- [ ] **Step 1: Write the failing tests**

Change the import line of `aba-checkout.test.ts` to:

```ts
import { checkoutBridgeUrl, usesInAppCheckout } from "./aba-checkout";
```

Append:

```ts
// Which Telegram clients get ABA's checkout popup inside the Mini App. An
// allow-list on purpose: on phones ABA's `abamobilebank://` hand-off is
// dropped inside the WebView (spike, 2026-09-24), so anything not known to be
// a desktop/web client — including a client Telegram adds tomorrow, and a
// plain browser tab with no Telegram at all — keeps the external hand-off
// that works everywhere.
describe("usesInAppCheckout", () => {
  it.each(["tdesktop", "macos", "weba", "webk", "unigram"])(
    "is true for the desktop/web client %s",
    (platform) => {
      expect(usesInAppCheckout(platform)).toBe(true);
    },
  );

  it.each(["ios", "android", "android_x", "unknown", ""])(
    "is false for %s",
    (platform) => {
      expect(usesInAppCheckout(platform)).toBe(false);
    },
  );

  it("is false outside Telegram, where there is no platform at all", () => {
    expect(usesInAppCheckout(undefined)).toBe(false);
  });

  it("does not match on a prefix or different casing", () => {
    expect(usesInAppCheckout("tdesktop2")).toBe(false);
    expect(usesInAppCheckout("TDesktop")).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm test "app/(mini-app)/_components/aba-checkout.test.ts"`
Expected: FAIL — `usesInAppCheckout is not a function` (or not exported).

- [ ] **Step 3: Implement**

In `aba-checkout.tsx`, replace the stale doc comment above `ABA_PAYMENT_OPTION` (it describes `abapay_khqr_deeplink`, but the value is `abapay_khqr`) and add the predicate after it:

```ts
/**
 * The one payment option the Mini App asks PayWay for: `abapay_khqr`.
 *
 * With it, PayWay answers the purchase call by redirecting to its hosted
 * checkout page, which `postForm` in lib/payments/payway.ts records as
 * `checkout_qr_url` — the page /pay/open sends the customer to, both in an
 * external browser (phones) and inside ABA's popup (Telegram Desktop/Web).
 * Card payments (`cards`) were declined for this product: KHQR only.
 */
export const ABA_PAYMENT_OPTION = "abapay_khqr" as const;

/** Telegram `WebApp.platform` values for its desktop and web clients. */
const IN_APP_CHECKOUT_PLATFORMS: ReadonlySet<string> = new Set([
  "tdesktop",
  "macos",
  "weba",
  "webk",
  "unigram",
]);

/**
 * Whether this Telegram client pays inside the Mini App, in ABA's own
 * checkout popup (see aba-popup-checkout.tsx), rather than out in a browser.
 *
 * Only desktop/web clients. On a phone the popup opens, but its "open the ABA
 * app" hand-off — the only way to pay KHQR from the phone you're holding — is
 * dropped by Telegram's WebView however it is fired (spike, 2026-09-24), so
 * phones keep the external hand-off. An allow-list: an unrecognised client,
 * or no Telegram at all (`undefined`), gets the flow that works everywhere.
 */
export function usesInAppCheckout(platform: string | undefined): boolean {
  return platform !== undefined && IN_APP_CHECKOUT_PLATFORMS.has(platform);
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm test "app/(mini-app)/_components/aba-checkout.test.ts"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add "app/(mini-app)/_components/aba-checkout.tsx" "app/(mini-app)/_components/aba-checkout.test.ts"
git commit -m "feat(mini-app): add usesInAppCheckout platform predicate for ABA popup"
```

---

### Task 3: `useAbaPopupCheckout` hook and `AbaCheckoutButton`

**Files:**
- Create: `app/(mini-app)/_components/aba-popup-checkout.tsx`

**Interfaces:**
- Consumes: `usesInAppCheckout`, `checkoutBridgeUrl`, `OpenAbaCheckout` from `./aba-checkout`; `useTelegram` from `./telegram-provider` (`webApp?.platform`); `haptic`, `openExternal` from `../_lib/telegram`.
- Produces:
  - `export type AbaPopupCheckout = { inApp: boolean; open: (tranId: string) => void; close: () => void; element: ReactNode }`
  - `export function useAbaPopupCheckout(): AbaPopupCheckout` — `open` and `close` have stable identities (safe in effect deps). Render `element` exactly once per page; only one hook instance per page (the form has a fixed id).
  - `export function AbaCheckoutButton(props: { tranId: string; popup: AbaPopupCheckout; className?: string })`

No unit test: this is DOM/third-party-script glue and the repo's vitest runs a node environment with no jsdom. Its pure decision (`usesInAppCheckout`) is tested in Task 2; the rest is verified by types, lint, and the manual checks below.

- [ ] **Step 1: Create the file**

```tsx
"use client";

import Script from "next/script";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { QrCode } from "lucide-react";

import { haptic, openExternal } from "../_lib/telegram";
import {
  OpenAbaCheckout,
  checkoutBridgeUrl,
  usesInAppCheckout,
} from "./aba-checkout";
import { useTelegram } from "./telegram-provider";

/**
 * ABA PayWay's own checkout popup, inside the Mini App — the pattern
 * lt-marketplace-revamp uses (components/Evaluer/Page/Payment/index.vue), on
 * Telegram Desktop/Web only (see usesInAppCheckout for why not phones).
 *
 * How the plugin works, as read from its source (2026-09-24):
 *  - checkout2-0.js is a loader. It injects checkout.prod.js after a 1 s
 *    setTimeout, and that declares `const AbaPayway = new AbaPay()` at the top
 *    level of a classic script: a global binding that is NOT a property of
 *    `window`. It is read by bare name below, guarded by `typeof`.
 *  - `AbaPayway.checkout()` builds its own modal and iframe
 *    (`name="aba_webservice"`) and submits `#aba_merchant_request` into it.
 *    The page only has to provide that form. None of it uses jQuery.
 *  - The form GETs our /pay/open, which 302s to PayWay's hosted checkout —
 *    so the iframe inherits its guards (refuses a settled payment, only ever
 *    redirects to an https payway.com.kh URL) and no API has to expose the
 *    checkout URL. The transaction is created server-side, which is also why
 *    ABA's domain whitelist (Error 6) never applies: that only rejects
 *    signed fields posted from a browser.
 *  - When the customer pays or closes, ABA's page may navigate the Mini App
 *    itself to continue_success_url / cancel_url (lib/core/payments.ts);
 *    those land on /book or /bookings, which resume the payment.
 */

declare const AbaPayway:
  | { checkout?: () => void; closeCheckoutByContinueUrl?: () => void }
  | undefined;

function abaPayway() {
  return typeof AbaPayway !== "undefined" ? AbaPayway : undefined;
}

const PLUGIN_SRC = "https://checkout.payway.com.kh/plugins/checkout2-0.js";
/** How often to look for `AbaPayway` once the loader has run, and for how
 *  long before giving up (then `open` keeps using the external hand-off). */
const READY_POLL_MS = 200;
const READY_TIMEOUT_MS = 10_000;

export type AbaPopupCheckout = {
  /** True on Telegram Desktop/Web: `open` shows ABA's popup here. */
  inApp: boolean;
  /** Shows the checkout for `tranId` — the popup when `inApp` and the plugin
   *  is ready, otherwise the external hand-off (`openExternal` →
   *  /pay/open). Stable identity. */
  open: (tranId: string) => void;
  /** Removes the popup if this hook opened it. No-op otherwise. Stable
   *  identity. */
  close: () => void;
  /** The plugin script and its form. Render exactly once per page. */
  element: ReactNode;
};

export function useAbaPopupCheckout(): AbaPopupCheckout {
  const { webApp } = useTelegram();
  const inApp = usesInAppCheckout(webApp?.platform);

  const [scriptReady, setScriptReady] = useState(false);
  // Refs, not state: `open`/`close` must keep one identity for the effects
  // that list them, yet always read the latest values.
  const inAppRef = useRef(inApp);
  const pluginReadyRef = useRef(false);
  const openedRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const tranIdRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inAppRef.current = inApp;
  }, [inApp]);

  // The loader has run; AbaPayway appears ~1 s later (see above).
  useEffect(() => {
    if (!scriptReady) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (typeof abaPayway()?.checkout === "function") {
        pluginReadyRef.current = true;
        window.clearInterval(timer);
      } else if (Date.now() - startedAt > READY_TIMEOUT_MS) {
        window.clearInterval(timer);
      }
    }, READY_POLL_MS);
    return () => window.clearInterval(timer);
  }, [scriptReady]);

  const open = useCallback((tranId: string) => {
    const aba = abaPayway();
    const form = formRef.current;
    const input = tranIdRef.current;
    if (
      inAppRef.current &&
      pluginReadyRef.current &&
      typeof aba?.checkout === "function" &&
      form &&
      input
    ) {
      form.action = `${window.location.origin}/pay/open`;
      input.value = tranId;
      // checkout() appends an `is_plugin_js` input on every call; drop the
      // previous one so a reopen doesn't send it twice.
      form
        .querySelectorAll('input[name="is_plugin_js"]')
        .forEach((el) => el.remove());
      aba.checkout();
      openedRef.current = true;
      return;
    }
    // A phone, outside Telegram, or the plugin blocked/not loaded yet: the
    // hand-off that works everywhere.
    openExternal(checkoutBridgeUrl(window.location.origin, tranId));
  }, []);

  const close = useCallback(() => {
    if (!openedRef.current) return;
    openedRef.current = false;
    try {
      // NOT closeCheckout(false): despite reading like "close without
      // asking", its false branch calls location.reload(), which would wipe
      // the receipt the poll just put on screen. This one only clears the
      // plugin's own DOM on desktop.
      abaPayway()?.closeCheckoutByContinueUrl?.();
    } catch {
      // The plugin's container is already gone — nothing left to close.
    }
  }, []);

  const element = inApp ? (
    <>
      <Script
        src={PLUGIN_SRC}
        strategy="afterInteractive"
        // onReady, not onLoad: it also fires when this mounts again after a
        // client-side navigation, when the script has long since loaded.
        onReady={() => setScriptReady(true)}
      />
      <form
        ref={formRef}
        id="aba_merchant_request"
        method="GET"
        target="aba_webservice"
        hidden
      >
        <input ref={tranIdRef} type="hidden" name="tranId" defaultValue="" />
      </form>
    </>
  ) : null;

  return { inApp, open, close, element };
}

/**
 * The waiting screens' way back to the payment. Desktop/web: reopens ABA's
 * popup for the same reference. Everywhere else: the existing
 * `OpenAbaCheckout`, unchanged.
 */
export function AbaCheckoutButton({
  tranId,
  popup,
  className = "",
}: {
  tranId: string;
  popup: AbaPopupCheckout;
  className?: string;
}) {
  if (!popup.inApp) {
    return <OpenAbaCheckout tranId={tranId} className={className} />;
  }
  return (
    <button
      type="button"
      onClick={() => {
        haptic();
        popup.open(tranId);
      }}
      className={`brand-gradient-bg flex min-h-11 items-center justify-center gap-2 rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white ${className}`}
    >
      <QrCode className="h-4 w-4" />
      Show QR code
    </button>
  );
}
```

- [ ] **Step 2: Typecheck and lint**

Run: `npx tsc --noEmit -p . && pnpm lint`
Expected: no errors. (If `react-hooks/set-state-in-effect` or similar flags anything, fix the code — do not add a disable comment; nothing above sets state inside an effect body.)

- [ ] **Step 3: Run the full suite**

Run: `pnpm test`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add "app/(mini-app)/_components/aba-popup-checkout.tsx"
git commit -m "feat(mini-app): add useAbaPopupCheckout hook for ABA's in-app checkout popup"
```

- [ ] **Step 5: Manual check deferred**

The fallback path (Review Focus 2) is exercised in Task 4 Step 6 once a call site uses the hook: with `checkout.payway.com.kh` blocked in Telegram Desktop's devtools (or before the plugin is ready), Pay must still open the external browser.

---

### Task 4: Booking wizard uses the popup

**Files:**
- Modify: `app/(mini-app)/book/book-client.tsx` — imports (lines 9-15), `export function BookClient()` (line 332), after the poll effect (ends `}, [bookingCheckout]);` ~line 657), `confirmBooking` hand-off (~lines 1071-1090), Processing screen comment (~lines 1352-1366), copy (~lines 1430-1446), button (~lines 1449-1461).

**Interfaces:**
- Consumes: `useAbaPopupCheckout`, `AbaCheckoutButton`, `type AbaPopupCheckout` from `../_components/aba-popup-checkout` (Task 3).
- Produces: `BookClient` keeps its name and zero-prop signature (`app/(mini-app)/book/page.tsx` is unchanged).

- [ ] **Step 1: Imports**

Replace:

```tsx
import {
  ABA_PAYMENT_OPTION,
  OpenAbaCheckout,
  checkoutBridgeUrl,
} from "../_components/aba-checkout";
import { useClientToday } from "../_lib/use-client-today";
import { haptic, openExternal } from "../_lib/telegram";
```

with:

```tsx
import { ABA_PAYMENT_OPTION } from "../_components/aba-checkout";
import {
  AbaCheckoutButton,
  useAbaPopupCheckout,
  type AbaPopupCheckout,
} from "../_components/aba-popup-checkout";
import { useClientToday } from "../_lib/use-client-today";
import { haptic } from "../_lib/telegram";
```

- [ ] **Step 2: Wrapper that owns the hook**

The wizard returns early for many screens; the plugin's form must stay mounted across all of them. Replace the line:

```tsx
export function BookClient() {
```

with:

```tsx
/** Owns ABA's checkout popup (Telegram Desktop/Web) so its script and form
 *  stay mounted whichever screen BookWizard returns early with. */
export function BookClient() {
  const abaPopup = useAbaPopupCheckout();
  return (
    <>
      {abaPopup.element}
      <BookWizard abaPopup={abaPopup} />
    </>
  );
}

function BookWizard({ abaPopup }: { abaPopup: AbaPopupCheckout }) {
```

- [ ] **Step 3: Close the popup whenever the checkout ends**

Directly after the poll effect's closing `}, [bookingCheckout]);`, add:

```tsx
  // ABA's popup shows the QR for `bookingCheckout`. Every way that ends —
  // settled, failed, the back control, "book another" — clears it, so this
  // one effect covers them all. A no-op when the popup was never opened
  // (phones, credits-only bookings).
  const closeAbaPopup = abaPopup.close;
  useEffect(() => {
    if (!bookingCheckout) closeAbaPopup();
  }, [bookingCheckout, closeAbaPopup]);
```

- [ ] **Step 4: Hand-off in `confirmBooking`**

Replace this block (the comment starting `// Straight out of the WebView, into ABA's checkout in a real browser.` through the `openExternal(...)` call):

```tsx
        // Straight out of the WebView, into ABA's checkout in a real browser.
        // Not a navigation and not an embed: this Mini App stays loaded
        // behind the browser, so the poll above keeps running and flips this
        // screen to the receipt the moment ABA confirms — with no return trip
        // to survive. See OpenAbaCheckout in _components/aba-checkout.tsx for
        // why the hand-off cannot happen anywhere but out there.
        //
        // Attempted, not relied on. Telegram only reliably honours `openLink`
        // from a real tap, and this necessarily runs after an `await` — the
        // tranId it opens does not exist until the POST above comes back (the
        // same constraint topup-sheet.tsx's startCheckout documents, which is
        // why that one does not even try). When Telegram drops it, nothing
        // fails and nothing is lost: the Processing screen below always
        // carries the same hand-off as a button, and its copy is written to
        // read correctly whether or not the checkout opened by itself.
        openExternal(
          checkoutBridgeUrl(window.location.origin, res.payment.tranId),
        );
```

with:

```tsx
        // Telegram Desktop/Web: ABA's checkout popup, right here in the Mini
        // App — not a Telegram call, so running after the `await` is fine.
        // Phones: ABA's checkout in a real browser (see OpenAbaCheckout in
        // _components/aba-checkout.tsx for why it can't happen in here). The
        // Mini App stays loaded behind it, so the poll above keeps running
        // and flips this screen to the receipt the moment ABA confirms.
        //
        // The phone hand-off is attempted, not relied on: Telegram only
        // reliably honours `openLink` from a real tap, and this necessarily
        // runs after an `await` — the tranId does not exist until the POST
        // above comes back. When Telegram drops it, nothing is lost: the
        // Processing screen below always carries the same hand-off as a
        // button, and its copy reads correctly either way.
        abaPopup.open(res.payment.tranId);
```

- [ ] **Step 5: Processing screen — comment, copy, button**

5a. Replace the paragraph in the comment above `if (step === "payment" && (submitting || bookingCheckout)) {`:

```tsx
  // One screen for every ABA checkout now, fresh or resumed. ABA's own page
  // used to be embedded here full-page in an iframe; it is opened in a real
  // browser instead (confirmBooking above), because the checkout's
  // `abamobilebank://` hand-off cannot fire from a cross-origin subframe —
  // so what is left on our side is the waiting, which is all this screen was
  // ever for.
```

with:

```tsx
  // One screen for every ABA checkout, fresh or resumed. On phones the
  // checkout is opened in a real browser (confirmBooking above), because its
  // `abamobilebank://` hand-off cannot fire from inside Telegram's WebView or
  // a cross-origin subframe. On Telegram Desktop/Web it is ABA's popup over
  // this screen, where the customer scans the QR with their phone. Either
  // way, what is left on our side is the waiting.
```

5b. Replace the `bookingCheckout ? (...)` copy branch:

```tsx
            ) : bookingCheckout ? (
              bookingCheckout.creditApplied > 0 ? (
                <>
                  Finish paying {formatCurrency(bookingCheckout.amount)} in the
                  ABA checkout. Your{" "}
                  {formatCurrency(bookingCheckout.creditApplied)} of credits are
                  applied when it completes.
                </>
              ) : (
                <>
                  Finish paying in the ABA checkout, then come back here — this
                  screen updates by itself once ABA confirms.
                </>
              )
```

with:

```tsx
            ) : bookingCheckout ? (
              bookingCheckout.creditApplied > 0 ? (
                <>
                  {abaPopup.inApp
                    ? `Scan the QR code to pay ${formatCurrency(bookingCheckout.amount)}.`
                    : `Finish paying ${formatCurrency(bookingCheckout.amount)} in the ABA checkout.`}{" "}
                  Your {formatCurrency(bookingCheckout.creditApplied)} of
                  credits are applied when it completes.
                </>
              ) : abaPopup.inApp ? (
                <>
                  Scan the QR code with ABA Mobile or any KHQR banking app —
                  this screen updates by itself once ABA confirms.
                </>
              ) : (
                <>
                  Finish paying in the ABA checkout, then come back here — this
                  screen updates by itself once ABA confirms.
                </>
              )
```

5c. Replace the button and the start of its comment:

```tsx
        {/* Load-bearing, not a convenience. The checkout is a browser tab
         *  now rather than an embed, so it can be closed, lost behind
```

with:

```tsx
        {/* Load-bearing, not a convenience. Desktop/web: reopens ABA's popup
         *  after the customer closed it. Phones: the checkout is a browser
         *  tab rather than an embed, so it can be closed, lost behind
```

and:

```tsx
          <OpenAbaCheckout
            tranId={bookingCheckout.tranId}
            className="mt-6 w-full max-w-xs"
          />
```

with:

```tsx
          <AbaCheckoutButton
            tranId={bookingCheckout.tranId}
            popup={abaPopup}
            className="mt-6 w-full max-w-xs"
          />
```

- [ ] **Step 6: Verify**

Run: `npx tsc --noEmit -p . && pnpm lint && pnpm test`
Expected: all pass; `grep -n "openExternal\|checkoutBridgeUrl\|OpenAbaCheckout" "app/(mini-app)/book/book-client.tsx"` prints only comment lines.

Manual (Telegram Desktop, sandbox, `pnpm dev` behind ngrok with the bot's Mini App URL pointed at it; redirect cases on the DigitalOcean deploy — see spec Risks):
- Book with a bank remainder → ABA popup opens over "CONFIRMING YOUR PAYMENT" with the desktop copy; scan and pay → popup disappears, receipt shows, **no page reload** (Review Focus 1).
- Close the popup (✕) → "Show QR code" reopens it.
- In devtools block `checkout.payway.com.kh`, reload, book → Pay opens the external browser instead (Review Focus 2).

- [ ] **Step 7: Commit**

```bash
git add "app/(mini-app)/book/book-client.tsx"
git commit -m "feat(book): open ABA checkout popup in-app on Telegram Desktop/Web"
```

---

### Task 5: Top-up uses the popup

**Files:**
- Modify: `app/(mini-app)/_components/balance-card.tsx`
- Modify: `app/(mini-app)/_components/topup-sheet.tsx` (imports lines 8-9, props lines 95-106, `startCheckout` lines ~157-172)
- Modify: `app/(mini-app)/_components/topup-confirming.tsx` (import line 9, props, effects, copy, button)

**Interfaces:**
- Consumes: `useAbaPopupCheckout`, `AbaCheckoutButton`, `type AbaPopupCheckout` (Task 3).
- Produces: `TopUpSheet` and `TopUpConfirming` each take a new required prop `abaPopup: AbaPopupCheckout`. `BalanceCard`'s own props are unchanged.

- [ ] **Step 1: `balance-card.tsx` owns the hook**

Add the import after the `TopUpConfirming` import:

```tsx
import { useAbaPopupCheckout } from "./aba-popup-checkout";
```

Replace the component doc comment's last paragraph:

```tsx
 *  Owns the top-up in two halves, because the payment itself happens outside
 *  the Mini App now: the sheet picks a package and hands off to ABA PayWay's
 *  checkout, and `TopUpConfirming` below the card carries the wait — on the
 *  page rather than in an overlay, so it is still there after the round trip
 *  through a browser. */
```

with:

```tsx
 *  Owns the top-up in two halves: the sheet picks a package and hands off to
 *  ABA PayWay's checkout — a browser on phones, ABA's popup on Telegram
 *  Desktop/Web — and `TopUpConfirming` below the card carries the wait, on
 *  the page rather than in an overlay, so it is still there after a round
 *  trip through a browser. The popup lives here, not in the sheet, because
 *  the sheet closes the moment the checkout starts. */
```

In the body, after `const { mutate } = useSWRConfig();` add:

```tsx
  const abaPopup = useAbaPopupCheckout();
```

Replace the JSX from `<TopUpSheet …/>` through the end of `<TopUpConfirming …/>`:

```tsx
      <TopUpSheet open={open} onClose={handleClose} onStarted={setCheckout} />

      <TopUpConfirming
        checkout={checkout}
        onDismiss={handleDismiss}
        // The balance shown above came from /api/customer/me — revalidate
        // that key so the hero number reflects the credits that just landed.
        onSettled={handleSettled}
      />
```

with:

```tsx
      {abaPopup.element}

      <TopUpSheet
        open={open}
        onClose={handleClose}
        onStarted={setCheckout}
        abaPopup={abaPopup}
      />

      <TopUpConfirming
        checkout={checkout}
        onDismiss={handleDismiss}
        // The balance shown above came from /api/customer/me — revalidate
        // that key so the hero number reflects the credits that just landed.
        onSettled={handleSettled}
        abaPopup={abaPopup}
      />
```

- [ ] **Step 2: `topup-sheet.tsx` imports and props**

Replace:

```tsx
import { haptic, openExternal } from "../_lib/telegram";
import { ABA_PAYMENT_OPTION, checkoutBridgeUrl } from "./aba-checkout";
```

with:

```tsx
import { haptic } from "../_lib/telegram";
import { ABA_PAYMENT_OPTION } from "./aba-checkout";
import type { AbaPopupCheckout } from "./aba-popup-checkout";
```

Replace the props block:

```tsx
export function TopUpSheet({
  open,
  onClose,
  onStarted,
}: {
  open: boolean;
  onClose: () => void;
  /** Hands the just-created payment to whoever renders the confirming
   *  state. Called before `onClose`, so the wait is already on screen by the
   *  time the sheet is gone. */
  onStarted: (checkout: TopUpCheckout) => void;
}) {
```

with:

```tsx
export function TopUpSheet({
  open,
  onClose,
  onStarted,
  abaPopup,
}: {
  open: boolean;
  onClose: () => void;
  /** Hands the just-created payment to whoever renders the confirming
   *  state. Called before `onClose`, so the wait is already on screen by the
   *  time the sheet is gone. */
  onStarted: (checkout: TopUpCheckout) => void;
  /** Owned by BalanceCard, which outlives this sheet. */
  abaPopup: AbaPopupCheckout;
}) {
```

- [ ] **Step 3: `topup-sheet.tsx` hand-off**

In `startCheckout`, replace the comment starting `// Straight out of the WebView and into ABA's checkout in a real` through `openExternal(checkoutBridgeUrl(window.location.origin, result.tranId));` with:

```tsx
      // Telegram Desktop/Web: ABA's checkout popup inside the Mini App.
      // Phones: ABA's checkout in a real browser; this Mini App stays loaded
      // behind it, so TopUpConfirming's poll keeps running and settles the
      // balance the moment ABA confirms.
      //
      // The phone hand-off is attempted, not relied on: Telegram only
      // reliably honours `openLink` from a real tap, and this necessarily
      // runs after an `await` (the tranId doesn't exist until the POST above
      // returns). When Telegram drops it, nothing is lost: the confirming
      // card always carries the same hand-off as a button.
      abaPopup.open(result.tranId);
```

Also update the `CheckoutResponse` doc comment's last sentence `Only the reference travels on, to \`/pay/open\`.` → `Only the reference travels on, to \`/pay/open\` — in a browser or inside ABA's popup.`

- [ ] **Step 4: `topup-confirming.tsx` imports and props**

Replace `import { OpenAbaCheckout } from "./aba-checkout";` with:

```tsx
import {
  AbaCheckoutButton,
  type AbaPopupCheckout,
} from "./aba-popup-checkout";
```

Replace the props:

```tsx
export function TopUpConfirming({
  checkout,
  onDismiss,
  onSettled,
}: {
  checkout: TopUpCheckout | null;
  onDismiss: () => void;
  onSettled: () => void;
}) {
```

with:

```tsx
export function TopUpConfirming({
  checkout,
  onDismiss,
  onSettled,
  abaPopup,
}: {
  checkout: TopUpCheckout | null;
  onDismiss: () => void;
  onSettled: () => void;
  /** Owned by BalanceCard; the same popup TopUpSheet opened. */
  abaPopup: AbaPopupCheckout;
}) {
```

- [ ] **Step 5: `topup-confirming.tsx` close on end**

Directly after the poll effect's closing `}, [active, onDismiss, onSettled]);`, add:

```tsx
  // ABA's popup shows the QR for `active`. Settled, failed, or dismissed, it
  // clears — and the QR is stale. A no-op when the popup was never opened.
  const closeAbaPopup = abaPopup.close;
  useEffect(() => {
    if (!active) closeAbaPopup();
  }, [active, closeAbaPopup]);
```

- [ ] **Step 6: `topup-confirming.tsx` copy and button**

Replace the last copy branch:

```tsx
        ) : (
          <>
            Finish paying {formatCurrency(active.amount)} in the ABA checkout,
            then come back here — this updates by itself once ABA confirms.
          </>
        )}
```

with:

```tsx
        ) : abaPopup.inApp ? (
          <>
            Scan the QR code to pay {formatCurrency(active.amount)} with ABA
            Mobile or any KHQR banking app — this updates by itself once ABA
            confirms.
          </>
        ) : (
          <>
            Finish paying {formatCurrency(active.amount)} in the ABA checkout,
            then come back here — this updates by itself once ABA confirms.
          </>
        )}
```

Replace the button comment's first sentence `Load-bearing, not a convenience. The checkout is a browser tab, so it` with `Load-bearing, not a convenience. Desktop/web: reopens ABA's popup after the customer closed it. Phones: the checkout is a browser tab, so it`, and replace:

```tsx
      <OpenAbaCheckout tranId={active.tranId} className="mt-4 w-full" />
```

with:

```tsx
      <AbaCheckoutButton
        tranId={active.tranId}
        popup={abaPopup}
        className="mt-4 w-full"
      />
```

- [ ] **Step 7: Verify**

Run: `npx tsc --noEmit -p . && pnpm lint && pnpm test`
Expected: all pass.

Manual (Telegram Desktop, sandbox):
- My Bookings → Top up → pick a package → ABA popup opens, sheet closes, confirming card shows the desktop copy; pay → popup disappears, toast + new balance, **no reload** (Review Focus 1).
- Dismiss the confirming card while the popup is open → popup disappears.
- Open `/book`, then navigate client-side to My Bookings and top up → popup still opens (Review Focus 4).

- [ ] **Step 8: Commit**

```bash
git add "app/(mini-app)/_components/balance-card.tsx" "app/(mini-app)/_components/topup-sheet.tsx" "app/(mini-app)/_components/topup-confirming.tsx"
git commit -m "feat(topup): open ABA checkout popup in-app on Telegram Desktop/Web"
```

---

### Task 6: Remove the spike, refresh comments, full verification

**Files:**
- Delete: `app/(mini-app)/spike-aba-popup/`, `app/api/spike/`
- Modify: `app/(mini-app)/_components/aba-checkout.tsx` (module comment lines 8-17, `OpenAbaCheckout` doc lines 45-64)

- [ ] **Step 1: Delete the spike**

```bash
rm -rf "app/(mini-app)/spike-aba-popup" app/api/spike
grep -rn "SPIKE_ABA_POPUP\|spike-aba-popup\|api/spike" app lib .env* 2>/dev/null
```

Expected: the grep prints nothing. (The spike folders were never committed, so there is nothing to `git rm`.)

- [ ] **Step 2: Refresh `aba-checkout.tsx` comments**

Replace the module comment's second paragraph:

```tsx
 * No KHQR of ours any more: the top-up used to draw one from ABA's
 * `qr_string` and wait on it in a sheet, and now both flows hand the
 * customer to PayWay's checkout page instead, where the QR is ABA's to
 * draw and desktop customers scan it there.
```

with:

```tsx
 * No KHQR of ours: both flows hand the customer to PayWay's checkout page,
 * where the QR is ABA's to draw — in a real browser on phones, and inside
 * ABA's own popup on Telegram Desktop/Web (aba-popup-checkout.tsx), where
 * the customer scans it with their phone.
```

In the `OpenAbaCheckout` doc comment, replace its first line `The hand-off to ABA's checkout page.` with:

```tsx
 * The hand-off to ABA's checkout page on phones (and any client
 * `usesInAppCheckout` doesn't recognise). Telegram Desktop/Web gets ABA's
 * popup instead — see aba-popup-checkout.tsx.
```

- [ ] **Step 3: Full verification**

Run: `npx tsc --noEmit -p . && pnpm lint && pnpm test`
Expected: all pass. Paste the vitest summary line into the task report.

- [ ] **Step 4: Commit**

```bash
git add "app/(mini-app)/_components/aba-checkout.tsx"
git commit -m "docs(mini-app): describe the desktop popup / phone hand-off split in aba-checkout"
```

- [ ] **Step 5: Manual regression and edge checks (record results in the task report)**

iPhone and Android (Telegram), sandbox:
- Book with a bank remainder and top up → both still open the external browser exactly as before; the waiting screens show "Pay with ABA" and the old copy.
- In the Mini App, confirm no request to `checkout.payway.com.kh` (Safari Web Inspector / chrome://inspect, or simply: no ABA sheet ever appears) (Review Focus 3).

Telegram Desktop, sandbox:
- Tap ABA's ✕ in the popup: record whether a confirm dialog appears and whether the popup closes. If `confirm()` is suppressed and the popup cannot be closed, record it — the fix (our own close control) is a follow-up, not part of this plan (Review Focus 5).
- Wait > 3 minutes on the waiting screen, tap "Show QR code": record what ABA shows. The poll must keep running and the back/dismiss control must still work (Review Focus 5).
- On the DigitalOcean deploy: pay and let ABA's page redirect first (if it does) → booking lands on `/book?tranId=…` with the receipt/processing screen; top-up lands on `/bookings` with the confirming card.
