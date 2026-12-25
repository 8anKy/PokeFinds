import { NextRequest, NextResponse } from "next/server";
import SET_SLUG_REDIRECTS from "@/data/set-slug-redirects.json";
import { encode, getToken, type JWT } from "next-auth/jwt";
import createMiddleware from "next-intl/middleware";
import { routing } from "@/i18n/routing";
import { isBlockedBot } from "@/lib/blocked-bots";
import { legacyHostRedirect } from "@/lib/legacy-host";
import { AI_INDEXER, aiIndexerMayFetch } from "@/lib/ai-crawlers";
import {
  CREATOR_REF_COOKIE,
  CREATOR_REF_MAX_AGE,
  CREATOR_REF_PARAM,
  creatorRefAction,
} from "@/lib/creator-ref";
import { INVITE_COOKIE, INVITE_COOKIE_MAX_AGE, inviteCodeFromPath } from "@/lib/invite-link";
import {
  LOCALE_COOKIE_NAME,
  dropSetCookie,
  pinnedAcceptLanguage,
  shouldDropLocaleCookie,
} from "@/lib/locale-cookie";
import { collectionImportPublic } from "@/lib/collection-import-gate";
import {
  BETA_COOKIE,
  BETA_COOKIE_MAX_AGE,
  GATED_FALLBACK_PATH,
  communityV2Allowed,
  isGatedPath,
  isPublicFlagOn,
} from "@/lib/community-v2-gate";
import {
  AUTH_HINT_COOKIE,
  AUTH_HINT_MAX_AGE,
  SESSION_COOKIE_NAMES,
  authHintAction,
  isSessionCookie,
  sessionCookieCandidates,
  sessionCookieOptions,
  shouldRenewSession,
} from "@/lib/session-cookie";

const nextIntl = createMiddleware(routing);

// Svenska som standard även när telefonen är på engelska (lib/locale-cookie.ts,
// `pinnedAcceptLanguage`): next-intl får se URL:ens språk i stället för telefonens.
// Språkväljarens cookie vinner fortfarande. Originalheadern står kvar i `req` —
// strykningen av NEXT_LOCALE nedan dömer på den.
function intlMiddleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set(
    "accept-language",
    pinnedAcceptLanguage(req.nextUrl.pathname, routing.locales, routing.defaultLocale)
  );
  return nextIntl(new NextRequest(req, { headers }));
}

const MODERATOR_ROLES = new Set(["MODERATOR", "ADMIN", "SUPERADMIN"]);

// Lågvärdes-crawlers (Applebot m.fl.) svepte hela ~20k-produktkatalogen var par
// sekund → varje slug = DB-render → Neon-computen scale-to-zero aldrig. robots.txt
// blockerar dem men hedras först när boten läst om den (~1 dygn) och vissa
// (Bytespider) struntar i robots helt. 403 här stoppar DB-renders DIREKT, före all
// rendering. Google/Bing är medvetet INTE med (dem vill vi ha för SEO).
// Håll listan i takt med verkligheten: varje ny AI-/SEO-crawler som sveper katalogen
// kostar ~50 Neon-frågor per produktsida och håller computen vaken (Launch kan inte
// somna snabbare än 5 min, så en träff var 5:e minut = betald compute dygnet runt).
// Google/Bing/DuckDuckGo är medvetet INTE med — dem vill vi ha för SEO. Länkförhands-
// visare (facebookexternalhit, Twitterbot, Slackbot, Discordbot, LinkedInBot, WhatsApp)
// är också utanför: de hämtar EN delad URL, inte hela katalogen.
// META HAR FLERA UA:er — att blocka en räcker inte (mätt 2026-07-26 i Railways
// httpLogs): `meta-externalagent` 403:ades korrekt efter 1e33f63, men systern
// `meta-webindexer` saknades i listan och svepte vidare med 200 — 12,6 MB av
// 16,2 MB total egress (78 %) på 12,6 h, mot /en/-katalogen. Bulk-indexerare
// blockas; användarinitierade hämtare (facebookexternalhit, meta-externalfetcher
// = EN delad URL) lämnas kvar med flit. Truncera ALDRIG en UA vid analys: Metas
// crawlers döljer namnet i ett "(compatible; …)"-suffix EFTER en helt vanlig
// Chrome-sträng, så en avhuggen UA ser ut som en riktig besökare.
// Själva listan ligger i @/lib/blocked-bots så den kan regressionstestas.

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/bevakningar",
  "/installningar",
  "/onboarding",
  "/admin",
  // Själva /samling har ett avsiktligt gästläge, men en import kan inte
  // sparas utan konto och ska inte låta gästen välja fil först.
  "/samling/importera",
  // Meddelanden och forumets skrivsida kräver konto. Läsvyerna (/forum,
  // /forum/g/…, /forum/t/…) är publika men GRINDADE (se communityGate nedan).
  "/meddelanden",
  "/forum/ny",
  // Sparade/gillade trådar är per definition personliga.
  "/forum/sparade",
];

/**
 * `fo_beta`-hinten: samma idé som `fo_auth` — en icke-httpOnly cookie som
 * klient-chrome (bottenflikar, /mer) läser för att visa Forum/Meddelanden utan
 * att fråga servern. Servern är facit (grinden nedan körs på varje sidvisning);
 * cookien är bara en spegel av det senaste svaret. Skrivs BARA när den är oense
 * med facit — ett `Set-Cookie` gör svaret ocachbart i Railways edge.
 */
function syncBetaHint(req: NextRequest, res: NextResponse, allowed: boolean): NextResponse {
  // Lanserat för alla ⇒ hinten säger inget (klienten har spaken inbakad, lib/use-community-v2.ts). ⛔ Skriv
  // den inte då: från 2026-09-15 till 12-25 fick varje ny besökare och varje bot ett Set-Cookie, och ingen av
  // deras sidor kunde sparas i Railways edge (mätt: DYNAMIC utan cookien, HIT med).
  if (isPublicFlagOn(process.env.COMMUNITY_V2_PUBLIC)) return res;
  const has = req.cookies.get(BETA_COOKIE)?.value === "1";
  if (allowed && !has) {
    res.cookies.set(BETA_COOKIE, "1", { path: "/", maxAge: BETA_COOKIE_MAX_AGE, sameSite: "lax" });
  } else if (!allowed && has) {
    res.cookies.set(BETA_COOKIE, "", { path: "/", maxAge: 0, sameSite: "lax" });
  }
  return res;
}

// Tar bort ev. /en-prefix så skydds-kollen fungerar likadant på båda språken.
// Returnerar [avskalad väg, prefix] där prefix = "" (sv) eller "/en".
function splitLocale(pathname: string): [string, string] {
  for (const l of routing.locales) {
    if (l === routing.defaultLocale) continue;
    if (pathname === `/${l}`) return ["/", `/${l}`];
    if (pathname.startsWith(`/${l}/`)) return [pathname.slice(l.length + 1), `/${l}`];
  }
  return [pathname, ""];
}

/**
 * Rättar `fo_auth`-hinten mot den riktiga sessionscookien. Se lib/session-cookie.ts
 * för VARFÖR den måste sättas här och inte från klienten (WebKit kapar
 * `document.cookie` till 7 dygn → iPhone-användare kastades ut ur appen var sjunde
 * dygn med en fullt levande session). Skriver bara när de två är oense.
 */
function syncAuthHint(req: NextRequest, res: NextResponse, hasSession: boolean): NextResponse {
  const hasHint = req.cookies.get(AUTH_HINT_COOKIE)?.value === "1";
  const action = authHintAction(hasSession, hasHint);
  if (action === "set") {
    // ⛔ INTE httpOnly — hela poängen är att klient-chrome (header, tabbar,
    // AuthHintGate) kan läsa den utan att anropa /api/auth/session.
    res.cookies.set(AUTH_HINT_COOKIE, "1", {
      path: "/",
      maxAge: AUTH_HINT_MAX_AGE,
      sameSite: "lax",
    });
  } else if (action === "clear") {
    res.cookies.set(AUTH_HINT_COOKIE, "", { path: "/", maxAge: 0, sameSite: "lax" });
  }
  return res;
}

/**
 * Tar bort en ÅTERKALLAD sessionscookie (raderat konto, återställt lösenord — lib/auth.ts).
 * Ligger den kvar ser telefonen inloggad ut medan varje anrop får 401. Alla delar av en
 * chunkad cookie ryker, annars sätts resten ihop till en trasig session.
 * ⛔ `secure` ur namnet, precis som när den skrevs: `__Secure-` utan flaggan avvisas tyst.
 */
function dropSession(req: NextRequest, res: NextResponse): void {
  for (const { name } of req.cookies.getAll()) {
    if (isSessionCookie(name)) res.cookies.set(name, "", { ...sessionCookieOptions(name), maxAge: 0 });
  }
}

/**
 * Fångar kreatörslänkens `?ref=EMMA` i en cookie som lever i 30 dygn, så att
 * attributionen överlever fram till registreringen (som kan ske långt senare, på
 * en annan sida). Se lib/creator-ref.ts för VARFÖR den måste sättas här:
 * `document.cookie` kapas till 7 dygn av WebKit, dvs på ungefär halva trafiken.
 *
 * ⛔ NOLL DB. Koden slås upp mot CreatorCode först vid registreringen — en fråga
 * här hade väckt Neon för varje anonym sidvisning och crawler-träff.
 *
 * ⛔ Parametern lämnas kvar i URL:en med flit. Att strippa den kräver en redirect
 * (en extra rundtur för varje kreatörsklick) och skulle dessutom göra länken
 * omöjlig att felsöka genom att bara titta på adressfältet.
 */
function captureCreatorRef(req: NextRequest, res: NextResponse): NextResponse {
  const action = creatorRefAction(
    req.nextUrl.searchParams.get(CREATOR_REF_PARAM),
    req.cookies.get(CREATOR_REF_COOKIE)?.value
  );
  if (action.type === "set") {
    res.cookies.set(CREATOR_REF_COOKIE, action.value, {
      path: "/",
      maxAge: CREATOR_REF_MAX_AGE,
      sameSite: "lax",
    });
  }
  return res;
}

/**
 * GLIDANDE SESSION. Skriver om sessionscookien med en färsk utgång så att en
 * användare som faktiskt använder appen aldrig loggas ut av sig själv.
 *
 * ⛔ VARFÖR HÄR OCH INTE I NEXTAUTH: v4 förnyar cookien när sessionen LÄSES, men
 * `getServerSession` får ingen `res` i App Router och kan inte sätta cookies, och
 * appen anropar aldrig `/api/auth/session` (hela poängen med `fo_auth`-hinten).
 * Ingenting förnyade alltså sessionen — alla loggades ut exakt 30 dygn efter login
 * oavsett aktivitet. Middleware är dessutom det billigaste stället: noll DB.
 *
 * ⛔ CHUNKADE COOKIES RÖRS INTE. En JWT > 4 kB delas av NextAuth i `…token.0`,
 * `.1`, … och har då inget oindexerat namn. Skrev vi tillbaka EN cookie skulle de
 * gamla chunkarna ligga kvar och två källor konkurrera om samma session. Våra
 * tokens är några hundra byte, så grenen är teoretisk — men tyst fel om den nås.
 *
 * ⛔ NYTTOLASTEN ÄR ORÖRD. `iat`/`exp`/`jti` sätts om av `encode`; allt annat
 * (`id`, `role`, `planTier`, `refreshedAt`) följer med exakt som det var, så
 * TTL:n för DB-omläsningen i jwt-callbacken påverkas inte.
 */
async function renewSession(req: NextRequest, res: NextResponse, token: JWT): Promise<void> {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return;

  const cookieName = SESSION_COOKIE_NAMES.find((n) => req.cookies.has(n));
  if (!cookieName) return; // saknas eller chunkad → lämna orörd

  const iat = (token as { iat?: number }).iat;
  if (!shouldRenewSession(iat, Math.floor(Date.now() / 1000))) return;

  try {
    const value = await encode({ token, secret, maxAge: sessionCookieOptions(cookieName).maxAge });
    res.cookies.set(cookieName, value, sessionCookieOptions(cookieName));
  } catch {
    // ⛔ En misslyckad förnyelse får ALDRIG fälla begäran. Den gamla cookien är
    // fortfarande giltig — användaren märker ingenting, och nästa sidladdning
    // försöker igen. Att kasta här hade gett 500 på varje sida för alla inloggade.
  }
}

export async function middleware(req: NextRequest) {
  const ua = req.headers.get("user-agent") ?? "";
  // Foilio → Scoutr (2026-10): webbläsare och sökmotorer på foilio.se ⇒ 301 till samma
  // sida på scoutr.se; de installerade apparna stannar (lib/legacy-host.ts). Först av
  // allt, så att även en blockerad bot får flyttbeskedet i stället för 403 på fel värd.
  const moved = legacyHostRedirect(
    req.headers.get("host"),
    req.nextUrl.pathname + req.nextUrl.search,
    ua,
    process.env.LEGACY_HOST_REDIRECT_TO
  );
  if (moved) return NextResponse.redirect(moved, 301);
  // ⛔ `isBlockedBot`, inte `BLOCKED_BOTS.test` — namnlistan är bara HALVA domen sedan
  // 2026-08-26. Det största svepet den dagen bar inget crawler-namn alls utan en
  // förfalskad webbläsarsträng från 321 roterande IP-adresser; se blocked-bots.ts.
  if (isBlockedBot(ua)) {
    return new NextResponse(null, { status: 403 });
  }
  // AI-assistenternas sökindexerare: navsidorna, aldrig katalogen (lib/ai-crawlers.ts).
  // Står även i robots.txt — det här är spärren för den som inte lyder den.
  if (AI_INDEXER.test(ua) && !aiIndexerMayFetch(req.nextUrl.pathname)) {
    return new NextResponse(null, { status: 403 });
  }

  const { pathname, search } = req.nextUrl;
  const [path, prefix] = splitLocale(pathname);

  // Gamla set-adresser (`/sets/<cuid>`) ⇒ äkta 308 till den läsbara (2026-10-07,
  // lib/set-slug.ts). Kartan är INCHECKAD (src/data/set-slug-redirects.json, de 394 set
  // Google kände under id) — middleware når ingen databas. Setsidan omdirigerar själv
  // för set som saknas här, men där blir det en meta-refresh (sidan strömmar).
  if (path.startsWith("/sets/")) {
    const slug = (SET_SLUG_REDIRECTS as Record<string, string>)[path.slice("/sets/".length)];
    if (slug) return NextResponse.redirect(new URL(`${prefix}/sets/${slug}${search}`, req.url), 308);
  }

  // Personlig inbjudningslänk (lib/invite-link.ts): kom ihåg koden i 30 dygn och
  // landa på startsidan. Noll DB — koden prövas först vid registreringen. En
  // trasig kod får samma startsida, bara utan cookie.
  if (path.startsWith("/i/")) {
    const code = inviteCodeFromPath(path);
    const res = NextResponse.redirect(new URL(`${prefix}/`, req.url));
    if (code) {
      res.cookies.set(INVITE_COOKIE, code, {
        path: "/",
        maxAge: INVITE_COOKIE_MAX_AGE,
        sameSite: "lax",
        httpOnly: true,
      });
    }
    return res;
  }

  // ⛔ Lanseringsgrinden ligger FÖRE auth. En dold import ska ge 404 även för
  // utloggade som gissar URL:en, inte avslöjas genom en redirect till inloggning.
  if (path === "/samling/importera" && !collectionImportPublic()) {
    return new NextResponse(null, { status: 404 });
  }

  // `getToken` (en JWE-dekryptering) körs bara när det FINNS en sessionscookie,
  // så utloggade besökare — merparten av den publika trafiken, och all
  // crawler-trafik — kostar noll krypto. Token:en delas av sessionsförnyelsen,
  // admin-grinden och community-grinden nedan.
  const hasCookie = sessionCookieCandidates().some((n) => req.cookies.has(n));
  const decoded = hasCookie ? await getToken({ req, secret: process.env.NEXTAUTH_SECRET }) : null;
  // ⛔ Bara en token som GICK att dekryptera och saknar id är återkallad — varje riktig
  // inloggning har ett id, även de från före `loginAt`. En oläsbar cookie rörs inte här.
  const revoked = decoded !== null && typeof decoded.id !== "string";
  const token = revoked ? null : decoded;
  const hasSession = hasCookie && !revoked;

  // COMMUNITY-GRINDEN (forum, meddelanden). Lanseringsgrind, inte säkerhet — se
  // lib/community-v2-gate.ts. Den som inte släpps in landar på "snart här".
  const communityAllowed = communityV2Allowed({
    userAgent: ua,
    role: typeof token?.role === "string" ? token.role : null,
    publicFlag: process.env.COMMUNITY_V2_PUBLIC,
  });
  if (isGatedPath(path) && !communityAllowed) {
    const res = NextResponse.redirect(new URL(`${prefix}${GATED_FALLBACK_PATH}`, req.url));
    if (revoked) dropSession(req, syncAuthHint(req, res, false));
    return syncBetaHint(req, res, false);
  }

  // Publika sidor auth-gatas inte — låt next-intl sköta locale-routing direkt.
  const isProtected = PROTECTED_PREFIXES.some((p) => path === p || path.startsWith(p + "/"));
  if (!isProtected) {
    const res = syncBetaHint(
      req,
      captureCreatorRef(req, syncAuthHint(req, intlMiddleware(req), hasSession)),
      communityAllowed
    );
    if (revoked) dropSession(req, res);
    // Sessionen förnyas ÄVEN på publika sidor — annars hade den som mest bläddrar
    // i katalogen loggats ut trots daglig användning.
    if (token) await renewSession(req, res, token);
    // ⛔ SIST AV ALLT, OCH BARA HÄR. next-intl sätter `NEXT_LOCALE` på varje
    // begäran som saknar BÅDE cookien och `Accept-Language` — dvs om och om igen
    // för klienter som inte sparar cookies (crawlers, `curl`), en enda gång för
    // en webbläsare. Ett svar med `Set-Cookie` lagras aldrig av Railways
    // edge-cache (mätt: DYNAMIC→HIT när cookien ströks). Domen
    // — inklusive "aldrig för en inloggad" — bor i lib/locale-cookie.ts, som
    // också förklarar varför det här INTE sparar någon Neon-tid: Next:s egen
    // ISR-cache var redan HIT, så ingen DB-väckning stod på spel. Strykningen
    // måste ligga efter renewSession/syncAuthHint/captureCreatorRef eftersom ett
    // senare `res.cookies.set(...)` bygger om hela Set-Cookie-headern.
    if (shouldDropLocaleCookie(req.headers.get("accept-language"), hasSession)) {
      dropSetCookie(res.headers, LOCALE_COOKIE_NAME);
    }
    return res;
  }

  if (!token) {
    // Behåll EXAKT samma origin + locale-prefix — annars cross-origin/språkbyte.
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = `${prefix}/logga-in`;
    loginUrl.search = "";
    loginUrl.searchParams.set("callbackUrl", pathname + search);
    const res = NextResponse.redirect(loginUrl);
    res.cookies.set("fo_auth", "", { maxAge: 0, path: "/" });
    if (revoked) dropSession(req, res);
    // En kreatörslänk kan peka på en skyddad sida — cookien måste överleva
    // omdirigeringen till inloggningen, annars tappas attributionen precis för
    // den besökare som är på väg att skapa ett konto.
    return captureCreatorRef(req, res);
  }

  if (path.startsWith("/admin")) {
    const role = typeof token.role === "string" ? token.role : "";
    if (!MODERATOR_ROLES.has(role)) {
      return NextResponse.redirect(new URL(`${prefix}/dashboard`, req.url));
    }
  }

  // Autentiserad OK → låt next-intl sätta locale-context/rewrite.
  const res = syncBetaHint(
    req,
    captureCreatorRef(req, syncAuthHint(req, intlMiddleware(req), hasSession)),
    communityAllowed
  );
  await renewSession(req, res, token);
  return res;
}

export const config = {
  // Kör på alla sidvägar (så next-intl kan locale-routa + bot-403:an täcker allt);
  // hoppa api, _next, _vercel och filer med punkt (robots.txt, bilder, sw.js …).
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
