export const book = {
  durationHeading: { before: "DURATION &", accent: "COURTS", after: "" },
  addOnsHeading: { before: "SELECT", accent: "ADD-ONS", after: "" },
  summaryHeading: { before: "BOOKING", accent: "SUMMARY", after: "" },
  court: {
    step: "BOOK A COURT",
    courtType: "Court type",
    pickDate: "Pick a date",
    chooseTime: "Choose a time",
    startTime: "Start time",
    continue: "Continue",
    // Multi-court booking (2026-12-04): courts and duration first.
    chooseCourts: "Choose courts",
    courtsHint: "Tap to select one or more courts to play side by side.",
    selected: "{n} selected",
    perHour: "{price} / hour",
    fromPrice: "From {amount} · {n} courts",
    fromPriceOne: "From {amount}",
    durationHint: "{price} / hour per court. You pick the start time in the next step.",
    continueCourts: "Continue · {n} courts",
  },
  // Step 2 (2026-12-04): a time free on every picked court.
  time: {
    heading: { before: "SELECT", accent: "TIME", after: "" },
    allCourtsHint: "Times shown are free on every selected court for the full {duration} block.",
    endsOnBoth: "Starts {start}, ends {end} on both courts · {amount}",
    endsOnAll: "Starts {start}, ends {end} on all {n} courts · {amount}",
    endsOne: "Starts {start}, ends {end} · {amount}",
    noneFree: "No time is free on all {n} courts. Go back and pick fewer courts.",
    noneFreeOne: "No time is free on this court. Go back and pick another court or date.",
  },
  duration: {
    step: "STEP {n} OF {total}",
    select: "Select duration",
    decrease: "Decrease duration by 30 minutes",
    increase: "Increase duration by 30 minutes",
    endsAt: "Ends at {time} — courts below show availability for the full block.",
    chooseCourt: "Choose a court",
    noneSelected: "None selected",
    noneFit: "No courts fit that duration — try a shorter block.",
    notAvailable: "Not available",
    continueToPayment: "Continue to payment",
  },
  summary: {
    enterCode: "Enter code (optional)",
    apply: "Apply",
    remove: "Remove",
    branch: "Branch",
    dateTime: "Date & time",
    duration: "Duration",
    promoCodeWithCode: "Promo · {code}",
    total: "Total",
    paymentReceived: "Payment received — booking {no} is confirmed.",
  },
  // Add-on services (2026-11-18): their own booking step since 2026-11-20.
  addOns: {
    title: "Add-ons",
    add: "Add",
    done: "Done · {amount}",
    decrease: "Remove one {name}",
    increase: "Add one more {name}",
    line: "{name} ×{qty}",
    summaryLine: "{name} (x{qty})",
    // Per-hour add-on (2026-11-18): the hours charged follow the booking.
    lineHours: "{name} ×{qty} · {hours}h",
    perHour: "{price} / hour",
  },
  // Customer note on the summary step (2026-11-20).
  note: {
    label: "Note (optional)",
    placeholder: "Anything the staff should know",
  },
  receipt: {
    lineItem: "1x Court · {duration}",
    promo: "Promo",
    promoWithCode: "Promo · {code}",
    total: "Total",
    home: "Home",
  },
  credited: {
    heading: { before: "YOU'VE BEEN", accent: "CREDITED", after: "" },
    creditedToBalance: "Credited to your balance",
    bookAgain: "Book again",
    holdExpiredBody:
      "That hold on the court lapsed before your payment was confirmed, so we released it and credited your account instead.",
    reasonLabel: "Reason",
    holdExpiredReason: "Hold expired before payment confirmed",
    balanceSpentBody:
      "Your credits went to another booking that finished paying first, so we didn't take them for this one — and the money you paid is back in your balance as credit. This court wasn't booked.",
    yourCreditsLabel: "Your credits",
    creditsNotTaken: "Not taken — still in your balance",
    unknownBody:
      "We couldn't put this payment towards that booking, so we credited your account instead. This court wasn't booked.",
  },
  errors: {
    timedOut:
      "Payment time ran out and the court was released. If you already paid, it will arrive as credit.",
    paymentFailed: "That payment didn't go through. Try again?",
    promoFailed: "Couldn't apply that code.",
    courtTaken: "That court was just taken — go back and pick another.",
    createFailed: "Failed to create booking.",
  },
} as const;
