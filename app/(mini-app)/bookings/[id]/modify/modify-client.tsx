"use client";

import { useEffect, useRef, useState } from "react";
import { isEqual } from "lodash-es";
import { useParams, useRouter } from "next/navigation";
import useSWR, { mutate as globalMutate } from "swr";
import { toast } from "sonner";
import { ScreenHeader } from "../../../_components/screen-header";
import { SummaryRow } from "../../../_components/summary-row";
import { CustomerNoteField } from "../../../_components/customer-note-field";
import {
  PaymentMethodCard,
  RadioDot,
} from "../../../_components/payment-method-card";
import { CourtTypeIcon } from "../../../_components/court-type-icon";
import { AddOnsList, type AddOnPicks } from "../../../_components/add-ons-list";
import {
  isAbaDeeplink,
  openAbaApp,
  paymentOptionFor,
} from "../../../_components/aba-checkout";
import { AbaHandoff } from "../../../_components/aba-handoff";
import {
  useAbaPopupCheckout,
  type AbaPopupCheckout,
} from "../../../_components/aba-popup-checkout";
import {
  CourtListSkeleton,
  CourtTypeSkeleton,
  DateStripSkeleton,
  TimeGridSkeleton,
} from "../../../book/book-skeletons";
import { ChangePriceSkeleton, ModifyStepSkeleton } from "./modify-skeletons";
import { useI18n } from "../../../_i18n/provider";
import { translateNow } from "../../../_i18n/store";
import {
  messageFromError,
  messageText,
  type UiMessage,
} from "../../../_i18n/ui-message";
import { formatDuration, formatDurationHours, formatShortDate, weekdayShort } from "../../../_i18n/dates";
import { useClientToday } from "../../../_lib/use-client-today";
import { useActiveBookingRedirect } from "../../../_lib/use-active-booking";
import { haptic } from "../../../_lib/telegram";
import {
  CustomerFetchError,
  LIVE_BOOKINGS,
  customerFetcher,
  customerPost,
  customerPostInTap,
} from "../../../_lib/api";
import {
  POLL_INTERVAL_MS,
  abandonRetryDelayMs,
  isCheckoutClosed,
  isDefinitivePollFailure,
  shouldRetryAbandon,
} from "../../../_lib/payment-poll";
import {
  initialModifySelection,
  isCreditShortError,
  mayBeReplacedError,
  isSameSession,
  keepModifyStart,
  modifyAction,
  modifyDays,
  modifyFreeStarts,
  modifyOutcome,
  withOwnSlotsFree,
  type CurrentSession,
  type ModifyQuote,
  type ModifySelection,
} from "../../../_lib/modify-booking";
import { courtSessionTotal, lowestHourlyRate } from "../../../book/multi-court";
import { formatCurrency } from "@/lib/format";
import type { PayWith } from "@/lib/core/payment-split";
import {
  SESSION_DURATIONS_MINUTES,
  floorToHour,
  halfHoursFromStart,
  hhmmTo12Hour,
  hhmmToMinutes,
  minutesToHHMM,
} from "@/lib/time";
import type {
  AvailabilityResponse,
  AvailableCourt,
  CustomerAddOn,
  CustomerBooking,
} from "../../../_lib/types";

const MIN_DURATION_MINUTES = Math.min(...SESSION_DURATIONS_MINUTES);
const MAX_DURATION_MINUTES = Math.max(...SESSION_DURATIONS_MINUTES);

/** The same steps as a new booking; Add-ons (2026-11-21) only when the
 *  branch offers some or the booking has some. */
type Step = "court" | "time" | "add-ons" | "summary";

/** A KHQR change payment in flight, while ABA's popup (desktop) or the ABA
 *  app + QR sheet (phones, AbaHandoff) is up — as book-client's
 *  `BookingCheckout`. `bookingId` is the NEW row the change becomes once
 *  paid; the old booking is untouched until then. */
type ChangeCheckout = {
  tranId: string;
  /** Phones only: ABA's app link for AbaHandoff. Null on desktop. */
  deeplink: string | null;
  /** iPhone: Pay already opened the ABA app from its tap. */
  appOpened: boolean;
  bookingId: string;
  /** When ABA's checkout stops being payable — the poll's cut-off. */
  expiresAtMs: number | null;
};

type ModifyResponse =
  | { status: "applied"; bookingId: string; due: number; refunded: number }
  | {
      status: "pending";
      bookingId: string;
      due: number;
      payment: { tranId: string; expiresAt: string; deeplink: string | null };
    };

/** Most /abandon attempts for one closed checkout (as book-client). */
const MAX_ABANDON_ATTEMPTS = 30;

/**
 * Ends a change payment whose ABA popup the customer closed, in the
 * background (as book-client's `expireClosedCheckout`): the summary is
 * theirs again at once. `/abandon` asks ABA once and, unless it was paid
 * after all, ends the attempt — the old booking was never touched. Resolves
 * to the settlement when it turns out paid, else null.
 */
async function endClosedChange(
  tranId: string,
): Promise<{ settledAs: string | null } | null> {
  for (let attempt = 0; attempt < MAX_ABANDON_ATTEMPTS; attempt++) {
    try {
      const res = await customerPost<{
        outcome: "paid" | "released" | "unchanged";
        settledAs?: string | null;
      }>(`/api/customer/payments/${tranId}/abandon`);
      return res.outcome === "paid" ? { settledAs: res.settledAs ?? null } : null;
    } catch (e) {
      if (!shouldRetryAbandon(e)) return null;
      await new Promise((r) => setTimeout(r, abandonRetryDelayMs(attempt)));
    }
  }
  return null;
}

/** Every list and balance a change can move. */
function refreshAfterChange() {
  return globalMutate(
    (key) =>
      typeof key === "string" &&
      (key.startsWith("/api/customer/bookings") ||
        key.startsWith("/api/customer/availability") ||
        key === "/api/customer/me"),
  );
}

/**
 * After a 404/409: was this booking replaced (changed elsewhere, or by a
 * payment that landed meanwhile)? Refreshes the lists and asks
 * `…/[id]/active`; the current version's id when it differs, else null.
 */
async function replacedBy(id: string): Promise<string | null> {
  try {
    await refreshAfterChange();
    const res = await customerFetcher<{ id: string }>(
      `/api/customer/bookings/${id}/active`,
    );
    return res.id !== id ? res.id : null;
  } catch {
    return null;
  }
}

/** The clock, read outside render's pure path (as book-client's nowHHMM). */
function nowMs(): number {
  return Date.now();
}

/** Wall-clock "now" in the viewer's own timezone, in minutes since midnight
 *  — the same local-time basis book-client greys out past hours with. */
function nowMinutes(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

/**
 * Change a paid Mini App booking (v2, 2026-11-12): the booking flow — court
 * type, date, time, duration, court — starting from the booking's own
 * choices, at its own branch. The server prices the change (quote) and
 * applies it as a new row with the same number; a pricier change is paid by
 * Credit or KHQR exactly as a new booking's payment step.
 */
export function ModifyClient() {
  const abaPopup = useAbaPopupCheckout();
  return (
    <>
      {abaPopup.element}
      <ModifyScreen abaPopup={abaPopup} />
    </>
  );
}

function ModifyScreen({ abaPopup }: { abaPopup: AbaPopupCheckout }) {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { t, heading, lang } = useI18n();
  const today = useClientToday();

  const { data } = useSWR<{ bookings: CustomerBooking[] }>(
    "/api/customer/bookings",
    customerFetcher,
    LIVE_BOOKINGS,
  );
  const booking = data?.bookings.find((b) => b.id === id) ?? null;
  const current: CurrentSession | null =
    booking && booking.date && booking.hours.length > 0
      ? {
          courtTypeId: booking.courtTypeId,
          date: booking.date,
          hours: booking.hours,
          courtId: booking.courtId,
        }
      : null;

  // Starts as the booking's own session; every pick overrides it.
  const [picked, setPicked] = useState<ModifySelection | null>(null);
  const selection =
    picked ?? (current ? initialModifySelection(current) : null);

  const [step, setStep] = useState<Step>("court");
  // Starts as the booking's own add-ons; every change overrides it.
  const [pickedAddOns, setPickedAddOns] = useState<AddOnPicks | null>(null);
  // Starts as the booking's own note; an edit overrides it (2026-12-15).
  const [pickedNote, setPickedNote] = useState<string | null>(null);
  const customerNote = pickedNote ?? booking?.customerNote ?? "";
  const [addOnsFooterHeight, setAddOnsFooterHeight] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const [checkout, setCheckout] = useState<ChangeCheckout | null>(null);
  // Set once the change went through: the screen is on its way to the new
  // booking's ticket (see the effect below).
  const [changedTo, setChangedTo] = useState<string | null>(null);
  // While a closed checkout's /abandon is out: if it reports "paid", the
  // change stands and the old id is retired — nothing may redirect until
  // `changedTo` says where to go.
  const [abandoning, setAbandoning] = useState(false);
  // Same pick as a new booking's payment step: ABA KHQR preselected
  // (2026-11-21); a short Credit pick stays picked and Pay shows "Not enough
  // credits balance" under it.
  const [payWith, setPayWith] = useState<PayWith | null>("khqr");
  const [creditShortShown, setCreditShortShown] = useState(false);
  const creditShortRef = useRef<HTMLParagraphElement>(null);
  // The poll's own check, run on demand — back from the ABA app.
  const checkNowRef = useRef<(() => Promise<void>) | null>(null);

  // An old id (a stale card, a Telegram link, Back after a change) opens
  // the current version's ticket, with a toast saying why. Never mid-change:
  // that change is what is retiring the id.
  const redirect = useActiveBookingRedirect(
    id,
    data?.bookings.map((b) => b.id),
    !checkout && !submitting && !abandoning && changedTo === null,
    (activeId) => `/bookings/${activeId}`,
    "modify.replaced",
  );

  /** A 404/409 that turns out to be the booking replaced meanwhile: to the
   *  new version's ticket with a toast. False when it wasn't. */
  async function goToReplacement(): Promise<boolean> {
    const newId = await replacedBy(id);
    if (newId === null) return false;
    toast.info(translateNow("modify.replaced"));
    setChangedTo(newId);
    return true;
  }

  // Each step is a full-page view, as in the booking wizard.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [step]);

  // The change went through: ABA's popup (if any) closes quietly, the lists
  // catch up, and the new booking's ticket opens — the list must hold the
  // new id before the detail screen reads it.
  const closeAbaPopup = abaPopup.close;
  useEffect(() => {
    if (changedTo === null) return;
    let cancelled = false;
    closeAbaPopup();
    void refreshAfterChange().finally(() => {
      if (!cancelled) router.replace(`/bookings/${changedTo}`);
    });
    return () => {
      cancelled = true;
    };
  }, [changedTo, closeAbaPopup, router]);

  // Every other way a checkout ends — closed, timed out, failed — closes
  // ABA's popup. A no-op when it was never opened.
  useEffect(() => {
    if (!checkout && changedTo === null) closeAbaPopup();
  }, [checkout, changedTo, closeAbaPopup]);

  // Poll the change's payment while its checkout is up — the same rules as
  // book-client: `expired` stays claimable (never a failure), and the
  // screen resolves as soon as the checkout closes.
  useEffect(() => {
    if (!checkout) return;
    let done = false;
    const finish = () => {
      done = true;
      clearInterval(timer);
    };
    // Ran out with the popup still open: back to the summary, picks kept,
    // the old booking unchanged. A payment landing later becomes credit.
    const resolveTimedOut = () => {
      finish();
      setCheckout(null);
      haptic("medium");
      toast.error(translateNow("modify.errors.timedOut"));
      setError({ key: "modify.errors.timedOut" });
      void refreshAfterChange();
    };
    const check = async () => {
      if (done) return;
      try {
        const res = await customerFetcher<{
          status: string;
          settledAs: string | null;
        }>(`/api/customer/payments/${checkout.tranId}`);
        if (done) return;
        if (res.status === "confirmed" || res.status === "failed") {
          finish();
          if (res.status === "confirmed" && res.settledAs === "credit") {
            // Paid, but the new hours were gone by then: credited instead,
            // the booking stays as it was.
            haptic("medium");
            toast.error(translateNow("modify.errors.creditedInstead"));
            setError({ key: "modify.errors.creditedInstead" });
            setCheckout(null);
            void refreshAfterChange();
          } else if (res.status === "confirmed") {
            haptic("medium");
            toast.success(translateNow("modify.changed"));
            setChangedTo(checkout.bookingId);
          } else {
            setError({ key: "book.errors.paymentFailed" });
            setCheckout(null);
          }
        } else if (
          isCheckoutClosed(res.status, checkout.expiresAtMs, Date.now())
        ) {
          resolveTimedOut();
        }
      } catch (e) {
        if (done) return;
        if (isDefinitivePollFailure(e)) {
          finish();
          setError(messageFromError(e, "book.errors.paymentFailed"));
          setCheckout(null);
          return;
        }
        // A blip or a dropped poll — keep polling, unless the checkout has
        // closed meanwhile.
        if (isCheckoutClosed(null, checkout.expiresAtMs, Date.now())) {
          resolveTimedOut();
        }
      }
    };
    const timer = setInterval(check, POLL_INTERVAL_MS);
    checkNowRef.current = check;
    return () => {
      done = true;
      clearInterval(timer);
      if (checkNowRef.current === check) checkNowRef.current = null;
    };
  }, [checkout]);

  /** The customer closed ABA's popup / QR sheet: they are not paying this
   *  change. The summary is theirs again at once, and the attempt is ended
   *  in the background through the existing /abandon. If it was paid just
   *  before closing, the change stands after all. */
  function leaveCheckout() {
    if (!checkout) return;
    haptic();
    const closed = checkout;
    // Locked before the checkout clears (same render): the redirect hook
    // stays off until /abandon answers, so a "paid" answer lands on the
    // new booking's ticket, never on its modify screen.
    setAbandoning(true);
    setCheckout(null);
    void endClosedChange(closed.tranId).then((paid) => {
      if (paid && paid.settledAs !== "credit") {
        toast.success(translateNow("modify.changed"));
        setChangedTo(closed.bookingId);
        setAbandoning(false);
        return;
      }
      setAbandoning(false);
      if (paid) {
        toast.error(translateNow("modify.errors.creditedInstead"));
        setError({ key: "modify.errors.creditedInstead" });
      }
      void refreshAfterChange();
    });
  }

  const onPopupClosed = abaPopup.onClosed;
  useEffect(
    () =>
      onPopupClosed((tranId) => {
        if (tranId === checkout?.tranId) leaveCheckout();
      }),
    // leaveCheckout is redefined each render; re-subscribing is cheap and
    // keeps the listener on the current checkout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onPopupClosed, checkout],
  );

  // The branch is locked: only this booking's branch is ever asked for.
  const branchId = booking?.branchId ?? null;
  const { data: availability } = useSWR<AvailabilityResponse>(
    selection && branchId
      ? `/api/customer/availability?date=${selection.date}&branchId=${branchId}`
      : null,
    customerFetcher,
    {
      // As on a new booking's payment step: no refresh under the summary.
      revalidateOnFocus: step !== "summary",
      revalidateOnReconnect: step !== "summary",
    },
  );

  // Add-ons (2026-11-21): what the branch offers now, plus the booking's own.
  // A booked one keeps its booked price; one no longer offered can be kept
  // or lowered, not raised (the server enforces the same).
  const { data: addOnsData } = useSWR<{ addOns: CustomerAddOn[] }>(
    branchId ? `/api/customer/add-ons?branchId=${branchId}` : null,
    customerFetcher,
  );
  const bookedAddOns = (booking?.addOns ?? []).filter((l) => l.addOnId);
  const bookedPicks: AddOnPicks = Object.fromEntries(
    bookedAddOns.map((l) => [l.addOnId!, l.quantity]),
  );
  const addOnPicks = pickedAddOns ?? bookedPicks;
  const offeredAddOns = addOnsData?.addOns ?? [];
  const modifyAddOns: CustomerAddOn[] = [
    ...offeredAddOns.map((a) => {
      const was = bookedAddOns.find((l) => l.addOnId === a.id);
      return was?.price != null
        ? { ...a, price: was.price, priceUnit: was.priceUnit ?? a.priceUnit }
        : a;
    }),
    ...bookedAddOns
      .filter((l) => !offeredAddOns.some((a) => a.id === l.addOnId))
      .map((l) => ({
        id: l.addOnId!,
        name: l.name,
        price: l.price ?? 0,
        priceUnit: l.priceUnit ?? ("booking" as const),
        imageUrl: null,
        maxQuantity: l.quantity,
      })),
  ];
  const hasAddOnsStep = modifyAddOns.length > 0;
  // The Add-ons step footer's lines, as on a new booking: price × qty, and ×
  // hours when charged per hour. Display only — the quote prices them.
  const addOnLines = modifyAddOns
    .filter((a) => addOnPicks[a.id])
    .map((a) => ({
      id: a.id,
      name: a.name,
      quantity: addOnPicks[a.id],
      amount:
        Math.round(
          a.price *
            addOnPicks[a.id] *
            (a.priceUnit === "hour" ? (selection?.duration ?? 60) / 60 : 1) *
            100,
        ) / 100,
    }));
  const sameAddOns = isEqual(addOnPicks, bookedPicks);

  const courtTypes = availability?.courtTypes ?? [];
  const courts: AvailableCourt[] =
    availability && current && selection
      ? withOwnSlotsFree(availability.courts, current, selection.date).filter(
          (c) => c.courtType.id === selection.courtTypeId,
        )
      : [];

  // Marks free on some court, and at least 2 h away (the server's rule).
  // Step 1 picks the court, step 2 the time (2026-12-05, booking's order):
  // the court no longer depends on a start time, and the starts offered are
  // the ones free on that court for the whole session — its own hours
  // counting as free.
  const selectedCourt =
    courts.find((c) => c.id === selection?.courtId) ?? null;
  const startTime = selection?.startTime ?? null;
  const duration = selection?.duration ?? 60;
  function freeStartsFor(sel: ModifySelection): Set<string> {
    if (!current || !today) return new Set();
    return modifyFreeStarts(
      courts.find((c) => c.id === sel.courtId) ?? null,
      current,
      sel.date,
      sel.duration,
      today,
      nowMinutes(),
    );
  }
  const availableMarks = selection ? freeStartsFor(selection) : new Set<string>();
  const allHourBlocks = selectedCourt
    ? [...new Set(selectedCourt.hours.map((h) => floorToHour(h.hour)))].sort()
    : [];

  const selectedBlock = startTime ? floorToHour(startTime) : null;
  const subOptions = selectedBlock
    ? [selectedBlock, minutesToHHMM(hhmmToMinutes(selectedBlock) + 30)].filter(
        (mark) => availableMarks.has(mark),
      )
    : [];
  const startOk = !!startTime && availableMarks.has(startTime);

  const canDecrease = duration - 30 >= MIN_DURATION_MINUTES;
  const canIncrease = duration + 30 <= MAX_DURATION_MINUTES;
  const lowestRate = lowestHourlyRate(courts);
  const sessionTotal =
    selectedCourt && startTime && startOk
      ? courtSessionTotal(selectedCourt, startTime, duration)
      : 0;

  const sameSession =
    current && selection && selectedCourt && startOk
      ? isSameSession(current, selection)
      : false;
  // Nothing changed: same session and same add-ons.
  const same = sameSession && sameAddOns;
  const sessionReady = !!(selection && selectedCourt && startOk && booking);
  const body =
    selection && selectedCourt && startTime && startOk && booking && !same
      ? {
          courtId: selectedCourt.id,
          date: selection.date,
          hours: halfHoursFromStart(startTime, duration),
          pricingMode: "full_court" as const,
          // Always full-court pricing, so people never change the price:
          // kept as booked, no picker (controller ruling, 2026-11-12).
          peopleCount: booking.peopleCount,
          addOns: Object.entries(addOnPicks)
            .map(([addOnId, quantity]) => ({ addOnId, quantity }))
            .sort((a, b) => a.addOnId.localeCompare(b.addOnId)),
        }
      : null;

  // Priced by the server, on the summary step: the selection can't change
  // there, so one request per visit — no debounce needed.
  const {
    data: quote,
    error: quoteError,
    mutate: requote,
  } = useSWR<ModifyQuote>(
    step === "summary" && body
      ? ["modify-quote", id, JSON.stringify(body)]
      : null,
    ([, bookingId, json]: [string, string, string]) =>
      customerPost<ModifyQuote>(
        `/api/customer/bookings/${bookingId}/modify/quote`,
        JSON.parse(json),
      ),
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
      // Replaced or changed meanwhile: off this dead screen to the current
      // version. Anything else stays in the card.
      onError: (e) => {
        if (mayBeReplacedError(e)) void goToReplacement();
      },
    },
  );
  const outcome = quote ? modifyOutcome(quote.due) : null;
  const needsPick = outcome?.kind === "pay";

  function pick(patch: Partial<ModifySelection>) {
    if (!selection) return;
    haptic();
    setError(null);
    // A new date, court or length keeps the start only while it is still
    // free for the whole session (as booking's step 1).
    const next = { ...selection, ...patch };
    setPicked({ ...next, startTime: keepModifyStart(next.startTime, freeStartsFor(next)) });
  }

  function pickHourBlock(block: string) {
    if (!availableMarks.has(block)) return;
    const halfHour = minutesToHHMM(hhmmToMinutes(block) + 30);
    const options = [block, halfHour].filter((m) => availableMarks.has(m));
    pick({ startTime: options[0] ?? null });
  }

  function pickPayWith(method: PayWith) {
    haptic();
    setPayWith(method);
    setCreditShortShown(false);
  }

  function showCreditShort() {
    haptic("medium");
    setCreditShortShown(true);
    requestAnimationFrame(() =>
      creditShortRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      }),
    );
  }

  async function confirmChange() {
    if (!body || !quote) return;
    // A short balance is caught here, on Pay, as on a new booking.
    if (needsPick && payWith === "credits" && !quote.creditCovers) {
      showCreditShort();
      return;
    }
    setSubmitting(true);
    setError(null);
    const url = `/api/customer/bookings/${id}/modify`;
    const request = {
      ...body,
      // Here, not in `body`: typing a note must not re-price the change.
      customerNote: customerNote.trim(),
      // Phones ask for ABA's app link, desktop for its popup.
      paymentOption: paymentOptionFor(abaPopup.phone),
      ...(needsPick && payWith ? { payWith } : {}),
    };
    try {
      // iPhone + KHQR: the ABA app opens from this Pay tap (see
      // customerPostInTap), as on a new booking.
      let appOpened = false;
      const res =
        abaPopup.ios && needsPick && payWith === "khqr"
          ? await customerPostInTap<ModifyResponse>(url, request, (r) => {
              if (r.status !== "pending") return;
              const link = r.payment.deeplink;
              if (!isAbaDeeplink(link)) return;
              try {
                appOpened = openAbaApp(link);
              } catch {
                // Refused — ABA's QR sheet is the way to pay.
              }
            })
          : await customerPost<ModifyResponse>(url, request);

      if (res.status === "pending") {
        const deeplink =
          abaPopup.phone && isAbaDeeplink(res.payment.deeplink)
            ? res.payment.deeplink
            : null;
        setCheckout({
          tranId: res.payment.tranId,
          deeplink,
          appOpened,
          bookingId: res.bookingId,
          expiresAtMs: new Date(res.payment.expiresAt).getTime(),
        });
        // Desktop (and a phone that got no link): ABA's popup. Phones with a
        // link: AbaHandoff below opens the app and the QR sheet.
        if (!deeplink) abaPopup.open(res.payment.tranId);
        return;
      }

      // Applied now: cheaper, the same, or paid by credit.
      haptic("medium");
      toast.success(
        res.refunded > 0
          ? translateNow("modify.changedRefund", {
              amount: formatCurrency(res.refunded),
            })
          : translateNow("modify.changed"),
      );
      setChangedTo(res.bookingId);
    } catch (e) {
      if (needsPick && payWith === "credits" && isCreditShortError(e)) {
        // The balance moved since the quote: say it under Credit, and
        // re-price so the card reads the new balance.
        showCreditShort();
        void requote();
        void globalMutate("/api/customer/me");
        return;
      }
      if (mayBeReplacedError(e) && (await goToReplacement())) return;
      if (e instanceof CustomerFetchError && e.status === 409) {
        // Taken meanwhile, or the booking changed elsewhere: say so where
        // the customer is looking, and re-read what is free.
        haptic("medium");
        toast.error(
          messageText(messageFromError(e, "modify.errors.failed"), lang, t),
        );
        void refreshAfterChange();
        // Back to the time step with the start cleared (2026-12-05), as a
        // new booking does: the customer picks a time that is free now.
        if (selection) setPicked({ ...selection, startTime: null });
        setStep("time");
      }
      setError(messageFromError(e, "modify.errors.failed"));
    } finally {
      setSubmitting(false);
    }
  }

  // Modify opens from the My Bookings card, so Back returns there.
  const back = () => router.push("/bookings");

  if (changedTo !== null || !data || redirect.pending) {
    return <ModifyStepSkeleton onBack={back} />;
  }

  if (!booking) {
    return (
      <div>
        <ScreenHeader heading={heading("modify.heading")} onBack={back} />
        <p className="card-shadow mx-5 mt-4 rounded-2xl border border-[#E1DDD3] bg-white p-4 text-[12.5px] text-[#6B685F]">
          {t("bookings.detail.notFound")}
        </p>
      </div>
    );
  }

  // The entry gate only: once the customer is choosing, a list refresh
  // (e.g. "a change is being paid" during their own checkout) never swaps
  // the screen out from under them — the server refuses on Pay instead.
  const entering = picked === null && step === "court" && !checkout;
  if (!current || !selection || (entering && booking.modifyBlock !== null)) {
    const action = modifyAction(booking, nowMs());
    return (
      <div>
        <ScreenHeader heading={heading("modify.heading")} onBack={back} />
        <p className="card-shadow mx-5 mt-4 rounded-2xl border border-[#E1DDD3] bg-white p-4 text-[12.5px] text-[#6B685F]">
          {action?.kind === "line" ? t(action.key) : t("modify.notChangeable")}
        </p>
      </div>
    );
  }

  const days = today ? modifyDays(today, current.date) : [];
  const endTime = startTime
    ? hhmmTo12Hour(minutesToHHMM(hhmmToMinutes(startTime) + duration))
    : null;
  // Step 2's eyebrow, as booking's (2026-12-05): date · duration · branch,
  // shown even before a start is picked.
  const contextLine = `${formatShortDate(selection.date, lang)} · ${formatDurationHours(duration, lang)} · ${booking.branchName}`;
  // The summary card's own when-line, as on a new booking: the card states
  // the day, start and end of the session the booking becomes.
  const whenLine = startTime
    ? `${formatShortDate(selection.date, lang)} · ${hhmmTo12Hour(startTime)}–${endTime}`
    : undefined;

  return (
    <div>
      {/* Phones, after Pay: the ABA app + QR sheet over this summary, as on
       *  a new booking. */}
      {checkout?.deeplink ? (
        <AbaHandoff
          deeplink={checkout.deeplink}
          appOpened={checkout.appOpened}
          onShowQr={() => abaPopup.open(checkout.tranId)}
          onReturned={() => checkNowRef.current?.() ?? Promise.resolve()}
        />
      ) : null}
      <ScreenHeader
        heading={
          step === "court"
            ? heading("modify.heading")
            : step === "time"
              ? heading("book.time.heading")
              : step === "add-ons"
                ? heading("book.addOnsHeading")
                : heading("modify.summaryHeading")
        }
        step={t("book.duration.step", {
          n:
            step === "court"
              ? 1
              : step === "time"
                ? 2
                : step === "add-ons" || !hasAddOnsStep
                  ? 3
                  : 4,
          total: hasAddOnsStep ? 4 : 3,
        })}
        // Step 2 only, as on a new booking: on the summary the card states
        // the court, day and time itself.
        eyebrow={step === "time" ? contextLine : undefined}
        onBack={() => {
          haptic();
          if (step === "court") back();
          else if (step === "summary")
            setStep(hasAddOnsStep ? "add-ons" : "time");
          else if (step === "add-ons") setStep("time");
          else setStep("court");
        }}
      />

      {step === "court" ? (
        <>
          <section className="px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              {t("book.court.courtType")}
            </p>
            {!availability ? (
              <CourtTypeSkeleton />
            ) : (
              // The court type can't be changed: only the booking's own
              // type is shown, and it is not a button.
              <div className="grid grid-cols-2 gap-2">
                {courtTypes
                  .filter((type) => type.id === selection.courtTypeId)
                  .map((type) => (
                    <div
                      key={type.id}
                      className="flex min-h-11 items-center gap-2.5 rounded-2xl border border-brand-blue bg-brand-blue px-3 py-2 text-left text-[12.5px] leading-tight font-bold uppercase text-white"
                    >
                      <span className="shrink-0">
                        <CourtTypeIcon name={type.name} />
                      </span>
                      <span className="min-w-0 break-words">{type.name}</span>
                    </div>
                  ))}
              </div>
            )}
          </section>

          <section className="mt-4 px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              {t("book.court.pickDate")}
            </p>
            {days.length === 0 ? <DateStripSkeleton /> : null}
            <div className="flex gap-2 overflow-x-auto pb-1">
              {days.map((day) => {
                const isActive = day === selection.date;
                return (
                  <button
                    key={day}
                    onClick={() => pick({ date: day })}
                    className={`w-14 shrink-0 transform-gpu rounded-2xl border py-2 text-center ${
                      isActive
                        ? "border-brand-blue bg-brand-blue text-white"
                        : "card-shadow border-[#E1DDD3] bg-white"
                    }`}
                  >
                    <span className="block text-[10.5px] uppercase opacity-70">
                      {weekdayShort(day)}
                    </span>
                    <span
                      className="block text-[17px]"
                      style={{ fontFamily: "var(--font-display)" }}
                    >
                      {Number(day.slice(8, 10))}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="mt-4 px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              {t("book.duration.select")}
            </p>
            <div className="card-shadow flex items-center justify-between gap-3 rounded-2xl border border-[#E1DDD3] bg-white p-2">
              <button
                type="button"
                onClick={() => pick({ duration: duration - 30 })}
                disabled={!canDecrease}
                aria-label={t("book.duration.decrease")}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#E1DDD3] bg-[#F6F4EF] text-[20px] font-bold text-[#16151F] disabled:opacity-40"
              >
                −
              </button>
              <div className="min-w-24 text-center">
                <span className="font-headline block text-[22px] leading-tight">
                  {formatDuration(duration, lang)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => pick({ duration: duration + 30 })}
                disabled={!canIncrease}
                aria-label={t("book.duration.increase")}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-blue text-[20px] font-bold text-white disabled:opacity-40"
              >
                +
              </button>
            </div>
            {lowestRate != null ? (
              <p className="mt-2 text-[11.5px] text-[#8A8598]">
                {t("book.court.durationHint", {
                  price: formatCurrency(lowestRate),
                })}
              </p>
            ) : null}
          </section>

          <section className="mt-5 px-5">
            <div className="flex items-baseline justify-between">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
                {t("book.duration.chooseCourt")}
              </p>
              <p className="text-[11.5px] font-bold text-brand-blue">
                {selectedCourt
                  ? selectedCourt.code
                  : t("book.duration.noneSelected")}
              </p>
            </div>
            {!availability ? (
              <CourtListSkeleton />
            ) : (
              // One court, as booked (2026-12-05): the same 2-column cards as
              // a new booking, with a radio dot. No time is picked yet, so
              // none is greyed for being booked — step 2 offers only times
              // free on the picked court.
              <div className="mt-2 grid grid-cols-2 gap-2">
                {courts.map((court) => {
                  const isSelected = selectedCourt?.id === court.id;
                  const rate = lowestHourlyRate([court]);
                  return (
                    <button
                      key={court.id}
                      onClick={() => pick({ courtId: court.id })}
                      aria-pressed={isSelected}
                      className={`card-shadow flex w-full items-start justify-between gap-2 rounded-2xl border bg-white p-3 text-left ${
                        isSelected
                          ? "border-brand-blue bg-[#F3F5FF]"
                          : "border-[#E1DDD3]"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-[#16151F]">
                          {court.code}
                        </p>
                        <p className="text-[11px] text-[#6B685F]">
                          {court.id === booking.courtId
                            ? t("modify.currentCourt")
                            : rate != null
                              ? t("book.court.perHour", {
                                  price: formatCurrency(rate),
                                })
                              : null}
                        </p>
                      </div>
                      <RadioDot selected={isSelected} />
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <BottomBar>
            <button
              onClick={() => {
                haptic();
                setStep("time");
              }}
              disabled={!selectedCourt}
              className="brand-gradient-bg min-h-11 w-full rounded-2xl text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              {t("book.court.continue")}
            </button>
          </BottomBar>
        </>
      ) : null}

      {step === "time" && selectedCourt ? (
        <>
          {/* The picked court — a tap goes back to step 1 to change it. */}
          <section className="flex flex-wrap gap-2 px-5">
            <button
              onClick={() => setStep("court")}
              className="card-shadow flex min-h-9 items-center gap-1.5 rounded-full border border-[#E1DDD3] bg-white px-3 text-[11.5px] font-bold text-[#16151F]"
            >
              <CourtTypeIcon name={selectedCourt.courtType.name} size={16} />
              {selectedCourt.code}
            </button>
          </section>

          <section className="mt-4 px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              {t("book.court.chooseTime")}
            </p>
            {!availability || !today ? (
              <TimeGridSkeleton />
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {allHourBlocks.map((block) => {
                  const isAvailable = availableMarks.has(block);
                  // A kept start time that isn't free on a newly picked date
                  // isn't shown as picked.
                  const isActive = selectedBlock === block && startOk;
                  return (
                    <button
                      key={block}
                      onClick={() => pickHourBlock(block)}
                      disabled={!isAvailable}
                      className={`min-h-11 rounded-2xl border text-[12.5px] font-bold ${
                        isActive
                          ? "border-brand-blue bg-brand-blue text-white"
                          : isAvailable
                            ? "card-shadow border-[#E1DDD3] bg-white text-[#16151F]"
                            : "border-[#E1DDD3] bg-white text-[#C9C6BD]"
                      }`}
                    >
                      {hhmmTo12Hour(block)}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {subOptions.length > 1 ? (
            <section className="mt-4 px-5">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
                {t("book.court.startTime")}
              </p>
              <div className="flex gap-2">
                {subOptions.map((mark) => (
                  <button
                    key={mark}
                    onClick={() => pick({ startTime: mark })}
                    className={`min-h-11 flex-1 rounded-2xl border text-[12.5px] font-bold ${
                      startTime === mark
                        ? "border-brand-blue bg-brand-blue text-white"
                        : "card-shadow border-[#E1DDD3] bg-white text-[#16151F]"
                    }`}
                  >
                    {hhmmTo12Hour(mark)}
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          <section className="mt-3 px-5">
            {availability && today && availableMarks.size === 0 ? (
              <p className="text-[12.5px] text-[#6B685F]">
                {t("book.time.noneFreeOne")}
              </p>
            ) : (
              <p className="text-[11.5px] text-[#8A8598]">
                {t("book.time.allCourtsHint", {
                  duration: formatDuration(duration, lang),
                })}
              </p>
            )}
            {startOk && startTime && endTime ? (
              <p className="mt-2 text-[12.5px] font-bold text-[#16151F]">
                {t("book.time.endsOne", {
                  start: hhmmTo12Hour(startTime),
                  end: endTime,
                  amount: formatCurrency(sessionTotal),
                })}
              </p>
            ) : null}
            {/* With an Add-ons step the same session can go on: changing
             *  only the add-ons is a change (2026-11-21). */}
            {same && !hasAddOnsStep ? (
              <p className="mt-3 text-[11.5px] text-[#6B685F]">
                {t("modify.sameSession")}
              </p>
            ) : null}
          </section>

          <BottomBar>
            <button
              onClick={() => {
                haptic();
                setStep(hasAddOnsStep ? "add-ons" : "summary");
              }}
              // Waits for the add-on list, so the step isn't skipped by a
              // tap before it arrives.
              disabled={
                !startOk ||
                !addOnsData ||
                (hasAddOnsStep ? !sessionReady : !body)
              }
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              {hasAddOnsStep
                ? t("book.court.continue")
                : t("modify.continueToSummary")}
            </button>
          </BottomBar>
        </>
      ) : null}

      {/* Add-ons step (2026-11-21): starts with the booking's own add-ons
       *  picked; the customer adds, removes or changes quantities. */}
      {step === "add-ons" ? (
        <>
          <section className="px-5">
            <AddOnsList
              addOns={modifyAddOns}
              picks={addOnPicks}
              onChange={(picks) => {
                setError(null);
                setPickedAddOns(picks);
              }}
            />
            {same ? (
              <p className="mt-3 text-[11.5px] text-[#6B685F]">
                {t("modify.sameSessionAddOns")}
              </p>
            ) : null}
          </section>

          {/* Reserves the space the fixed footer below occupies. */}
          <div style={{ height: addOnsFooterHeight + 16 }} />

          {/* The footer repeats the new session, then each picked add-on —
           *  the same rows as a new booking's Add-ons step. */}
          <div
            ref={(el) => {
              if (!el) return;
              const observer = new ResizeObserver(() =>
                setAddOnsFooterHeight(el.offsetHeight),
              );
              observer.observe(el);
              return () => observer.disconnect();
            }}
            className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm"
          >
            <div className="mb-3 space-y-1.5">
              <SummaryRow
                label={t("book.summary.branch")}
                value={booking.branchName}
              />
              {whenLine ? (
                <SummaryRow
                  label={t("book.summary.dateTime")}
                  value={whenLine}
                />
              ) : null}
              {whenLine ? (
                <SummaryRow
                  label={t("book.summary.duration")}
                  value={formatDurationHours(duration, lang)}
                />
              ) : null}
              {selectedCourt ? (
                <SummaryRow
                  label={selectedCourt.code}
                  value={formatCurrency(sessionTotal)}
                />
              ) : null}
              {addOnLines.map((line) => (
                <SummaryRow
                  key={line.id}
                  label={t("book.addOns.summaryLine", {
                    name: line.name,
                    qty: line.quantity,
                  })}
                  value={formatCurrency(line.amount)}
                />
              ))}
            </div>
            <button
              onClick={() => {
                haptic();
                setStep("summary");
              }}
              disabled={!body}
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              {t("modify.continueToSummary")}
            </button>
          </div>
        </>
      ) : null}

      {step === "summary" ? (
        <>
          {/* Pay with first, as on a new booking's payment step — only when
           *  there is something to pay. The card brings its own top margin,
           *  cancelled here since it opens the screen. */}
          {quote && needsPick ? (
            <div className="-mt-5">
              <PaymentMethodCard
                payWith={payWith}
                onPick={pickPayWith}
                creditBalance={quote.creditBalance}
                showShort={creditShortShown && !quote.creditCovers}
                shortRef={creditShortRef}
              />
            </div>
          ) : null}

          {/* Above the summary, as on a new booking (2026-12-15). Saved with
           *  the change; a note alone isn't one. */}
          <section className={`px-5 ${quote && needsPick ? "mt-5" : ""}`}>
            <CustomerNoteField value={customerNote} onChange={setPickedNote} />
          </section>

          <section className="mt-5 px-5">
            <div className="card-shadow space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
              {quote && outcome ? (
                <>
                  {/* The new session first, as on a new booking — branch,
                   *  court with its price, day and time — then one sum: the
                   *  voucher, the new total, less what was paid. The answer is
                   *  in the footer. */}
                  <SummaryRow
                    label={t("book.summary.branch")}
                    value={booking.branchName}
                  />
                  {/* Same rows as a new booking (2026-11-21): Date & time and
                   *  Duration under Branch; the court row is just the court. */}
                  {whenLine ? (
                    <SummaryRow
                      label={t("book.summary.dateTime")}
                      value={whenLine}
                    />
                  ) : null}
                  {whenLine ? (
                    <SummaryRow
                      label={t("book.summary.duration")}
                      value={formatDurationHours(duration, lang)}
                    />
                  ) : null}
                  {selectedCourt ? (
                    <SummaryRow
                      label={selectedCourt.code}
                      // quote.subTotal includes the add-ons carried over
                      // (2026-11-18); the court line is the court alone.
                      // quote.addOns has per-hour lines re-priced for the
                      // new length.
                      value={formatCurrency(
                        quote.subTotal -
                          (quote.addOns ?? []).reduce((sum, l) => sum + l.amount, 0),
                      )}
                    />
                  ) : null}
                  {(quote.addOns ?? []).map((line, i) => (
                    <SummaryRow
                      key={i}
                      label={t("book.addOns.summaryLine", { name: line.name, qty: line.quantity })}
                      value={formatCurrency(line.amount)}
                    />
                  ))}
                  {quote.promoCode ? (
                    <SummaryRow
                      label={t("book.receipt.promoWithCode", {
                        code: quote.promoCode,
                      })}
                      value={`−${formatCurrency(quote.discount)}`}
                    />
                  ) : null}
                  <SummaryRow
                    label={t("modify.summary.newTotal")}
                    value={formatCurrency(quote.newTotal)}
                  />
                  <SummaryRow
                    label={t("modify.summary.alreadyPaid")}
                    value={`−${formatCurrency(quote.oldTotal)}`}
                  />
                </>
              ) : quoteError ? (
                <p className="text-[12px] text-[#6B685F]">
                  {messageText(
                    messageFromError(quoteError, "modify.errors.quoteFailed"),
                    lang,
                    t,
                  )}
                </p>
              ) : (
                <ChangePriceSkeleton />
              )}
            </div>
          </section>

          {error ? (
            <p
              role="alert"
              className="mx-5 mt-3 rounded-2xl bg-danger-bg px-4 py-3 text-[12.5px] text-danger-text"
            >
              {messageText(error, lang, t)}
            </p>
          ) : null}

          <BottomBar tall>
            {/* The answer, always in view above the button, as on a new
             *  booking (2026-12-15; was the summary card's last row). */}
            {quote && outcome ? (
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <span className="text-[13px] font-bold text-[#16151F]">
                  {outcome.kind === "pay"
                    ? t("book.summary.total")
                    : outcome.kind === "refund"
                      ? t("modify.summary.backToCredit")
                      : t("modify.summary.nothingToPay")}
                </span>
                {outcome.kind !== "none" ? (
                  <span
                    className="text-[22px] text-brand-blue tabular-nums"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    {formatCurrency(outcome.amount)}
                  </span>
                ) : null}
              </div>
            ) : null}
            <button
              onClick={confirmChange}
              // Off until priced, while sending, while ABA's checkout is up
              // (closing it frees this at once), and — with something to
              // pay — until the customer picks how.
              disabled={
                !quote ||
                submitting ||
                !!checkout ||
                (needsPick && !payWith)
              }
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white tabular-nums disabled:opacity-50"
            >
              {submitting || checkout
                ? t("common.processing")
                : outcome?.kind === "pay"
                  ? t("modify.payAmount", {
                      amount: formatCurrency(outcome.amount),
                    })
                  : t("modify.confirm")}
            </button>
          </BottomBar>
        </>
      ) : null}
    </div>
  );
}

/** The wizard's fixed Continue/Pay bar, as in the booking flow. The spacer
 *  reserves the space the bar occupies so it never covers the last row. */
function BottomBar({
  children,
  tall = false,
}: {
  children: React.ReactNode;
  /** The summary's bar, which carries the total above its button. */
  tall?: boolean;
}) {
  return (
    <>
      <div className={tall ? "h-40" : "h-24"} />
      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
        {children}
      </div>
    </>
  );
}
