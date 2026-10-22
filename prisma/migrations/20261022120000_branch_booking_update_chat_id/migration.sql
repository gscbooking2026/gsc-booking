-- Per-branch Telegram chat for booking updates (2026-10-22). Null = no
-- group configured for that branch.

-- AlterTable
ALTER TABLE "branches" ADD COLUMN "booking_update_chat_id" VARCHAR(64);
