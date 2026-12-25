/**
 * Vilka mejladresser i en utgående ändring är NYA och ser riktiga ut? Ren, testad — körs av
 * scripts/guard-outgoing.mjs före varje push.
 */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

/** Domäner som aldrig är en kund: våra egna, reserverade för exempel, och robotar. */
const SAFE_DOMAIN =
  /(^|\.)(scoutr\.se|foilio\.se|pokefinds\.se|example\.(com|org|net|se)|exempel\.se|users\.noreply\.github\.com|anthropic\.com|sentry\.io)$|\.(example|invalid|test|localhost)$/i;
/** "bild@2x.png" och liknande är filnamn. */
const FILE_LIKE = /\.(png|jpe?g|webp|gif|svg|avif|css|js|mjs|cjs|ts|tsx|json|md|map)$/i;

/**
 * `text` = `git log -p`: commit-meddelanden och diffar. Bara TILLAGDA rader och meddelanden räknas —
 * att ta bort en adress ska alltid gå att pusha.
 *
 * @param {string} text
 * @param {(address: string) => boolean} [isKnown] finns adressen redan på origin/main?
 */
export function outgoingEmails(text, isKnown = () => false) {
  const found = new Map();
  let file = "commit-meddelandet";
  for (const line of text.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line.slice(4).replace(/^b\//, "").trim();
      continue;
    }
    if (line.startsWith("commit ")) {
      file = "commit-meddelandet";
      continue;
    }
    if (file !== "commit-meddelandet" && !line.startsWith("+")) continue;
    if (file === "package-lock.json") continue; // paketförfattares egna adresser, skrivna av npm
    for (const [address] of line.matchAll(EMAIL)) {
      const domain = address.split("@")[1];
      if (SAFE_DOMAIN.test(domain) || FILE_LIKE.test(address)) continue;
      if (found.has(address) || isKnown(address)) continue;
      found.set(address, file);
    }
  }
  return [...found].map(([address, where]) => ({ address, file: where }));
}

/** "kund@gmail.com" → "ku…@gmail.com": meddelandet hamnar i terminalen och i agenters loggar. */
export const shorten = (address) => address.replace(/^([^@]{1,2})[^@]*/, "$1…");
