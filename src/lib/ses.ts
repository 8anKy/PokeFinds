/**
 * AMAZON SES (API v2) — signering, spak och spärrlista. Själva utskicket bor i mailer.ts.
 *
 * VARFÖR (ägarbeslut 2026-12-23): Resend Pro kostar 20 $/mån för 50 000 mejl och vi skickar
 * ~13 000, nästan alla larm. SES tar betalt per mejl (~2 $/mån vid samma volym). Kontomejlen
 * (välkomst, lösenord, koder) ligger kvar på Resend.
 *
 * SPAKEN är `SES_SHARE` (0–100, default 0 = AV): så många procent av MOTTAGARNA får sina larm-
 * och nyhetsmejl via SES. Andelen tas på adressens hash, inte på slumpen — samma person hamnar
 * alltid hos samma leverantör, och en höjning flyttar bara över NYA mottagare. En helt ny
 * avsändare måste värmas upp stegvis; allt på en gång är så man hamnar i skräpposten.
 * ⛔ Sätts i Railway OCH som repo-variabel (larm skickas från båda). Skiljer de sig åt går inget
 * mejl dubbelt — varje mejl tar fortfarande exakt en väg — men uppvärmningen blir ojämn.
 *
 * Signeringen är egen (~40 rader) i stället för @aws-sdk/client-sesv2: tre fasta JSON-anrop
 * motiverar inte ett SDK i en process där minnet är det vi betalar för. Vaktad av testvektorer
 * uträknade med AWS egen signerare (tests/unit/ses.test.ts).
 */
// ⛔ Ingen statisk crypto-import (varken "crypto" eller "node:crypto"): filen nås från
// instrumentation.ts (scheduler → notifications → mailer), som Next även bygger för edge — där
// fäller importen hela `next build` (2026-12-23). Samma lösning som fcm.ts.
declare const __non_webpack_require__: typeof require;
const nodeRequire =
  typeof __non_webpack_require__ !== "undefined" ? __non_webpack_require__ : require;
const nodeCrypto = () => nodeRequire("crypto") as typeof import("crypto");

export interface SesConfig {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** `||` och aldrig `??`: en saknad secret i Actions är en TOM STRÄNG. `trim` tar även BOM. */
export function sesConfig(): SesConfig | null {
  const accessKeyId = String(process.env.SES_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(process.env.SES_SECRET_ACCESS_KEY || "").trim();
  if (!accessKeyId || !secretAccessKey) return null;
  return { region: String(process.env.SES_REGION || "eu-north-1").trim(), accessKeyId, secretAccessKey };
}

/** Andelen mottagare som går via SES, 0–100. Allt som inte är ett tal i spannet = 0 (AV). */
export function sesShare(): number {
  const n = Number(String(process.env.SES_SHARE || "0").trim());
  return Number.isFinite(n) && n > 0 ? Math.min(100, n) : 0;
}

/** Ligger mottagaren i den andel som går via SES? Stabil per adress. */
export function inSesShare(email: string, share: number = sesShare()): boolean {
  if (share <= 0) return false;
  if (share >= 100) return true;
  const bucket = nodeCrypto().createHash("sha256").update(email.trim().toLowerCase()).digest().readUInt32BE(0) % 100;
  return bucket < share;
}

const sha256 = (s: string) => nodeCrypto().createHash("sha256").update(s, "utf8").digest("hex");
const hmac = (key: string | Buffer, s: string) => nodeCrypto().createHmac("sha256", key).update(s, "utf8").digest();
/** RFC 3986 — encodeURIComponent lämnar fem tecken som AWS vill ha kodade. */
const enc = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

export interface SesRequest {
  method: "GET" | "POST" | "DELETE";
  /** Vägens segment OKODADE — en e-postadress i vägen kodas här. */
  segments: string[];
  query?: Record<string, string>;
  body?: string;
}

/** Signature Version 4. Ren funktion (klockan kommer in) så den går att testa mot facit. */
export function signSesRequest(
  req: SesRequest,
  cfg: SesConfig,
  now: Date
): { url: string; headers: Record<string, string> } {
  const host = `email.${cfg.region}.amazonaws.com`;
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${cfg.region}/ses/aws4_request`;

  const path = "/" + req.segments.map(enc).join("/");
  // Den kanoniska vägen kodas EN GÅNG TILL (gäller alla AWS-tjänster utom S3).
  const canonicalPath = path.split("/").map(enc).join("/");
  const query = Object.entries(req.query ?? {})
    .map(([k, v]) => `${enc(k)}=${enc(v)}`)
    .sort()
    .join("&");

  const signed: Record<string, string> = { host, "x-amz-date": amzDate };
  if (req.body !== undefined) signed["content-type"] = "application/json";
  const names = Object.keys(signed).sort();
  const canonical = [
    req.method,
    canonicalPath,
    query,
    ...names.map((n) => `${n}:${signed[n]}`),
    "",
    names.join(";"),
    sha256(req.body ?? ""),
  ].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const key = [day, cfg.region, "ses", "aws4_request"].reduce<string | Buffer>(
    (k, part) => hmac(k, part),
    "AWS4" + cfg.secretAccessKey
  );
  const signature = nodeCrypto().createHmac("sha256", key).update(toSign, "utf8").digest("hex");

  const headers: Record<string, string> = {
    "x-amz-date": amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
  };
  if (req.body !== undefined) headers["content-type"] = "application/json";
  return { url: `https://${host}${path}${query ? `?${query}` : ""}`, headers };
}

export async function sesFetch(req: SesRequest, cfg: SesConfig): Promise<Response> {
  const { url, headers } = signSesRequest(req, cfg, new Date());
  return fetch(url, { method: req.method, headers, ...(req.body !== undefined ? { body: req.body } : {}) });
}

// ---------------------------------------------------------------------------
// Spärrlistan: adresser som studsat hårt eller anmält oss som skräppost
// ---------------------------------------------------------------------------

export interface SuppressedAddress {
  email: string;
  reason: "BOUNCE" | "COMPLAINT";
  at: Date;
}

const SUPPRESSION_PATH = ["v2", "email", "suppression", "addresses"];

/** HELA listan eller ett kast — en halv lista hade fått synken att häva spärrar som gäller. */
export async function listSuppressed(cfg: SesConfig): Promise<SuppressedAddress[]> {
  const out: SuppressedAddress[] = [];
  let token: string | undefined;
  do {
    const res = await sesFetch(
      { method: "GET", segments: SUPPRESSION_PATH, query: { PageSize: "1000", ...(token ? { NextToken: token } : {}) } },
      cfg
    );
    if (!res.ok) throw new Error(`SES spärrlista ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
    const body = (await res.json()) as {
      SuppressedDestinationSummaries?: { EmailAddress: string; Reason: string; LastUpdateTime: number | string }[];
      NextToken?: string;
    };
    for (const s of body.SuppressedDestinationSummaries ?? []) {
      // REST-JSON ger epoksekunder; ISO tas emot om formatet skulle ändras.
      const at = typeof s.LastUpdateTime === "number" ? new Date(s.LastUpdateTime * 1000) : new Date(s.LastUpdateTime);
      out.push({
        email: s.EmailAddress,
        reason: s.Reason === "COMPLAINT" ? "COMPLAINT" : "BOUNCE",
        at: Number.isNaN(at.getTime()) ? new Date() : at,
      });
    }
    token = body.NextToken || undefined;
  } while (token);
  return out;
}

export async function deleteSuppressed(email: string, cfg: SesConfig): Promise<void> {
  const res = await sesFetch({ method: "DELETE", segments: [...SUPPRESSION_PATH, email] }, cfg);
  if (!res.ok && res.status !== 404) throw new Error(`SES spärrlista DELETE ${res.status}`);
}

export interface SuppressionUser {
  id: string;
  email: string;
  emailSuppressedAt: Date | null;
}

/**
 * Domen: vilka konton ska spärras, vilka ska släppas, och vilka adresser på Amazons lista
 * tillhör inget konto längre (raderat konto eller bytt adress ⇒ bort därifrån, GDPR).
 */
export function planSuppressionSync(
  listed: SuppressedAddress[],
  users: SuppressionUser[]
): { suppress: { id: string; reason: string; at: Date }[]; release: string[]; orphans: string[] } {
  const byEmail = new Map(listed.map((s) => [s.email.toLowerCase(), s]));
  const owned = new Set(users.map((u) => u.email.toLowerCase()));
  return {
    suppress: users.flatMap((u) => {
      const s = byEmail.get(u.email.toLowerCase());
      return s && !u.emailSuppressedAt ? [{ id: u.id, reason: s.reason, at: s.at }] : [];
    }),
    release: users.filter((u) => u.emailSuppressedAt && !byEmail.has(u.email.toLowerCase())).map((u) => u.id),
    orphans: listed.filter((s) => !owned.has(s.email.toLowerCase())).map((s) => s.email),
  };
}
