/**
 * Visningsnamn: städningen och de reserverade orden gäller ALLA vägar som skriver
 * `User.name`; resten är konton som skapas utan formulär (Google/Apple).
 *
 * `User.name` är case-insensitivt UNIKT (råindex User_name_lower_key), och
 * leverantörens förslag ("Anna") krockar garanterat förr eller senare. Rena
 * funktioner över en `isTaken`-fråga så dedupen går att testa utan databas.
 * Gränserna (2–80 tecken) är registreringsformulärets — profilen ska aldrig
 * visa ett namn formuläret hade nekat.
 */

export const NAME_MIN = 2;
export const NAME_MAX = 80;

/**
 * Tecken som inte syns: nollbredd, skrivriktning, variantväljare, tom punktskrift.
 * "Anna" + ett sådant tecken är ett ANNAT namn för databasen men samma för ögat.
 */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u{2800}]/gu;

/**
 * Namnet som det ska sparas och jämföras. Osynliga tecken bort FÖRE NFKC — de kan
 * annars hålla isär en bokstav och dess prick så att "å" inte blir samma "å".
 */
export function cleanDisplayName(name: string): string {
  return name
    .replace(/\p{Cc}+/gu, " ")
    .replace(INVISIBLE, "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}

/** Varumärket nekas VAR det än står: "Scoutrteam" och "SCOUTRSupport" har ingen ordgräns. */
const BRAND = /scoutr|foilio/;

/** Ord som får läsaren att tro att avsändaren är vi. */
const RESERVED_WORDS = new Set([
  "admin",
  "administrator",
  "administratör",
  "administratören",
  "support",
  "supporten",
  "moderator",
  "moderatorn",
]);

/**
 * Utger sig namnet för att vara Scoutr? ⛔ Rollorden bara som HELA ord — ett vanligt namn
 * som råkar innehålla "admin" ska gå att ha. Siffror, tecken och en ny versal räknas som
 * ordgräns, annars hade "Admin1" och "KortSupport" gått förbi.
 */
export function isReservedDisplayName(name: string): boolean {
  const cleaned = cleanDisplayName(name);
  if (BRAND.test(cleaned.toLowerCase())) return true;
  return cleaned
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .toLowerCase()
    .split(/\P{L}+/u)
    .some((word) => RESERVED_WORDS.has(word));
}

/**
 * Basnamn ur leverantörens förslag, annars e-postens lokaldel, annars "Samlare".
 * ⛔ Ett reserverat namn blir "Samlare" och kastar aldrig — en Google-/Apple-
 * inloggning får inte falla på namnet.
 */
export function baseDisplayName(name: string | null, email: string | null): string {
  const cleaned = cleanDisplayName(name ?? "");
  const local = cleanDisplayName((email ?? "").split("@")[0]?.replace(/[._+-]+/g, " ") ?? "");
  const base = [cleaned, local].find((n) => n.length >= NAME_MIN)?.slice(0, NAME_MAX);
  return base && !isReservedDisplayName(base) ? base : "Samlare";
}

/**
 * Nästa lediga variant: "Anna", "Anna 2", "Anna 3" … Efter 50 försök ett
 * slumpsuffix — ett upptaget namn får aldrig blockera en inloggning.
 */
export async function uniqueDisplayName(
  base: string,
  isTaken: (candidate: string) => Promise<boolean>
): Promise<string> {
  const withSuffix = (suffix: string) => base.slice(0, NAME_MAX - suffix.length) + suffix;
  if (!(await isTaken(base))) return base;
  for (let n = 2; n <= 50; n++) {
    const candidate = withSuffix(` ${n}`);
    if (!(await isTaken(candidate))) return candidate;
  }
  return withSuffix(` ${Math.floor(1000 + Math.random() * 9000)}`);
}
