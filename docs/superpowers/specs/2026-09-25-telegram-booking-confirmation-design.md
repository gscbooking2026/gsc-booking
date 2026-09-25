# Telegram Booking Confirmation Message — Design

**Date:** 2026-09-25
**Status:** Approved in chat, awaiting written-spec review

## Goal

When a customer's **Mini App** booking is paid and confirmed, the bot sends
them a confirmation ("invoice") message in Telegram, in the template the
client already uses (screenshot, 2026-09-25).

## Scope

In:
- Mini App bookings confirmed by credits only, by ABA PayWay, or by a credit +
  ABA split.

Out:
- Staff walk-in bookings (`booking.createdById != null`).
- The "credited instead of booked" outcome of `settlePayment` (hold lapsed or
  balance spent) — no booking was confirmed, so no confirmation is sent.
- Top-ups, cancellations, reminders.
- Retries / an outbox table (see Approach).

## Approach

**Best-effort send right after the confirmation commits.** A failed send is
logged and never affects the booking or the payment. Chosen over an outbox
table + background sender (needs a migration and a scheduler the app doesn't
have) and over un-awaited fire-and-forget (errors vanish, untestable).

Accepted risk: a process crash between commit and send, or a Telegram outage,
loses that one message. The booking itself is unaffected and visible in
My Bookings.

## Message

Sent with `parse_mode: "HTML"`; every value from the database is HTML-escaped.

```
🚨 <b>NEW BOOKING CONFIRMED!</b>

📋 <b>Booking Details:</b>
🆔 Booking ID: {booking.no}
👤 Customer: {customer.name}
📱 Telegram: {@customer.username, else customer.telegramId}

🥎 Sport: {court.courtType.name}
📅 Date: {first slot date, "September 26, 2026"}
⏰ Time: {first slot start, 12h "9:00 AM"}
🏟 Court: {court.code}
⏱ Duration: {slots × 30 min in hours, "3 hour(s)" / "1.5 hour(s)"}
💰 Price: {formatCurrency(booking.total)}
💳 Payment: {credits | khqr | credits + khqr}
📊 Status: {booking.status}

✅ <i>{footer}</i>
```

Payment and footer:

| How it was paid | Payment | Footer |
|---|---|---|
| Credits only | `credits` | Booking confirmed with GSC Credits |
| ABA only | `khqr` | Booking confirmed with ABA PayWay |
| Credit + ABA split (confirmed `credits` + `khqr` allocations) | `credits + khqr` | Booking confirmed with GSC Credits + ABA PayWay |

Date and time come from `bookingSlots` (`slotDate` / `hour`), which store the
venue's wall clock (Asia/Phnom_Penh) — formatted directly, never through the
server's locale or timezone.

## Components

1. **`lib/telegram/bot.ts`** — `sendTelegramMessage(chatId, html)`:
   POST `https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/sendMessage` with
   `{ chat_id, text, parse_mode: "HTML" }`, 5 s timeout. Returns
   `{ ok: true } | { ok: false, error }`; never throws. Missing token → `ok:
   false`.
2. **`lib/core/booking-notice.ts`**
   - `formatBookingConfirmation(booking)` — pure; builds the message above.
   - `notifyBookingConfirmed(bookingId)` — loads the booking with customer,
     court (+ court type), slots and allocations; returns without sending
     when the booking was created by staff, isn't `confirmed`, or the
     customer has no `telegramId`; sends; logs any failure. Never throws.

## Hook points (each confirmation sends exactly once)

1. **Credits covered everything** — `POST /api/customer/bookings`, after
   `createCustomerBooking` returns with `bankDue === 0` (booking already
   confirmed and committed). One request, so no race.
2. **ABA / split** — inside `settlePayment` (`lib/core/payments.ts`), after
   its transaction commits, only when that call **won the claim** and
   confirmed a booking: `settled === true && settledAs === "booking"`. Both
   callers (the poll and the ABA push-back) go through it. Gating on
   `settledAs` alone would resend: the losing caller and every later poll
   also report `"booking"` via the already-settled path.

The notify call is awaited but cannot throw, so neither route's response or
status changes.

## Testing

- `formatBookingConfirmation`: every field; the three payment/footer cases;
  username vs id; 30-minute durations; HTML escaping of a name with `<&>`.
- `sendTelegramMessage` (fetch stubbed): request shape; non-OK / network
  error / timeout → `ok: false`, no throw; missing token.
- `notifyBookingConfirmed` (prisma + sender mocked): sends to
  `customer.telegramId`; skips staff walk-ins, non-confirmed, no telegramId;
  a failed send doesn't throw.
- `settlePayment`: notifies on a winning booking confirmation; not on
  already-settled, not on `settledAs: "credit"`, not on top-ups.
- Customer bookings route: notifies when `bankDue === 0`, not when an ABA
  checkout is still due.

## Risks

- The bot can only message users who have a chat with it. Mini App users
  launched from the bot normally do; otherwise Telegram answers 403 and it is
  logged.
- `court.courtType.name` is the "Sport" label; a court offering several games
  still shows its type (e.g. "Badminton-L").
