/**
 * PERSISTENT ISR-CACHE PÅ EN RAILWAY-VOLYM (2026-08-29).
 *
 * VARFÖR: Nexts inbyggda cache bor i containerns `.next/` och KASTAS vid varje
 * deploy (16 deployer 2026-08-29). Med ~63 600 produktvägar och ett crawlersvep
 * som tar 14–23 dygn på sig runt ytan var träffkvoten ≈ 0: nästan varje
 * crawler-träff blev en kall rendering med ~25–50 Neon-frågor, och det var
 * DET — inte jobben — som höll Neon vaken ~19 h/dygn (mätt 2026-08-26,
 * `scripts/neon-wake-attribution.ts`). En rendering per sida per 30 dygn i
 * stället för per timme kräver att posten ÖVERLEVER deployen. Därav den här
 * modulen: samma kontrakt som Nexts `FileSystemCache` (16.5), men lagret ligger
 * i `ISR_CACHE_DIR` (default `$RAILWAY_VOLUME_MOUNT_PATH/isr`), gzip-packat.
 *
 * TRE LAGER, i ordning: minnes-LRU (samma tak som `cacheMaxMemorySize`) →
 * volymen → byggets egna prerenderade filer i `.next/server/app` (seed, exakt
 * som FileSystemCache läser dem).
 *
 * ⛔ BARA PRODUKTSKALEN DELAS ÖVER BYGGEN — ALLA ANDRA SIDOR ÄR PER BYGGE (2026-09-06).
 *   · Nexts klient jämför `buildId` i varje RSC-svar med sitt eget och gör en
 *     HEL omladdning (`location.assign`) vid skillnad. En sida cachad av bygge A
 *     som servas efter deploy B tvingar alltså fram en dokumentladdning vid VARJE
 *     klientnavigering till/från den — i appen syntes det som att Discord-
 *     knappen och flikraden "glitchade" (SSR-etiketten Community → Forum) vid
 *     varje flikbyte, och Railways loggar visade sex hela sidladdningar på fyra
 *     sekunder direkt efter en deploy (forumet cachat av förra bygget, Utforska/
 *     Mer dynamiska = nya bygget ⇒ pingpong). Med ~9 deployer/dygn var det
 *     normalläget. Därför: bara `/<locale>/produkter/<slug>` (63 600 vägar,
 *     30 d, hela poängen med volymen) nycklas på `PAGE_EPOCH` + väg; allt annat
 *     ligger under `pages-by-build/<BUILD_ID>/` och rensas av prune. En produkt-
 *     sida ur ett gammalt bygge ger som mest EN omladdning vid nästa navigering.
 *   · PAGE-poster (produktskalen) nycklas på `PAGE_EPOCH` + väg. En cachad HTML från bygge A
 *     refererar A:s `/_next/static/...`-chunks — de hålls kvar av
 *     `isr-cache-boot.mjs`, som ackumulerar statiska filer på volymen och
 *     kopierar tillbaka dem vid varje start. Utan det steget vore en gammal
 *     sida en sida som aldrig hydrerar.
 *   · FETCH-poster (`unstable_cache`, dvs `cachedRead`) nycklas på BUILD_ID:
 *     formen på cachad data följer koden, och en post med ett fält som nästa
 *     bygge kräver hade kraschat sidan tyst i upp till en TTL.
 * ⛔ BUMPA `PAGE_EPOCH` när en ISR-sidas UI ändras på ett sätt som måste nå
 *   besökare inom 30 dygn (t.ex. ett nytt API-kontrakt som gammal klientkod
 *   inte talar). Vanliga prisändringar kräver INGET — priset ligger inte i
 *   HTML:en längre (se produkter/[slug]/page.tsx).
 *
 * NEXT 16 (2026-12-25), skillnaderna mot 14:
 *   · Svarens nycklar bär ett prefix: `/route-cache/APP_PAGE/<sha256>/$/sv/produkter/x`. Vägen läses
 *     ut med `pathOf()` — utan det hade inget räknats som produktskal och allt kastats vid deploy.
 *   · Posterna bär Buffer och Map (rscData, segmentData, body). JSON tappar båda ⇒ `pack`/`unpack`.
 *   · Slagen heter APP_PAGE/APP_ROUTE, och `get` får `kind` i stället för `kindHint`.
 *   · `cacheControl` (sidans livslängd) följer med posten. Utan den vet en nystartad process inte hur
 *     länge sidan gäller och räknar den som gammal efter en sekund ⇒ varje sida renderas om efter deploy.
 *
 * Fail-open överallt: ett skriv-/läsfel på volymen loggas och behandlas som
 * cache-miss. Aldrig ett kastat fel ur en cache.
 */
"use strict";

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const zlib = require("node:zlib");
const crypto = require("node:crypto");

// "2" (2026-09-04): produktsidan fick sektionen "Graderade försäljningar", som
// ritas av klientkod ur `/api/products/[slug]/detail`. En ISR-post från förra
// bygget pekar på gamla JS-chunks och hade aldrig visat blocket — i upp till 30 dygn.
// "3" (2026-09-06): produktsidans knappar blev EN Bevaka-knapp med ark
// (product-actions.tsx). Den gamla klientkoden ritade tre knappar (pris/restock/
// samling) och svarade 409 på det andra larmet — det får inte ligga kvar i 30 dygn.
// "4" (2026-09-08): produktsidan fick ANNONSARKET ovanför butikslistan (sponsrad
// butik, `retailer.sponsored` i detail-payloaden). Det är ett nytt API-kontrakt som
// GAMMAL klientkod inte talar: servern skickar fältet, men en ISR-post från förra
// bygget pekar på JS-chunks som varken läser det eller ritar arket — så en betald
// placering hade varit osynlig i upp till 30 dygn medan både DB och API sa "sponsrad".
// Precis det symptom "2" och "3" beskriver; missades ändå vid första deployen.
// "5" (2026-09-15): graderade priser blev ETT block (till salu + sålt per betyg),
// gratiskontots Bevaka-ark/intro och pilarna bort — UI i produktsidans egna chunks,
// som en cachad post från förra bygget annars hade hållit kvar i 30 dygn.
// "6" (2026-09-15, samma kväll): graderingskarusellen under grafen + graderat grafläge
// (`gradedSales.history` i detail-payloaden — nytt API-kontrakt gammal klientkod inte läser).
// "7" (2026-09-15, natt): badge-raden (v2 av karusellen) + felgränser på produktsidan.
// "8" (2026-09-15): bolagsmärken i badge-raden.
// "9" (2026-09-15): badge-rälsen svepsäker (data-swipe-ignore), betygsarket utan rubrikrad + bottenluft.
// "10" (2026-09-15): fyra märken till (BGS, CGC, SGC, ACE).
// "11" (2026-09-15): RaukCard-märket bort (var Traderas ordmärke).
// "12" (2026-09-15): RaukCards riktiga emblem.
// "13" (2026-09-16): eBay-sålt som egen källa i badge-arket och grafen (`soldEbay` i payloaden).
// "17" (2026-09-22): faktapanelen mäter sin nivå (data-fit) — gamla skal bär container-frågorna som kapade I lådan.
// "18" (2026-10-05): Cardmarket-uppskattningar visar brickan "Uppskattat" i stället för "Slut".
// "19" (2026-10-07): priser ur katalogsnapshoten i HTML:en + Product-nod + svensk kanonisk på /en/.
// "21" (2026-10-15): graderingsrutan visar SÅLT + rubriken följer Cardmarket. "20" = Foilio → Scoutr.
const PAGE_EPOCH = "26"; // 26 = texterna ligger i en skriptfil i stället för i varje sida (2026-12-25), ~55 kB mindre per post. 25 = Next 16 (2026-12-25): postens form och RSC-formatet är nya (24 = första försöket, graf utan stödlinjer). 23 = arken på bred skärm är panelen till höger (2026-12-05) — gamla skal laddade förra byggets bottenark. 22 = kortvyn KV-E10 (2026-12-01): betygsbrickor över kurvan, källor i ett ark, nya knappar
const STORE_VERSION = "v1";
/** Sidor äldre än så rensas oavsett TTL (ISR-TTL:en för produktsidor är 30 d). */
const PAGE_MAX_AGE_MS = 35 * 24 * 3600 * 1000;
/**
 * ⛔ VOLYMEN HAR ETT TAK, OCH ÅLDER ENSAM HÅLLER DEN INTE (2026-09-10).
 * Volymen (5 GB) nådde 80 % på tolv dygn. Räknestycket: ~63 600 produktvägar ×
 * ~90 KB gzippad post (HTML ~197 KB + RSC-payloaden) ≈ 5,7 GB — den durabla
 * cachen ryms alltså inte i volymen ens vid EN epok, och en 30-dygns-TTL hinner
 * aldrig ikapp en crawler som ändå bara varvar ytan var 14–23:e dygn. Därför en
 * storleksbudget: äldst SKRIVEN post ryker först. ⛔ En FULL volym är värre än en
 * tom cache — varje `set()` får ENOSPC, alltså renderas varje sida kallt igen
 * (~25–50 Neon-frågor styck), dvs precis det volymen köptes för att slippa.
 * Taket måste därför ligga under volymen med marginal för `static/`, per-bygge-
 * sidorna och flödesfilen.
 */
function pagesMaxBytes(env = process.env) {
  const mb = Number(env.ISR_PAGES_MAX_MB ?? 2500);
  return Number.isFinite(mb) && mb > 0 ? mb * 1024 * 1024 : 0;
}
/**
 * ⛔ PER-BYGGE-SIDORNA OCH DATACACHEN HAR EGNA TAK (2026-12-24). Varje påhittad adress
 * (/sets/x1, /sets/x2 …) och varje nytt sökord blir en egen fil, och de två katalogerna tömdes
 * bara vid deploy — vem som helst kunde fylla volymen. Skilda tak, så att en flod av sidor
 * aldrig slänger datacachens dyra dygnsposter. 0 = inget tak.
 */
function budgetBytes(name, defaultMb, env = process.env) {
  const mb = Number(env[name] ?? defaultMb);
  return Number.isFinite(mb) && mb > 0 ? mb * 1024 * 1024 : 0;
}
const buildPagesMaxBytes = () => budgetBytes("ISR_BUILD_PAGES_MAX_MB", 700);
const fetchMaxBytes = () => budgetBytes("ISR_FETCH_MAX_MB", 500);
/** Så mycket får skrivas mellan två städningar — 6 h räcker inte när någon fyller på med flit. */
const pruneAfterBytes = () => budgetBytes("ISR_PRUNE_AFTER_MB", 300);
/** Platsen filen TAR: en post på 200 byte upptar ett helt block, och de små är de flesta. */
const diskBytes = (size) => Math.ceil(size / 4096) * 4096;
const PRUNE_INTERVAL_MS = 6 * 3600 * 1000;
const NEXT_CACHE_TAGS_HEADER = "x-next-cache-tags";

function resolveCacheDir(env = process.env) {
  if (env.ISR_CACHE_DIR) return env.ISR_CACHE_DIR;
  if (env.RAILWAY_VOLUME_MOUNT_PATH) return path.join(env.RAILWAY_VOLUME_MOUNT_PATH, "isr");
  return null;
}

/**
 * Produktskalen (`/sv/produkter/<slug>`, `/en/produkter/<slug>`) är de enda sidor
 * som får överleva ett byggbyte — se filhuvudet. Nyckeln är Nexts sidnyckel:
 * locale-prefixad väg utan frågesträng.
 */
function isDurablePage(key) {
  return /^\/[a-z]{2}\/produkter\/[^/]+$/.test(pathOf(key));
}

/** Sidans väg ur Nexts lagringsnyckel. En nyckel utan prefix är redan en väg (eller en datapost). */
function pathOf(key) {
  const k = String(key);
  if (!k.startsWith("/route-cache/")) return k;
  const at = k.indexOf("/$/");
  return at === -1 ? k : k.slice(at + 2);
}

/**
 * ⛔ SIDOR SOM ALDRIG FÅR SERVERAS UR BYGGET (2026-12-25). `next build` kör utan volymen och utan
 * bildlagringens nycklar, så forumet byggs utan bilder och nyheterna tomma. I Next 14 räckte en tom
 * `generateStaticParams` för att slippa prerendera dem; Next 16 bygger dem ändå, ur layoutens språk.
 */
const NO_SEED = /^\/[a-z]{2}\/(forum|nyheter|evenemang)(\/|$)/;

/** Buffer och Map ⇄ JSON. `{ $b }` = base64, `{ $m }` = nyckel/värde-par. */
function pack(value) {
  return JSON.stringify(value, function replacer(name, v) {
    // Buffer har en egen toJSON som körs FÖRE oss — originalet ligger kvar på `this`.
    const raw = this[name];
    if (Buffer.isBuffer(raw) || raw instanceof Uint8Array) return { $b: Buffer.from(raw).toString("base64") };
    if (raw instanceof Map) return { $m: [...raw] };
    return v;
  });
}
function unpack(text) {
  return JSON.parse(text, (_, v) => {
    if (v && typeof v === "object") {
      if (typeof v.$b === "string") return Buffer.from(v.$b, "base64");
      if (Array.isArray(v.$m)) return new Map(v.$m);
    }
    return v;
  });
}

function sha1(s) {
  return crypto.createHash("sha1").update(s).digest("hex");
}

function readBuildId(serverDistDir) {
  try {
    return fs.readFileSync(path.join(serverDistDir, "..", "BUILD_ID"), "utf8").trim() || "dev";
  } catch {
    return "dev";
  }
}

function entrySize(value) {
  if (!value) return 25;
  if (value.kind === "FETCH") return JSON.stringify(value.data || "").length;
  if (value.kind === "APP_ROUTE") return value.body ? value.body.length : 0;
  if (value.kind === "APP_PAGE") {
    let size = (value.html ? value.html.length : 0) + (value.rscData ? value.rscData.length : 0);
    if (value.segmentData) for (const part of value.segmentData.values()) size += part.length;
    return size;
  }
  return JSON.stringify(value).length;
}

/** Minimal LRU på bytes — Map:ens iterationsordning är insättningsordningen. */
class MemoryLru {
  constructor(maxBytes) {
    this.max = maxBytes > 0 ? maxBytes : 0;
    this.map = new Map();
    this.bytes = 0;
  }
  get(key) {
    if (!this.max) return undefined;
    const hit = this.map.get(key);
    if (!hit) return undefined;
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.entry;
  }
  set(key, entry) {
    if (!this.max) return;
    const size = entrySize(entry.value) + 64;
    if (size > this.max) return;
    const prev = this.map.get(key);
    if (prev) {
      this.bytes -= prev.size;
      this.map.delete(key);
    }
    this.map.set(key, { entry, size });
    this.bytes += size;
    while (this.bytes > this.max && this.map.size > 0) {
      const oldest = this.map.keys().next().value;
      this.bytes -= this.map.get(oldest).size;
      this.map.delete(oldest);
    }
  }
  delete(key) {
    const prev = this.map.get(key);
    if (!prev) return;
    this.bytes -= prev.size;
    this.map.delete(key);
  }
}

// ⛔ NEXT SKAPAR EN NY HANTERARINSTANS PER REQUEST (IncrementalCache byggs med
// requestens headers). Allt som ska överleva mellan requests MÅSTE vara modul-
// globalt — exakt som FileSystemCache håller `memoryCache`/`tagsManifest` på
// modulnivå. Första produktionsversionen hade minnes-LRU:n per instans (⇒ tom
// varje request) och körde prune i konstruktorn (⇒ raderade andra requests
// halvskrivna .tmp-filer ⇒ ENOENT ⇒ MISS på varje träff). Mätt i drift 2026-08-29.
let sharedMemory = null;
let sharedTagsManifest = null;
let pruneTimer = null;
/** .tmp-filer yngre än så är skrivningar som pågår — rör dem aldrig. */
const TMP_GRACE_MS = 5 * 60 * 1000;
/** Skrivet till volymen sedan förra städningen, och om en städning pågår. */
let writtenSincePrune = 0;
let pruning = false;
/** Filer som skrivs (sökväg → antal skrivare) respektive raderas (sökväg → löfte) just nu. */
const writing = new Map();
const removing = new Map();

/**
 * Raderar en post bara om ingen skriver den och den inte skrivits om sedan städningen läste den.
 * ⛔ Kollen av `writing` och markeringen i `removing` sker utan `await` emellan, och
 * `writeAtomic` väntar in raderingen före sitt rename — en färsk post kan alltså aldrig ryka.
 */
async function removeIfUntouched(file, mtimeMs) {
  if (writing.has(file)) return false;
  const job = (async () => {
    try {
      if ((await fsp.stat(file)).mtimeMs !== mtimeMs) return false;
      await fsp.unlink(file);
      return true;
    } catch {
      return false; // borta redan
    }
  })();
  removing.set(file, job);
  const removed = await job;
  removing.delete(file);
  return removed;
}

function serialize(obj) {
  return zlib.gzipSync(Buffer.from(pack(obj)), { level: 4 });
}

function deserialize(buf) {
  return unpack(zlib.gunzipSync(buf).toString("utf8"));
}

class PersistentIsrCache {
  constructor(ctx = {}) {
    this.dir = resolveCacheDir();
    this.serverDistDir = ctx.serverDistDir || path.join(process.cwd(), ".next", "server");
    this.revalidatedTags = ctx.revalidatedTags || [];
    this.debug = !!process.env.NEXT_PRIVATE_DEBUG_CACHE;
    if (!sharedMemory) sharedMemory = new MemoryLru(ctx.maxMemoryCacheSize || 0);
    this.memory = sharedMemory;
    this.buildId = readBuildId(this.serverDistDir);

    if (this.dir) {
      try {
        fs.mkdirSync(this.pagesDir(), { recursive: true });
        fs.mkdirSync(this.fetchDir(), { recursive: true });
      } catch (err) {
        console.warn("[isr-cache] kunde inte skapa cachekatalog — kör utan volym:", err);
        this.dir = null;
      }
    }
    this.loadTagsManifest();
    if (this.dir && !pruneTimer && !process.env.ISR_CACHE_NO_PRUNE) {
      pruneTimer = setInterval(() => void this.prune(), PRUNE_INTERVAL_MS);
      if (typeof pruneTimer.unref === "function") pruneTimer.unref();
      // Första städningen en stund efter start — aldrig i requestvägen.
      const first = setTimeout(() => void this.prune(), 60 * 1000);
      if (typeof first.unref === "function") first.unref();
    }
  }

  /** Bara för tester: nollställ modulens delade tillstånd. */
  static _resetShared() {
    sharedMemory = null;
    sharedTagsManifest = null;
    if (pruneTimer) clearInterval(pruneTimer);
    pruneTimer = null;
    writtenSincePrune = 0;
  }

  // ── Kataloger ──────────────────────────────────────────────────────────────
  root() {
    return path.join(this.dir, STORE_VERSION);
  }
  /**
   * Produktskalen för DEN HÄR epoken. ⛔ EPOKEN ÄR EN KATALOG, inte bara en del av
   * filnamnshashen (2026-09-10): en bump gjorde annars hela förra generationens
   * filer omöjliga att känna igen — de låg kvar och åt volym tills de blev 45 dygn
   * gamla. Tre bumpar på fem dygn (09-04, 09-06, 09-08) = tre döda generationer på
   * disk samtidigt. Som katalog raderas de i ett svep av prune(), precis som
   * `pages-by-build/`.
   */
  pagesDir() {
    return path.join(this.pagesRoot(), PAGE_EPOCH);
  }
  pagesRoot() {
    return path.join(this.root(), "pages");
  }
  /** Icke-produktsidor: per bygge, så en klient aldrig får två byggens RSC-svar. */
  buildPagesDir() {
    return path.join(this.root(), "pages-by-build", this.buildId);
  }
  fetchDir() {
    return path.join(this.root(), "fetch", this.buildId);
  }
  tagsManifestPath() {
    return path.join(this.root(), "tags-manifest.json");
  }
  pageFile(key) {
    const dir = isDurablePage(key) ? this.pagesDir() : this.buildPagesDir();
    return path.join(dir, `${sha1(`${PAGE_EPOCH}:${key}`)}.gz`);
  }
  fetchFile(key) {
    return path.join(this.fetchDir(), `${sha1(key)}.gz`);
  }

  // ── Taggar (samma semantik som FileSystemCache) ────────────────────────────
  get tagsManifest() {
    return sharedTagsManifest;
  }

  loadTagsManifest() {
    if (sharedTagsManifest) return;
    let manifest;
    try {
      manifest = this.dir ? JSON.parse(fs.readFileSync(this.tagsManifestPath(), "utf8")) : null;
    } catch {
      manifest = null;
    }
    if (!manifest || typeof manifest !== "object" || !manifest.items) manifest = { version: 1, items: {} };
    sharedTagsManifest = manifest;
  }

  async revalidateTag(...args) {
    let [tags] = args;
    tags = typeof tags === "string" ? [tags] : tags;
    if (!tags || tags.length === 0) return;
    this.loadTagsManifest();
    const now = Date.now();
    for (const tag of tags) this.tagsManifest.items[tag] = { revalidatedAt: now };
    if (!this.dir) return;
    try {
      await this.writeAtomic(this.tagsManifestPath(), JSON.stringify(this.tagsManifest));
    } catch (err) {
      console.warn("[isr-cache] kunde inte skriva tags-manifest:", err);
    }
  }

  tagRevalidatedSince(tag, lastModified) {
    if (this.revalidatedTags.includes(tag)) return true;
    const item = this.tagsManifest && this.tagsManifest.items[tag];
    return !!(item && item.revalidatedAt && item.revalidatedAt >= (lastModified || Date.now()));
  }

  // ── get/set ────────────────────────────────────────────────────────────────
  async get(...args) {
    const [key, ctx = {}] = args;
    const { tags, softTags, kind } = ctx;
    let data = this.memory.get(key);

    if (!data && kind === "FETCH") data = await this.readFetch(key, tags);
    if (!data && kind !== "FETCH") data = await this.readPage(key);
    if (!data && kind !== "FETCH") data = await this.readSeed(key);

    if (data && this.memory) this.memory.set(key, data);

    if (data && data.value && (data.value.kind === "APP_PAGE" || data.value.kind === "APP_ROUTE")) {
      const header = data.value.headers && data.value.headers[NEXT_CACHE_TAGS_HEADER];
      const cacheTags = typeof header === "string" ? header.split(",") : [];
      if (cacheTags.length) {
        this.loadTagsManifest();
        if (cacheTags.some((t) => this.tagRevalidatedSince(t, data.lastModified))) data = undefined;
      }
    }
    if (data && data.value && data.value.kind === "FETCH") {
      this.loadTagsManifest();
      const combined = [...(tags || []), ...(softTags || [])];
      if (combined.some((t) => this.tagRevalidatedSince(t, data.lastModified))) data = undefined;
    }
    if (this.debug) console.log("[isr-cache] get", key, kind, !!data);
    return data ?? null;
  }

  async set(...args) {
    const [key, data, ctx = {}] = args;
    const entry = { value: data, lastModified: Date.now(), cacheControl: ctx.cacheControl };
    this.memory.set(key, entry);
    if (!this.dir || !data) return;
    try {
      if (data.kind === "FETCH") {
        const body = serialize({ key, lastModified: entry.lastModified, value: { ...data, tags: ctx.tags } });
        this.noteWritten(body.length);
        await this.writeAtomic(this.fetchFile(key), body);
      } else if (data.kind === "APP_PAGE" || data.kind === "APP_ROUTE" || data.kind === "REDIRECT") {
        const body = serialize({ key, lastModified: entry.lastModified, cacheControl: ctx.cacheControl, value: data });
        this.noteWritten(body.length);
        await this.writeAtomic(this.pageFile(key), body);
      }
    } catch (err) {
      console.warn("[isr-cache] skrivfel (fail-open):", key, err && err.code ? err.code : err);
    }
  }

  /**
   * Startar en städning i bakgrunden när mycket skrivits. ⛔ Väntas aldrig in av en request.
   * Räknas FÖRE skrivningen: på en full volym misslyckas den, och då behövs städningen som mest.
   */
  noteWritten(size) {
    writtenSincePrune += diskBytes(size);
    const limit = pruneAfterBytes();
    if (!limit || writtenSincePrune < limit || pruning || process.env.ISR_CACHE_NO_PRUNE) return;
    void this.prune();
  }

  resetRequestCache() {}

  // ── Lagerläsningar ─────────────────────────────────────────────────────────
  async readPage(key) {
    if (!this.dir) return undefined;
    try {
      const parsed = deserialize(await fsp.readFile(this.pageFile(key)));
      if (!parsed || parsed.key !== key || !parsed.value) return undefined;
      return { lastModified: parsed.lastModified, value: parsed.value, cacheControl: parsed.cacheControl };
    } catch {
      return undefined;
    }
  }

  async readFetch(key, tags) {
    if (!this.dir) return undefined;
    try {
      const parsed = deserialize(await fsp.readFile(this.fetchFile(key)));
      if (!parsed || parsed.key !== key || !parsed.value || parsed.value.kind !== "FETCH") return undefined;
      const stored = parsed.value.tags || [];
      if (tags && !tags.every((t) => stored.includes(t))) {
        // Nya taggar på en befintlig post: skriv unionen (samma som FileSystemCache).
        await this.set(key, parsed.value, { tags: [...new Set([...stored, ...tags])] });
      }
      return { lastModified: parsed.lastModified, value: parsed.value };
    } catch {
      return undefined;
    }
  }

  /** Byggets prerenderade filer — läses exakt som FileSystemCache gör. */
  async readSeed(key) {
    if (NO_SEED.test(pathOf(key))) return undefined;
    const base = path.join(this.serverDistDir, "app", pathOf(key));
    let meta;
    try {
      meta = JSON.parse(await fsp.readFile(`${base}.meta`, "utf8"));
    } catch {
      return undefined; // inte prerenderad
    }
    // Filen säger själv vilken nyckel den hör till: två rutter kan annars dela samma väg.
    if (meta.routeCache && meta.routeCache.key && String(key).startsWith("/route-cache/") && meta.routeCache.key !== key) {
      return undefined;
    }
    try {
      const body = await fsp.readFile(`${base}.body`);
      const { mtime } = await fsp.stat(`${base}.body`);
      return {
        lastModified: meta.routeCacheLastModified ?? mtime.getTime(),
        value: { kind: "APP_ROUTE", body, headers: meta.headers, status: meta.status },
        cacheControl: meta.cacheControl,
      };
    } catch {
      /* ingen route-seed */
    }
    try {
      const html = await fsp.readFile(`${base}.html`, "utf8");
      const { mtime } = await fsp.stat(`${base}.html`);
      const rscData = await fsp.readFile(`${base}.rsc`);
      let segmentData;
      if (meta.segmentPaths) {
        segmentData = new Map();
        for (const segment of meta.segmentPaths) {
          try {
            segmentData.set(segment, await fsp.readFile(`${base}.segments${segment}.segment.rsc`));
          } catch {
            /* saknad del ⇒ hämtas dynamiskt, som i Nexts egen cache */
          }
        }
      }
      return {
        lastModified: meta.routeCacheLastModified ?? mtime.getTime(),
        value: {
          kind: "APP_PAGE",
          html,
          rscData,
          postponed: meta.postponed,
          headers: meta.headers,
          status: meta.status,
          segmentData,
        },
        cacheControl: meta.cacheControl,
      };
    } catch {
      return undefined;
    }
  }

  async writeAtomic(file, content) {
    writing.set(file, (writing.get(file) || 0) + 1);
    try {
      await fsp.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      await fsp.writeFile(tmp, content);
      await removing.get(file);
      await fsp.rename(tmp, file);
    } finally {
      const left = writing.get(file) - 1;
      if (left > 0) writing.set(file, left);
      else writing.delete(file);
    }
  }

  /**
   * Åldersgräns och storlekstak för en katalog som hör till det HÄR bygget, äldst skriven först.
   * En fil i taget och bara asynkrona anrop — städningen får aldrig hålla upp en request.
   */
  async trimDir(dir, max, now) {
    let names = [];
    try {
      names = await fsp.readdir(dir);
    } catch {
      /* ingen katalog ännu */
    }
    const live = [];
    let bytes = 0;
    let removed = 0;
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        const st = await fsp.stat(file);
        const age = now - st.mtimeMs;
        const isTmp = name.endsWith(".tmp");
        if (isTmp ? age > TMP_GRACE_MS : age > PAGE_MAX_AGE_MS) {
          if (await removeIfUntouched(file, st.mtimeMs)) removed++;
        } else if (!isTmp) {
          const size = diskBytes(st.size);
          bytes += size;
          live.push({ name, mtimeMs: st.mtimeMs, size });
        }
      } catch {
        /* borta redan */
      }
    }
    if (max && bytes > max) {
      live.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const e of live) {
        if (bytes <= max) break;
        if (await removeIfUntouched(path.join(dir, e.name), e.mtimeMs)) {
          bytes -= e.size;
          removed++;
        }
      }
    }
    return { bytes, removed };
  }

  /**
   * Gamla sidor, döda epoker, andra byggens datacache — och storleksbudgeten.
   * Körs sällan (var 6:e h, en minut efter start och när mycket skrivits), aldrig i request-vägen.
   */
  async prune(now = Date.now()) {
    if (!this.dir || pruning) return { pages: 0, fetchDirs: 0, pageDirs: 0, epochDirs: 0, evicted: 0 };
    pruning = true;
    writtenSincePrune = 0;
    let pages = 0;
    let fetchDirs = 0;
    let pageDirs = 0;
    let epochDirs = 0;
    let evicted = 0;
    try {
      /** Kvarlevande poster, för budgeten nedan. */
      const live = [];
      let bytes = 0;
      for (const name of await fsp.readdir(this.pagesDir())) {
        const file = path.join(this.pagesDir(), name);
        try {
          const st = await fsp.stat(file);
          const age = now - st.mtimeMs;
          // ⛔ En .tmp är en pågående skrivning från en annan request — bara
          // övergivna (gamla) tas. Färdiga sidor tas när de passerat maxåldern.
          const stale = name.endsWith(".tmp") ? age > TMP_GRACE_MS : age > PAGE_MAX_AGE_MS;
          if (stale) {
            if (await removeIfUntouched(file, st.mtimeMs)) pages++;
          } else if (!name.endsWith(".tmp")) {
            bytes += st.size;
            live.push({ file, mtimeMs: st.mtimeMs, size: st.size });
          }
        } catch {
          /* borta redan */
        }
      }
      // Storleksbudget: äldst skriven ryker först. En post som renderats om har
      // ny mtime och överlever alltså längre — mtime är närmaste vi har till "senast
      // använd" utan att skriva en gång per LÄSNING (det hade kostat en I/O per träff).
      const max = pagesMaxBytes();
      if (max && bytes > max) {
        live.sort((a, b) => a.mtimeMs - b.mtimeMs);
        for (const e of live) {
          if (bytes <= max) break;
          if (await removeIfUntouched(e.file, e.mtimeMs)) {
            bytes -= e.size;
            evicted++;
          }
        }
      }
      // Döda epoker (och den GAMLA platta layouten, där epoken bara satt i hashen).
      let epochNames = [];
      try {
        epochNames = await fsp.readdir(this.pagesRoot());
      } catch {
        /* ingen katalog ännu */
      }
      for (const name of epochNames) {
        if (name === PAGE_EPOCH) continue;
        await fsp.rm(path.join(this.pagesRoot(), name), { recursive: true, force: true });
        epochDirs++;
      }
      this.lastPagesBytes = bytes;
      const fetchRoot = path.dirname(this.fetchDir());
      for (const name of await fsp.readdir(fetchRoot)) {
        if (name === this.buildId) continue;
        await fsp.rm(path.join(fetchRoot, name), { recursive: true, force: true });
        fetchDirs++;
      }
      // Andra byggens sidor (icke-produktskal) — de kan aldrig servas igen.
      const pagesRoot = path.dirname(this.buildPagesDir());
      let buildDirs = [];
      try {
        buildDirs = await fsp.readdir(pagesRoot);
      } catch {
        /* inga per-bygge-sidor ännu */
      }
      for (const name of buildDirs) {
        if (name === this.buildId) continue;
        await fsp.rm(path.join(pagesRoot, name), { recursive: true, force: true });
        pageDirs++;
      }
      // Det egna byggets två kataloger — räknas inte in i returvärdet, som gäller de durabla sidorna.
      const own = await this.trimDir(this.buildPagesDir(), buildPagesMaxBytes(), now);
      const data = await this.trimDir(this.fetchDir(), fetchMaxBytes(), now);
      const mb = (n) => Math.round(n / 1048576);
      // Loggas ALLTID: volymens storlek är enda sättet att se att budgeten håller
      // (Railway larmar först vid 80 % och det finns ingen shell in i containern).
      console.log(
        `[isr-cache] rensade ${pages} sidor, ${fetchDirs} gamla datacacher, ${pageDirs} gamla byggens sidor, ` +
          `${epochDirs} döda epoker, ${evicted} över budget — durabla sidor: ` +
          `${Math.round((this.lastPagesBytes || 0) / 1048576)} MB / ${Math.round(pagesMaxBytes() / 1048576)} MB` +
          `, byggets sidor: ${mb(own.bytes)} MB / ${mb(buildPagesMaxBytes())} MB (${own.removed} bort)` +
          `, datacache: ${mb(data.bytes)} MB / ${mb(fetchMaxBytes())} MB (${data.removed} bort)`
      );
    } catch (err) {
      console.warn("[isr-cache] prune misslyckades:", err);
    } finally {
      pruning = false;
    }
    return { pages, fetchDirs, pageDirs, epochDirs, evicted };
  }
}

module.exports = PersistentIsrCache;
module.exports.PersistentIsrCache = PersistentIsrCache;
module.exports.resolveCacheDir = resolveCacheDir;
module.exports.PAGE_EPOCH = PAGE_EPOCH;
module.exports.isDurablePage = isDurablePage;
module.exports.pathOf = pathOf;
module.exports.PAGE_MAX_AGE_MS = PAGE_MAX_AGE_MS;
module.exports.pagesMaxBytes = pagesMaxBytes;
