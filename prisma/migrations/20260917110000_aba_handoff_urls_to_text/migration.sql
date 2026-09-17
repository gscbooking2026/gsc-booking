-- ABA's checkout_qr_url measured 2973 characters against the sandbox (a
-- base64 blob carrying the QR payload, merchant summary and an auth token),
-- so VARCHAR(1024) refused it with P2000 and the hand-off URL was never
-- stored. Both columns are widened: they are written in a single statement,
-- so a cap on either can discard both, and neither is filtered on or indexed.
-- AlterTable
ALTER TABLE "payments" ALTER COLUMN "aba_checkout_url" TYPE TEXT;
ALTER TABLE "payments" ALTER COLUMN "aba_deeplink" TYPE TEXT;
