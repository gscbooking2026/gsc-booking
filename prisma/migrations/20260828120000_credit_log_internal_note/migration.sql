-- Why an admin moved a balance, in staff words: the reason taxonomy is a
-- fixed list, so the specifics ("comped for the flooded court on the 3rd")
-- had nowhere to go and the ledger read as unexplained.

-- AlterTable
ALTER TABLE "credit_history_logs" ADD COLUMN "internal_note" TEXT;
