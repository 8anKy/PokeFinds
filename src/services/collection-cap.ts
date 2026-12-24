/**
 * Taket för antal poster per konto. Utan det kunde ett gratiskonto skapa hundratusentals rader
 * (varje nytt inköpspris blir en egen post), och /samling och exporten läser hela samlingen i minnet.
 * Den OFFENTLIGA profilen har en egen, kapad läsning (collection-public.ts).
 */
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/errors";

export const COLLECTION_MAX_ROWS = 20_000;

/** Kastar när `adding` nya poster inte ryms. Anropas bara när en ny rad ska skrivas, aldrig vid stackning. */
export async function assertCollectionRoom(userId: string, adding: number): Promise<void> {
  const rows = await prisma.collectionItem.count({ where: { userId } });
  if (rows + adding > COLLECTION_MAX_ROWS) {
    throw new ServiceError(409, "Samlingen är full. Taket är 20 000 poster.");
  }
}
