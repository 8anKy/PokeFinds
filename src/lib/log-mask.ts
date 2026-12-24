/**
 * ADRESSER I LOGGAR. Repot är publikt, och det är Actions-loggarna också: en rad med
 * mottagarens adress i ett jobb är en publicerad kundlista. Allt i scripts/ och src/jobs/, och
 * det jobben kör, som nämner en mottagare går därför genom den här filen, och en omkörning pekas ut med
 * användar-id. Vaktas av tests/unit/log-mask.test.ts.
 */

/** Toppdomänen måste börja med en bokstav: `paket@1.2.3` i en stackspårning är ingen adress. */
const ADDRESS = /[^\s@<>"'`(),;:=[\]{}]+@(?:[\p{L}\d-]+\.)+\p{L}[\p{L}\d-]+/gu;

/** "anna@example.com" → "a***@e***.com". Domänen döljs också, en egen domän är ofta ett namn. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  return `${email[0]}***@${domain[0] ?? ""}***${dot > 0 ? domain.slice(dot) : ""}`;
}

/** Maskar varje adress i en fri text och lämnar resten, även ett användar-id, orört. */
export function maskEmails(text: string): string {
  return text.replace(ADDRESS, (m) => maskEmail(m));
}

/** Leverantörer så stora att domänen inte säger något om vem personen är. */
const LARGE_PROVIDERS = new Set([
  "gmail.com",
  "hotmail.com",
  "hotmail.se",
  "outlook.com",
  "live.com",
  "live.se",
  "icloud.com",
  "yahoo.com",
  "yahoo.se",
  "telia.com",
  "privaterelay.appleid.com",
]);

/**
 * De vanligaste domänerna bland adresserna, "gmail.com (4)". En domän som en eller två personer
 * använder är ofta ett namn, så den räknas i "övriga (n)" tillsammans med dem som inte fick plats.
 */
export function publicDomains(emails: string[], top = 5): string[] {
  const counts = new Map<string, number>();
  for (const email of emails) {
    const domain = email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase();
    counts.set(domain, (counts.get(domain) ?? 0) + 1);
  }
  const shown = [...counts]
    .filter(([domain, n]) => n >= 3 || LARGE_PROVIDERS.has(domain))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, top);
  const rest = emails.length - shown.reduce((sum, [, n]) => sum + n, 0);
  return [...shown.map(([domain, n]) => `${domain} (${n})`), ...(rest > 0 ? [`övriga (${rest})`] : [])];
}

/**
 * Ett fel som loggtext. Leverantörens svar kan citera mottagarens adress, så felet får
 * aldrig loggas rått. ⛔ Maska FÖRE en eventuell avkortning: en avhuggen adress känns inte igen.
 */
export function maskError(e: unknown): string {
  return maskEmails(e instanceof Error ? (e.stack ?? String(e)) : String(e));
}
