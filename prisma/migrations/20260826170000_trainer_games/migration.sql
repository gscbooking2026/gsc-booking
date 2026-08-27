-- Replace the free-text trainer_skills column with a proper many-to-many
-- relationship to the existing games table, mirroring court_games.
ALTER TABLE "trainers" DROP COLUMN "trainer_skills";

-- CreateTable
CREATE TABLE "trainer_games" (
    "id" BIGSERIAL NOT NULL,
    "trainer_id" BIGINT NOT NULL,
    "game_id" BIGINT NOT NULL,
    "is_active" BOOLEAN NOT NULL,
    "created_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3),

    CONSTRAINT "trainer_games_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "trainer_games_pair" ON "trainer_games"("trainer_id", "game_id");

-- AddForeignKey
ALTER TABLE "trainer_games" ADD CONSTRAINT "trainer_games_trainer_id_fkey" FOREIGN KEY ("trainer_id") REFERENCES "trainers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trainer_games" ADD CONSTRAINT "trainer_games_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
