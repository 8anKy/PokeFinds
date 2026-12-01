/**
 * SAMLA UTAN KONTO (ägarbeslut 2026-12-01, canvasens tavlor G-B/G-C).
 *
 * En gäst som skannat kort får behålla dem — PÅ TELEFONEN. Inget skrivs till servern: inga rader
 * att städa, ingen databasväckning, inget personuppgiftsansvar för någon utan konto. När gästen
 * skapar konto eller loggar in flyttas korten in i kontots samling (`GuestCollectionImport`) och
 * den lokala listan töms.
 *
 * ⛔ Värdet är en ÖGONBLICKSBILD från när kortet lades till (skannerns uppskattning). Gästens vy
 *    hämtar inga priser — den som vill ha levande värde, graf och pärmar skapar ett konto.
 * ⛔ Listan försvinner med appens data (avinstallation, rensad webbläsare). Det står i vyn.
 * Ren modul: lagringen ligger i två små funktioner längst ned, resten går att testa rakt av.
 */
export const GUEST_COLLECTION_KEY = "foilio:guest-collection:v1";
/** `/samling?v2=1` slår på gästsamlingen för EN enhet innan den släppts för alla (`?v2=0` slår av). */
export const GUEST_COLLECT_PREVIEW_KEY = "foilio:samling-v2-preview";
/** Händelsen som fyras när listan skrivs — öppna vyer läser om. */
export const GUEST_COLLECTION_EVENT = "foilio:guest-collection";
/** Tak på olika rader. En gäst har 10 skanningar; taket finns bara så att lagringen aldrig växer fritt. */
export const GUEST_COLLECTION_MAX = 200;

export interface GuestItem {
  /** Lokalt id (inte en samlingspost). */
  id: string;
  cardId: string;
  productId: string | null;
  name: string;
  setName: string | null;
  imageUrl: string | null;
  slug: string | null;
  condition: string;
  language: string;
  /** "" = ograderat. */
  gradingCompany: string;
  grade: string;
  quantity: number;
  /** Öre per styck när kortet lades till, eller null = okänt (aldrig 0 kr). */
  valueOre: number | null;
  /** ISO. */
  addedAt: string;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** Tolkar det som låg i lagringen. Trasiga rader kastas tyst — en gäst ska aldrig mötas av ett fel. */
export function parseGuestCollection(raw: string | null | undefined): GuestItem[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: GuestItem[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const id = str(r.id);
    const cardId = str(r.cardId);
    const name = str(r.name);
    if (!id || !cardId || !name) continue;
    const quantity = typeof r.quantity === "number" && Number.isInteger(r.quantity) && r.quantity > 0 ? Math.min(r.quantity, 999) : 1;
    const value = typeof r.valueOre === "number" && Number.isFinite(r.valueOre) && r.valueOre > 0 ? Math.round(r.valueOre) : null;
    out.push({
      id,
      cardId,
      productId: str(r.productId),
      name,
      setName: str(r.setName),
      imageUrl: str(r.imageUrl),
      slug: str(r.slug),
      condition: str(r.condition) ?? "NEAR_MINT",
      language: str(r.language) ?? "EN",
      gradingCompany: str(r.gradingCompany) ?? "",
      grade: str(r.grade) ?? "",
      quantity,
      valueOre: value,
      addedAt: str(r.addedAt) ?? new Date(0).toISOString(),
    });
  }
  return out.slice(0, GUEST_COLLECTION_MAX);
}

/** Samma vara = samma kort, tryckning, skick, språk och gradering. Då ökar antalet i stället för en ny rad. */
export function guestItemKey(i: Pick<GuestItem, "cardId" | "productId" | "condition" | "language" | "gradingCompany" | "grade">): string {
  return [i.cardId, i.productId ?? "", i.condition, i.language, i.gradingCompany, i.grade].join("|");
}

/** Lägger nya kort ÖVERST (senast tillagd först). Samma vara staplas på den rad som redan finns. */
export function addGuestItems(existing: readonly GuestItem[], incoming: readonly GuestItem[]): GuestItem[] {
  const out = existing.map((i) => ({ ...i }));
  const fresh: GuestItem[] = [];
  for (const item of incoming) {
    const key = guestItemKey(item);
    const hit = out.find((i) => guestItemKey(i) === key) ?? fresh.find((i) => guestItemKey(i) === key);
    if (hit) {
      hit.quantity = Math.min(999, hit.quantity + item.quantity);
      // Ett nyare värde är bättre än ett äldre — men ett okänt skriver aldrig över ett känt.
      if (item.valueOre != null) hit.valueOre = item.valueOre;
    } else fresh.push({ ...item });
  }
  return [...fresh, ...out].slice(0, GUEST_COLLECTION_MAX);
}

export function removeGuestItem(items: readonly GuestItem[], id: string): GuestItem[] {
  return items.filter((i) => i.id !== id);
}

/** Summan av det som HAR ett värde, och antalet kort. */
export function guestCollectionTotals(items: readonly GuestItem[]): { valueOre: number; cards: number } {
  let valueOre = 0;
  let cards = 0;
  for (const i of items) {
    cards += i.quantity;
    if (i.valueOre != null) valueOre += i.valueOre * i.quantity;
  }
  return { valueOre, cards };
}

/** Raden som `POST /api/collection` får när gästen blivit medlem. */
export function guestImportBody(item: GuestItem): Record<string, unknown> {
  const graded = item.gradingCompany.length > 0 && item.grade.length > 0;
  return {
    cardId: item.cardId,
    ...(item.productId ? { productId: item.productId } : {}),
    quantity: item.quantity,
    condition: item.condition,
    language: item.language,
    ...(item.valueOre != null ? { estimatedValue: item.valueOre } : {}),
    ...(graded ? { gradingCompany: item.gradingCompany, grade: item.grade } : {}),
  };
}

/* ---------- lagringen (bara i webbläsaren) ---------- */

export function loadGuestCollection(): GuestItem[] {
  if (typeof window === "undefined") return [];
  try {
    return parseGuestCollection(window.localStorage.getItem(GUEST_COLLECTION_KEY));
  } catch {
    return [];
  }
}

export function saveGuestCollection(items: readonly GuestItem[]): void {
  if (typeof window === "undefined") return;
  try {
    if (items.length === 0) window.localStorage.removeItem(GUEST_COLLECTION_KEY);
    else window.localStorage.setItem(GUEST_COLLECTION_KEY, JSON.stringify(items.slice(0, GUEST_COLLECTION_MAX)));
    window.dispatchEvent(new Event(GUEST_COLLECTION_EVENT));
  } catch {
    /* full eller avstängd lagring: gästen får registrera sig för att spara */
  }
}

/** Läser `?v2=` ur adressen (slår på/av för enheten) och svarar om förhandsvisningen är på. */
export function guestCollectPreview(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const param = new URLSearchParams(window.location.search).get("v2");
    if (param === "1") window.localStorage.setItem(GUEST_COLLECT_PREVIEW_KEY, "1");
    if (param === "0") window.localStorage.removeItem(GUEST_COLLECT_PREVIEW_KEY);
    return window.localStorage.getItem(GUEST_COLLECT_PREVIEW_KEY) === "1";
  } catch {
    return false;
  }
}
