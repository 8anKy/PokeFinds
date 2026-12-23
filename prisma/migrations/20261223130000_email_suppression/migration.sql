-- Studsad/skräppostanmäld adress (speglar Amazon SES spärrlista). Nullbar ⇒ ingen omskrivning av tabellen.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "emailSuppressedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "emailSuppressedReason" TEXT;
