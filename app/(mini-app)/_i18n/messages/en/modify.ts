export const modify = {
  heading: { before: "MODIFY", accent: "BOOKING", after: "" },
  summaryHeading: { before: "CHANGE", accent: "SUMMARY", after: "" },
  button: "Modify",
  blocked: {
    tooLate: "Changes close 2 hours before the session",
    limitReached: "Changed 2 times — no more changes",
    inProgress: "A change is being paid",
  },
  currentCourt: "Your current court",
  replaced: "This booking was changed — here's the latest version.",
  sameSession:
    "That's your current booking — change the date, time, duration or court to continue.",
  // Modify with an Add-ons step (2026-11-21).
  sameSessionAddOns:
    "That's your current booking — change the time, court or add-ons to continue.",
  continueToSummary: "Continue to summary",
  notChangeable: "This booking can't be changed.",
  summary: {
    newTotal: "New total",
    alreadyPaid: "Already paid",
    backToCredit: "Back to credit",
    nothingToPay: "Nothing to pay",
  },
  payAmount: "Pay {amount}",
  confirm: "Confirm change",
  changed: "Booking changed.",
  changedRefund: "Booking changed. {amount} returned to your credit.",
  errors: {
    quoteFailed: "Couldn't price that change.",
    failed: "Couldn't change that booking.",
    timedOut:
      "Payment time ran out, so your booking wasn't changed. If you already paid, it will arrive as credit.",
    creditedInstead:
      "That time was taken before the payment finished, so your booking stays as it was and the payment was added to your credit.",
  },
} as const;
