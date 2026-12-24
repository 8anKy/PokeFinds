/**
 * Läser ett svar som JSON — `null` när kroppen är avklippt eller ogiltig.
 *
 * Prisleverantören stänger då och då anslutningen mitt i ett 200-svar. `r.json()` kastar då
 * ("Unterminated string in JSON"), och ett enda sådant svar bland ~2 700 fällde hela
 * Pokémon-prisjobbet 2026-11-24 — inget pris och ingen grafpunkt det dygnet. Anroparen ska
 * behandla `null` som ett försök som misslyckades och fråga igen, precis som vid 5xx.
 */
export async function jsonOrNull<T>(r: Response): Promise<T | null> {
  try {
    return JSON.parse(await r.text()) as T;
  } catch {
    return null;
  }
}

/**
 * Är statusen ett misslyckat FÖRSÖK (fråga igen) i stället för ett svar?
 *
 * ⛔ 403 räknas med (2026-12-24): RapidAPI:s gateway svarade 403 på EN sida av 267 mitt i nattkörningen
 * medan hot-card-jobbet använde samma nyckel felfritt i nio minuter till. 403 var den enda statusen som
 * gav upp direkt ⇒ hela sealed-fasen, JP-singlarna och prislarmen uteblev det dygnet. Är nyckeln
 * verkligen död blir körningen ändå röd, bara några sekunder senare.
 */
export function isRetryableStatus(status: number): boolean {
  return status === 403 || status === 429 || status >= 500;
}

/** `fetch` som svarar `null` i stället för att kasta på ett nätverksfel (ECONNRESET, avbruten socket). */
export async function fetchOrNull(url: string, init?: RequestInit): Promise<Response | null> {
  try {
    return await fetch(url, init);
  } catch {
    return null;
  }
}
