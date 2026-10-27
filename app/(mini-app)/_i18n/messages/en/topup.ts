export const topup = {
  heading: { before: "Top up", accent: "credits", after: "" },
  packageGroup: "Top-up package",
  noPackages: "No top-up packages are available right now.",
  startFailed: "Could not start the payment",
  packageLabel: "{name}{badge}: get {credits} credits{save}, for {price}",
  packageBadge: ", {badge}",
  packageSave: ", save {bonus}",
  packageGet: "Get {credits} credits",
  packageSaveShort: "save {bonus}",
  confirmingHeading: { before: "Confirming", accent: "payment", after: "" },
  confirmingLabel: "Confirming payment",
  cancel: "Cancel top-up",
  cancelled: "Top-up cancelled.",
  stillConfirming:
    "This is taking longer than usual — we're still confirming with the bank. No need to do anything; this updates by itself.",
  resumed:
    "We're still confirming your payment with the bank. This updates by itself once ABA confirms.",
  scanQr:
    "Scan the QR code to pay {amount} with ABA Mobile or any KHQR banking app — this updates by itself once ABA confirms.",
  finishInAba:
    "Finish paying {amount} in the ABA checkout, then come back here — this updates by itself once ABA confirms.",
  ref: "Ref: {tranId}",
  failedHeading: { before: "Top-up", accent: "failed", after: "" },
  failed: "Your payment didn't go through.",
  expired: "The QR code has expired.",
  error: "Something went wrong. Please try again.",
  successHeading: { before: "Thank", accent: "you!", after: "" },
  added: "{amount} in credits added to your balance.",
  paid: "Paid",
  newBalance: "New balance",
} as const;
