import createNextIntlPlugin from "next-intl/plugin";
import { fileURLToPath } from "node:url";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

// PERSISTENT ISR-CACHE PÅ EN VOLYM (2026-08-29). Slås på av `ISR_CACHE_DIR` eller
// Railways `RAILWAY_VOLUME_MOUNT_PATH` (sätts automatiskt när en volym är monterad).
// Utan volym: Nexts vanliga filcache i containern, som förr. Skälet (crawlersvep ×
// deploy-kastad cache = Neon vaken ~19 h/dygn) står i server/cache-handler.cjs.
// ⚠️ Filen läses vid RUNTIME av `next start` (se Dockerfile) — det är därför
// runtime-miljön, inte byggets, avgör om hanteraren kopplas in.
// ⛔ Aldrig under BYGGET (se sist i filen): Next 16 packar då in den i middleware, som saknar node:fs, och bygget faller.
const isrCacheEnabled = !!(process.env.ISR_CACHE_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH);

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // SPEGLING, INTE EN ANDRA SANNING. Restock-larmen grindas av
  // `RESTOCK_ALERTS_PAUSED` (src/lib/restock-alerts-pause.ts), men de ytor som
  // LOVAR larm sitter i klientkomponenter under ISR-sidor och ser inga
  // server-env. Speglas här så det fortfarande finns exakt EN variabel att
  // ändra när larmen slås på igen.
  // ⛔ Defaulten är "1" (PAUSAT), samma fail-safe som serverfunktionen: hellre
  // ett gränssnitt som underdriver än ett som lovar en betalande kund larm som
  // aldrig kommer.
  // ⚠️ Bakas in vid BYGGET. En ändrad variabel i Railway kräver en ny deploy
  // (vilket Railway gör automatiskt vid env-ändring) — inte bara en omstart.
  env: {
    NEXT_PUBLIC_RESTOCK_ALERTS_PAUSED: process.env.RESTOCK_ALERTS_PAUSED ?? "1",
    // Samma mekanik, egen spak: prislarmen (PRICE_TARGET) pausades 2026-08-26 av helt
    // andra skäl än restock-larmen (tre olagade defekter, se price-alerts-pause.ts).
    // ⛔ EN FLAGGA PER FUNKTION. Slås de ihop går det inte att sätta tillbaka den ena
    // utan den andra, och den dagen kommer: restock väntar på kostnad, prislarm på en
    // lagning.
    NEXT_PUBLIC_PRICE_ALERTS_PAUSED: process.env.PRICE_ALERTS_PAUSED ?? "1",
    // Google-/Apple-inloggning: klient-id:n är PUBLIKA (står i appens binär) och
    // speglas hit så knapparna visas exakt när servern har providern. Bakas in
    // vid BYGGET — ny variabel i Railway ⇒ ny deploy. Se lib/social-login.ts.
    NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ?? "",
    NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID: process.env.GOOGLE_IOS_CLIENT_ID ?? "",
    NEXT_PUBLIC_APPLE_SERVICE_ID: process.env.APPLE_CLIENT_ID ?? "",
    // Lanseringsspaken för forum + meddelanden + Tradera-annonser på profilen
    // (lib/community-v2-gate.ts). "0" = bara admin och nya app-byggen ser dem.
    // Sätt "1" i Railway när ägaren testat klart — bakas in vid BYGGET.
    NEXT_PUBLIC_COMMUNITY_V2_PUBLIC: process.env.COMMUNITY_V2_PUBLIC ?? "0",
    // Lanseringsspaken för /nyheter + /evenemang (lib/news-feed-gate.ts). "0" =
    // knappen döljs, sidorna svarar som 404 och de står inte i sitemapen.
    // ⛔ Måste också stå som ARG + ENV i Dockerfile, annars bakas "0" in oavsett
    // vad som står i Railway — samma fälla som RESTOCK_ALERTS_PAUSED gick i.
    NEXT_PUBLIC_NEWS_FEED_PUBLIC: process.env.NEWS_FEED_PUBLIC ?? "0",
  },
  // Next håller renderade ISR-sidor + `unstable_cache`-poster i en minnes-LRU som
  // som standard får ta 50 MB. Det är resident minne dygnet runt, och minne är
  // ~92 % av Railway-notan (se Dockerfile). Sidorna ligger ÄVEN på disk i
  // containern, så en miss här kostar en filläsning (~1 ms) — inte en Neon-fråga.
  // Med p50-latens på 4 ms är det osynligt; med $10/GB-månad är 18 MB inte det.
  // Sänk INTE till 0: de hetaste sidorna ska fortfarande serveras ur minnet.
  cacheMaxMemorySize: 32 * 1024 * 1024,
  ...(isrCacheEnabled
    ? { cacheHandler: fileURLToPath(new URL("./server/cache-handler.cjs", import.meta.url)) }
    : {}),
  serverExternalPackages: ["bullmq", "ioredis", "redis-parser"],
  // Prebuilt deploy: vi bygger på Windows men Vercels runtime är Linux (rhel/OpenSSL 3).
  // Tvinga in Linux-Prisma-motorn i varje serverless-funktion så att @prisma/client
  // hittar rätt query engine i drift (annars "Query engine ... rhel-openssl-3.0.x not found").
  outputFileTracingIncludes: {
    "**/*": ["./node_modules/.prisma/client/libquery_engine-rhel-openssl-3.0.x.so.node"],
  },
  // SAMMA BETEENDE SOM I NEXT 14 (2026-12-25). 16 återanvänder annars inte en sida man nyss besökt: varje
  // klick på en flik hade hämtat om den från servern. Talen är 14:s egna.
  // globalNotFound: en adress som inte finns visar app/global-not-found.tsx. Rot-layouten ligger under
  // [locale], så Next hade annars bara sin egen engelska standardsida att visa.
  experimental: { staleTimes: { dynamic: 30, static: 300 }, globalNotFound: true },
  // HUR LÄNGE EN GAMMAL SIDA FÅR VISAS medan en ny byggs i bakgrunden (35 dygn = sidcachens egen
  // maxålder). I 14 fanns ingen gräns; i 16 byggs sidan om medan besökaren väntar när tiden gått.
  // ⛔ Aldrig 0: då räknas varje sida som utgången direkt och byggs om vid VARJE besök. Talet läcker ut
  // i Cache-Control till Railways edge — server/harden.cjs tar bort det så att huvudet är som i 14.
  expireTime: 35 * 24 * 3600,
  images: {
    // ⛔ OPTIMERAREN ÄR HELT AV (2026-12-24): `/_next/image` svarade publikt och avkodade bilder med
    // `sharp`, som har två publicerade hål med fjärrkörning av kod (GHSA-2464-fhr4-w9xw,
    // GHSA-2xp9-vwfh-vxw4). Den tar emot VILKEN lokal väg som helst, alltså även uppladdade foton.
    // Appen behöver den inte: allt är vanliga <img>, och det enda next/image-stället (skannerns
    // förberedelseark) visar egna färdiga filer. `unoptimized` ⇒ 404 på endpointen.
    unoptimized: true,
  },
  // Bas-säkerhetsheaders på alla svar. Striktare CSP (script/style-nonces) är ett
  // eget jobb — dessa fem är de billiga, brytningssäkra vinsterna.
  // /community → /forum när community v2 är lanserad (2026-11-21). Sidans egen redirect() bakas in i
  // ISR-posten med status 307 men UTAN location-header — webbläsare kom fram via JS, crawlers och
  // länkförhandsvisningar fick en trasig 307. En config-redirect är en riktig 307 före sidan.
  // Bara när spaken är på — annars hade den loopat där forumet är grindat.
  async redirects() {
    if (process.env.COMMUNITY_V2_PUBLIC !== "1") return [];
    return [
      { source: "/community", destination: "/forum", permanent: false },
      { source: "/en/community", destination: "/en/forum", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        // Sitemapen är flera megabyte och svarade `max-age=0, must-revalidate` — dvs
        // INGEN cache alls. Varje crawler-hämtning (flera crawlers, flera gånger per
        // dygn) byggde och serialiserade om hela XML:en i en heap som är capad till
        // 512 MB (se Dockerfile), och en flermegabytes-sträng i den heapen är inte
        // gratis.
        //
        // Ett dygn är inte en gissning: datat BAKOM svaret är redan cachat exakt så
        // länge (`cachedRead("sitemapRowsV2", 86400)` i src/services/sitemap.ts). Svaret kan
        // alltså inte bli färskare än 24h hur ofta vi än bygger om det — vi betalade
        // bara serialiseringen. `stale-while-revalidate` gör dessutom att hämtningen
        // efter utgången serveras direkt ur cachen medan nästa byggs i bakgrunden, så
        // ingen crawler får vänta på ett kallt bygge.
        //
        // ⚠️ `public` + `s-maxage` gäller DELADE cacher (Railways edge), inte en
        // webbläsare — en sitemap har inga besökare. Och till skillnad från
        // RSC-fallet nedan är edge-cachning här ofarlig: EN URL, ETT innehåll, ingen
        // `Vary`-dimension som nyckeln kan missa.
        //
        // ⚠️ SVARET BÄR TVÅ `Cache-Control`: den här och ruttens egen `public,
        // max-age=0, must-revalidate`. Config-headers LÄGGS TILL, de ersätter inte
        // ruttens — och `force-dynamic` i sitemap-rutterna är det som ger rutten sin (den
        // får inte tas bort: den finns för att ingen DB-fråga ska köras under
        // `next build`). RFC 9111 slår ihop fälten och `s-maxage` övertrumfar
        // `max-age` för en DELAD cache, så en edge cachar ändå ett dygn.
        //
        // ✅ UPPMÄTT I PRODUKTION 2026-08-17, inte resonerat fram: en förbikörning av
        // edgen (`?cb=…`) visar BÅDA fälten och `x-cache: MISS`; andra hämtningen av
        // samma URL ger `x-cache: HIT`. ⚠️ Railways edge ekar då tillbaka BARA
        // `max-age=0, must-revalidate` — den behåller `s-maxage` för sig själv. En
        // `curl -sI https://foilio.se/sitemap.xml` ser alltså ut som före ändringen
        // fast cachningen fungerar. Läs `x-cache`, inte `Cache-Control`, vid kontroll.
        //
        // ⛔ REGELN MÅSTE LIGGA FÖRE RSC-REGELN. Alla matchande header-regler körs, och
        // den SISTA som sätter samma nyckel vinner — låg den här efter RSC-regeln hade
        // ett (i dag omöjligt, men billigt att utesluta) RSC-flaggat anrop mot
        // /sitemap.xml fått `public, s-maxage=…` i stället för `no-store`, dvs exakt
        // den edge-förgiftning RSC-regeln finns för att omöjliggöra.
        //
        // Behövs den tömd i förtid (nya set): pusha en deploy — cachen är per
        // container. Sänk INTE värdet i stället; då är vi tillbaka i omserialiseringen.
        source: "/sitemap.xml",
        headers: [
          {
            key: "Cache-Control",
            value: "public, s-maxage=86400, stale-while-revalidate=86400",
          },
        ],
      },
      {
        // RSC-FLIGHT-SVAR FÅR ALDRIG EDGE-CACHAS (incident 2026-07-05 + 2026-08-11):
        // Railways edge-CDN nycklar bara på URL (ignorerar Vary: RSC), så ett
        // klientnavigerings flight-svar (text/x-component) cachas under SAMMA
        // nyckel som HTML-dokumentet — nästa sidbesök får rå RSC-text, och på en
        // helt statisk sida (s-maxage=31536000) sitter giftet i ett år och
        // överlever deploys (auto-purgen tar bara HTML-klassen). /logga-in föll
        // 07-05, /en/community 08-11. ⛔ Middleware KAN inte fixa detta — Next
        // skriver över Cache-Control för prerendrade svar EFTER middleware
        // (verifierat mot byggd server 08-11); config-headers appliceras sist.
        source: "/:path*",
        has: [{ type: "header", key: "rsc" }],
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
      {
        // BILDER UR public/ (2026-09-23): Next serverar dem med `max-age=0`, så varje
        // sidvisning laddade om loggan/set-logotyperna — egress är en av de två stora
        // posterna på Railway-notan ($0,05/GB). Ett dygn i webbläsaren räcker; en
        // ersatt fil slår igenom inom 24 h. Aldrig `immutable` — filnamnen är inte hashade.
        source: "/:dir(brand|set-logos|retailer-logos|grading-logos|product-images|scan-guide|news)/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
      {
        // Universella länkar: Apple hämtar /.well-known/apple-app-site-association
        // och KRÄVER application/json. Filen är avsiktligt utan filändelse (Apples
        // krav) → `send` hittar ingen mime-typ och skulle svara
        // application/octet-stream; Apple sväljer filen tyst och länkarna öppnar i
        // Safari i stället för appen. Config-headers sätts före den statiska
        // filhanteraren, som bara sätter Content-Type om den saknas → vår vinner.
        // ⛔ Apple följer INTE redirects för den här filen: den måste ligga på
        // apex (foilio.se). Registrera aldrig applinks:www.foilio.se — Cloudflares
        // 301 www→apex ser ut som en korrekt konfiguration och verifierar aldrig.
        source: "/.well-known/apple-app-site-association",
        headers: [{ key: "Content-Type", value: "application/json" }],
      },
      {
        source: "/:path*",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "X-Frame-Options", value: "DENY" },
          {
            // Första steget (2026-12-24): inget inbäddat, ingen <base>, inga plugin-objekt. En policy för
            // script/connect kräver test i båda apparna (skannerns wasm/blob, korgformulären) — eget jobb.
            key: "Content-Security-Policy",
            value: "base-uri 'self'; object-src 'none'; frame-ancestors 'none'",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            // Skannern behöver kameran. ⛔ Ingen platsåtkomst alls sedan 2026-10-05
            // (ägarbeslut) — geolocation=() stänger den även för inbäddat innehåll.
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(), geolocation=(), browsing-topics=()",
          },
        ],
      },
    ];
  },
  webpack: (config, { isServer }) => {
    // Klientens texter utan de namnrymder bara servern läser (components/intl/intl-provider.tsx).
    config.module.rules.push({
      test: /messages[\\/](sv|en)\.json$/,
      resourceQuery: /^\?client$/,
      use: [fileURLToPath(new URL("./src/i18n/client-messages-loader.cjs", import.meta.url))],
    });
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        crypto: false,
        stream: false,
        string_decoder: false,
        net: false,
        tls: false,
        fs: false,
        child_process: false,
        dns: false,
        path: false,
        os: false,
        http: false,
        https: false,
        zlib: false,
      };
    }
    return config;
  },
};

export default (phase) => {
  const config = withNextIntl(nextConfig);
  if (phase === "phase-production-build") delete config.cacheHandler;
  return config;
};
