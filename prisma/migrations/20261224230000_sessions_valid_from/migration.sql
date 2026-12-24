-- Inloggningar äldre än detta gäller inte längre (sätts vid lösenordsåterställning). Nullbar ⇒ ingen omskrivning av tabellen.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "sessionsValidFrom" TIMESTAMP(3);
