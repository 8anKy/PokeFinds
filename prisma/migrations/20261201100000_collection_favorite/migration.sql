-- Favoritmärkning i samlingen (stjärnan). Bara visning och sortering, aldrig värde.
ALTER TABLE "CollectionItem" ADD COLUMN IF NOT EXISTS "favorite" BOOLEAN NOT NULL DEFAULT false;
