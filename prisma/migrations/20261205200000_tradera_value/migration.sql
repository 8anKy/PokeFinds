-- Tradera-värdet i samlingen (2026-12-05). Idempotent.
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "settledTraderaOre" INTEGER;
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "settledTraderaSales" INTEGER;

CREATE TABLE IF NOT EXISTS "TraderaValueSnapshot" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "valueOre" INTEGER NOT NULL,
    "sales" INTEGER NOT NULL,
    CONSTRAINT "TraderaValueSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "TraderaValueSnapshot_productId_date_key" ON "TraderaValueSnapshot"("productId", "date");

DO $$ BEGIN
  ALTER TABLE "TraderaValueSnapshot" ADD CONSTRAINT "TraderaValueSnapshot_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
