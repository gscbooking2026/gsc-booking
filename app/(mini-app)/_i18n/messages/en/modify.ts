export const modify = {
  heading: { before: "MODIFY", accent: "BOOKING", after: "" },
  summaryHeading: { before: "CHANGE", accent: "SUMMARY", after: "" },
  button: "Modify",
  changesLeft: { one: "{count} change left", other: "{count} changes left" },
  blocked: {
    tooLate: "Changes close 2 hours before the session",
    limitReached: "Already changed 2 times",
    inProgress: "A change is being paid",
  },
  currentCourt: "Your current court",
  replaced: "This booking was changed — here's the latest version.",
  sameSession:
    "That's your current booking — change the date, time, duration or court to continue.",
  continueToSummary: "Continue to summary",
  notChangeable: "This booking can't be changed.",
  summary: {
    subtotal: "Subtotal",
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
