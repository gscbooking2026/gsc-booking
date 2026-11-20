-- Home banners (2026-11-20): photos the Mini App Home hero rotates, managed in
-- Settings › Banners. Files live in the public Supabase Storage bucket
-- `banners`; `image` holds { name, url } only.
CREATE TABLE "home_banners" (
    "id" BIGSERIAL NOT NULL,
    "uuid" UUID NOT NULL,
    "image" JSONB NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "home_banners_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "home_banners_uuid_key" ON "home_banners"("uuid");
