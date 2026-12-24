/**
 * Medlemstext i bottens Discord-inlägg.
 *
 * Discord ritar `[text](url)` som en länk vars adress inte syns. Skriver en medlem det i
 * en annons eller butiksrapport postar vår officiella bot en förklädd länk åt hen.
 * ⛔ Backslash-escapa inte `_ * ~`: Tradera-länkar bär understreck och hade gått sönder.
 */

/** Discords markdown-länkar bryts av hakparenteser i texten — byt dem mot vanliga. */
export function linkText(s: string): string {
  return s.replace(/[[\]]/g, (c) => (c === "[" ? "(" : ")"));
}

/**
 * Som `linkText`, men tar också bort adresserna. För butikslarmens kommentar och för
 * medlemsnamn: där finns inget skäl att länka, till skillnad från annonstexten. Namnet
 * väljer medlemmen själv, så "https://…" som namn blev annars en länk från vår bot.
 */
export function textWithoutLinks(s: string): string {
  return linkText(s).replace(/https?:\/\/\S+/gi, "[länk borttagen]");
}
