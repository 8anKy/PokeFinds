/**
 * FÖRLADDAS FÖRE `next start` (Dockerfile CMD, `node -r`). Vakter som måste sitta FÖRE Next, i Nodes egen
 * HTTP-server. Allt mätt/återskapat lokalt 2026-12-24.
 *
 *  1. WEBSOCKET-UPPGRADERINGAR (GHSA-c4j6-fc7j-m34r) stängs: `next start` skickar dem vidare som proxy.
 *     Chatten går på SSE och ingenting i appen använder WebSocket. Next 14 får inga rättningar längre.
 *  2. FULL ADRESS i förfrågningsraden ("GET http://annan-värd/ …") ⇒ 400. Bara en proxy ska få sådana.
 *  3. POST m.m. TILL EN SIDA ⇒ 405. Nexts middleware läser in hela kroppen i minnet innan vår kod får köra;
 *     ett enda 400 MB-anrop mot `/` tog processen från 122 MB till över 900. Inga sidor tar emot formulär —
 *     inloggning, webhooks och uppladdningar går alla under /api.
 *  4. STORLEKSTAK PÅ /api, räknat medan kroppen kommer in: `req.json()` har inget tak, och 30 MB av
 *     `[[],[],…` fyllde hela heapen (384 MB) och dödade processen — anonymt, med ett anrop.
 *     `marks` = antal `,` `[` `{`, dvs ungefär hur många värden JSON:en blir. 1,5 miljoner nollor (3 MB)
 *     räckte för samma krasch genom zod (GHSA-mrhx-c7xc-m3w5). Bilder i base64 innehåller inga sådana tecken.
 *  6. CACHE-CONTROL PÅ SIDOR ser ut som i Next 14 (2026-12-25). Next 16 skriver ut hur länge en edge får
 *     visa en gammal sida (`stale-while-revalidate=<sekunder>`); 14 skrev samma ord utan tal. Vi vet inte vad
 *     Railways edge gör med talet, och ska inte ta reda på det med hela sajten.
 *  5. ALLA PÅGÅENDE KROPPAR TILLSAMMANS har också ett tak, så att många lagom stora inte ger samma sak.
 *
 * ⛔ Höj taket HÄR när en rutt behöver mer — annars får klienten 413 innan rutten körs.
 * Nödspak: `BODY_GUARD=0` i Railway stänger av 3–5 (1–2 gäller alltid).
 */
"use strict";

const http = require("node:http");

const KB = 1024;
const MB = 1024 * KB;

/** Första träffen gäller. `marks: 0` = räknas inte (binära multipart-kroppar). */
const RULES = [
  { path: "/api/tradera/sell", max: 33 * MB, marks: 50_000 }, // 12 foton
  { path: "/api/grading/grade", max: 17 * MB, marks: 50_000 }, // två foton
  { path: "/api/scanner", max: 5 * MB, marks: 20_000 }, // foto + sifferremsa + avtryck
  { path: "/api/collection/import", max: 6 * MB, marks: 400_000 }, // CSV-rader
  { path: "/api/community/upload", max: 4 * MB, marks: 0 },
  { path: "/api/admin/feed-inbox/cover", max: 3 * MB, marks: 0 },
  { path: "/api/cron", max: 8 * MB, marks: 300_000 },
  { path: "/api/auth", max: 64 * KB, marks: 5_000 },
  { path: "/api/track", max: 64 * KB, marks: 5_000 },
  { path: "/api/locale", max: 4 * KB, marks: 100 },
  { path: "/api", max: MB, marks: 20_000 },
];
/** Sidor: GET/HEAD kan i teorin bära en kropp, men ingen läser den. */
const PAGE_RULE = { path: "", max: 64 * KB, marks: 0 };
const IN_FLIGHT_MAX = 96 * MB;

function ruleFor(pathname) {
  return RULES.find((r) => pathname === r.path || pathname.startsWith(r.path + "/")) ?? PAGE_RULE;
}

let inFlight = 0;

function refuse(req, res, status, message) {
  res.statusCode = status;
  res.setHeader("connection", "close");
  res.setHeader("cache-control", "no-store");
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(JSON.stringify({ error: message }));
  // Låt svaret hinna ut, läs aldrig resten av kroppen.
  setTimeout(() => req.destroy(), 500).unref();
}

/** Räknar kroppen medan den kommer in. Över taket bryts anslutningen (klienten ljög om längden). */
function meter(req, res, rule) {
  const push = req.push;
  let bytes = 0;
  let marks = 0;
  let released = false;
  res.once("close", () => {
    released = true;
    inFlight -= bytes;
  });
  req.push = function meteredPush(chunk, encoding) {
    if (chunk && chunk.length && !released) {
      bytes += chunk.length;
      inFlight += chunk.length;
      if (rule.marks > 0) {
        for (let i = 0; i < chunk.length; i++) {
          const c = chunk[i];
          if (c === 0x2c || c === 0x5b || c === 0x7b) marks++;
        }
      }
      if (bytes > rule.max || (rule.marks > 0 && marks > rule.marks) || inFlight > IN_FLIGHT_MAX) {
        console.warn(`[harden] avbröt ${req.method} ${String(req.url).split("?")[0].slice(0, 80)}: ${bytes} byte, ${marks} värden, ${Math.round(inFlight / MB)} MB pågående`);
        req.destroy();
        return false;
      }
    }
    return push.call(this, chunk, encoding);
  };
}

/** Punkt 6. Rör bara sidornas egna huvud (`s-maxage=…`), aldrig API-svarens (`public, …`). */
function plainSwr(res) {
  const setHeader = res.setHeader;
  res.setHeader = function pageCacheControl(name, value) {
    if (typeof value === "string" && value.startsWith("s-maxage=") && String(name).toLowerCase() === "cache-control") {
      value = value.includes("stale-while-revalidate")
        ? value.replace(/stale-while-revalidate=\d+/, "stale-while-revalidate")
        : value + ", stale-while-revalidate"; // helt statiska sidor (/om, /priser): 16 utelämnar ordet
    }
    return setHeader.call(this, name, value);
  };
}

/** true = besvarad här, Next ska inte se förfrågan. */
function guard(req, res) {
  if (typeof req.url !== "string" || !req.url.startsWith("/")) {
    refuse(req, res, 400, "Ogiltig förfrågan.");
    return true;
  }
  plainSwr(res);
  if (process.env.BODY_GUARD === "0") return false;
  let pathname;
  try {
    // Tolkas som Next gör: "/api/../sida" är en sida, inte ett API.
    pathname = new URL(req.url, "http://x").pathname;
  } catch {
    refuse(req, res, 400, "Ogiltig förfrågan.");
    return true;
  }
  // Appens inbyggda proxyväg på Android (lib/app-links.ts): next-intl skickade annars `/sv/_capacitor_…`
  // vidare till den nakna formen, som appen fångar och visar som scoutr.se.
  if (/_capacitor_|%5fcapacitor|_capacitor%5f/i.test(pathname)) {
    refuse(req, res, 404, "Sidan finns inte.");
    return true;
  }
  const rule = ruleFor(pathname);
  if (rule === PAGE_RULE && req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("allow", "GET, HEAD");
    refuse(req, res, 405, "Metoden stöds inte här.");
    return true;
  }
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > rule.max) {
    refuse(req, res, 413, "Förfrågan är för stor.");
    return true;
  }
  meter(req, res, rule);
  return false;
}

const emit = http.Server.prototype.emit;

http.Server.prototype.emit = function hardenedEmit(event, ...args) {
  if (event === "upgrade") {
    const socket = args[1];
    if (socket) socket.destroy();
    return true;
  }
  if ((event === "request" || event === "checkContinue") && args[0] && args[1] && guard(args[0], args[1])) return true;
  return emit.call(this, event, ...args);
};

module.exports = { ruleFor, RULES, IN_FLIGHT_MAX };
