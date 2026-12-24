/**
 * BILDADRESSEN SOM SKANNERMOTORN FÅR (2026-12-24).
 *
 * Motorn är en egen tjänst och hämtar referensbilden själv — en relativ adress betyder ingenting där.
 * Katalogen har två sorter: fulla adresser (tcggo, pokemontcg.io …) och våra egna proxyvägar
 * (`/api/ct-image/…` på kort som bara finns på Cardmarket). De senare skickades rått, så samma 143
 * japanska kort föll varje natt i sju veckor ("unknown url type") och gick aldrig att skanna.
 */
const APP_URL = "https://scoutr.se";

export function engineImageUrl(url: string, base: string = process.env.NEXT_PUBLIC_APP_URL || APP_URL): string {
  if (/^https?:\/\//i.test(url)) return url;
  return `${base.replace(/\/+$/, "")}/${url.replace(/^\/+/, "")}`;
}

/**
 * Motorns fel per kort, hopräknade per orsak ("HTTP Error 404 ×12"). Utan dem sa loggen bara
 * "failed: 143" — siffran stod där varje natt utan att någon kunde se varför.
 */
export function failureReasons(failed: { error?: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of failed) {
    // Adressen skiljer per kort ("unknown url type: '/api/…'") — orsaken är texten före den.
    const key = (f.error ?? "okänt").replace(/:?\s*['"]?(?:https?:\/\/|\/)\S*$/, "").slice(0, 80) || "okänt";
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}
