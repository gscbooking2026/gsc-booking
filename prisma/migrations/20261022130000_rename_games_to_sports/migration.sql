-- Rename games → sports (2026-10-22). The admin already calls them Sports;
-- this brings the tables, the join tables' column, and every constraint,
-- index and sequence name in line so Prisma sees no drift. Renames only —
-- no data is copied or dropped.

-- Tables
ALTER TABLE "games" RENAME TO "sports";
ALTER TABLE "court_games" RENAME TO "court_sports";
ALTER TABLE "trainer_games" RENAME TO "trainer_sports";

-- Join-table columns
ALTER TABLE "court_sports" RENAME COLUMN "game_id" TO "sport_id";
ALTER TABLE "trainer_sports" RENAME COLUMN "game_id" TO "sport_id";

-- Sequences (the id defaults follow the sequence, not its name)
ALTER SEQUENCE "games_id_seq" RENAME TO "sports_id_seq";
ALTER SEQUENCE "court_games_id_seq" RENAME TO "court_sports_id_seq";
ALTER SEQUENCE "trainer_games_id_seq" RENAME TO "trainer_sports_id_seq";

-- Primary keys (renaming the constraint renames its index too)
ALTER TABLE "sports" RENAME CONSTRAINT "games_pkey" TO "sports_pkey";
ALTER TABLE "court_sports" RENAME CONSTRAINT "court_games_pkey" TO "court_sports_pkey";
ALTER TABLE "trainer_sports" RENAME CONSTRAINT "trainer_games_pkey" TO "trainer_sports_pkey";

-- Unique indexes
ALTER INDEX "games_uuid_key" RENAME TO "sports_uuid_key";
ALTER INDEX "games_code_key" RENAME TO "sports_code_key";
ALTER INDEX "court_games_pair" RENAME TO "court_sports_pair";
ALTER INDEX "trainer_games_pair" RENAME TO "trainer_sports_pair";

-- Foreign keys
ALTER TABLE "court_sports" RENAME CONSTRAINT "court_games_court_id_fkey" TO "court_sports_court_id_fkey";
ALTER TABLE "court_sports" RENAME CONSTRAINT "court_games_game_id_fkey" TO "court_sports_sport_id_fkey";
ALTER TABLE "trainer_sports" RENAME CONSTRAINT "trainer_games_trainer_id_fkey" TO "trainer_sports_trainer_id_fkey";
ALTER TABLE "trainer_sports" RENAME CONSTRAINT "trainer_games_game_id_fkey" TO "trainer_sports_sport_id_fkey";
