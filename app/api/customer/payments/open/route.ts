import { NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import {
  listOpenBookingPaymentForCustomer,
  listOpenTopupForCustomer,
  promisedCredit,
} from "@/lib/core/payments";

/**
 * "Do I have a top-up still waiting to settle?" — the resume hook the Mini
 * App calls on mount so a `tranId` isn't lost the moment the component that
 * held it (`topup-sheet.tsx`'s `useState<Checkout | null>`) unmounts or
 * remounts clean.
 *
 * That loss is the normal case, not an edge case: the mobile checkout path
 * hands off to ABA's hosted checkout page via Telegram's `openLink`
 * (`_components/aba-checkout.tsx`), which takes the customer out of the Mini
 * App entirely. When the customer returns
 * to Telegram, the Mini App may well have been reloaded or reclaimed, and
 * with it the only place that ever held the tranId. Without this endpoint,
 * nothing would ever poll that payment again — the push-back webhook would
 * be the sole remaining path, and its hash order is still unverified against
 * real ABA traffic (see `PUSH_BACK_HASH_ORDER` in
 * app/api/payments/aba/callback/route.ts).
 *
 * A static segment ("open") alongside the dynamic `[tranId]` route at the
 * same level resolves fine in Next.js — static segments are matched before
 * dynamic ones, the same way `/users/me` coexists with `/users/[id]`
 * elsewhere. Confirmed in this build's route manifest.
 */
export async function GET() {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const customerId = BigInt(session.customerId);
  const [payment, bookingPayment] = await Promise.all([
    listOpenTopupForCustomer(customerId),
    listOpenBookingPaymentForCustomer(customerId),
  ]);

  // Task 8: a resumed booking payment needs to know whether the booking it
  // belongs to actually split its total between credits and the bank — the
  // confirming screen's reassurance copy and the eventual receipt both
  // depend on it, and both would otherwise understate what the customer
  // paid (silently dropping the credit half entirely).
  //
  // The credit half the checkout promised, from the payment's own snapshot —
  // the same figure settlePayment debits when the bank half lands. 0 for a
  // pure-ABA payment.
  const creditApplied = bookingPayment ? promisedCredit(bookingPayment) : 0;

  return NextResponse.json({
    payment: payment
      ? {
          tranId: payment.tranId,
          amount: Number(payment.amount),
          credits: payment.creditsGranted != null ? Number(payment.creditsGranted) : null,
          // The confirming screen closes itself when the QR lapses.
          expiresAt: payment.expiresAt,
        }
      : null,
    // Phase 2: the booking counterpart of `payment` above — enough for the
    // client to resume an ABA checkout for a held court (tranId, amount) and
    // to identify which booking it belongs to (bookingId/bookingNo).
    bookingPayment: bookingPayment
      ? {
          tranId: bookingPayment.tranId,
          amount: Number(bookingPayment.amount),
          bookingId: bookingPayment.bookingId != null ? bookingPayment.bookingId.toString() : null,
          bookingNo: bookingPayment.booking?.no ?? null,
          creditApplied,
          // So the client can drop the resume prompt once the checkout it
          // offers has closed. `listOpenBookingPaymentForCustomer` already
          // refuses to return anything past its expiry, so this is never
          // stale at the moment it is sent — but the prompt it feeds sits on
          // the wizard for as long as the customer stays there, and with a
          // lifetime measured in minutes it can easily go stale in place.
          // Null passes through as null (the column is nullable): an absent
          // expiry is not a fabricated one, and the client keeps showing an
          // offer the server already vouched for by returning the row.
          expiresAt: bookingPayment.expiresAt?.toISOString() ?? null,
        }
      : null,
  });
}
