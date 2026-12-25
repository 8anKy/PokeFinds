/**
 * Persistent ISR-cache (server/cache-handler.cjs) — kontraktet mot Next 14.2 och
 * de två regler som gör den säker över deployer:
 *   · PAGE-poster för PRODUKTSKALEN överlever ett byggbyte (det är hela poängen),
 *   · alla ANDRA sidor gör det INTE (Nexts klient tvingar annars en hel
 *     omladdning per navigering mellan två byggens sidor — 2026-09-06),
 *   · FETCH-poster gör det INTE (datans form följer koden).
 * Plus tagg-invalidering (revalidateTag/revalidatePath) och fail-open utan volym.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const handlerPath = path.resolve(__dirname, "../../server/cache-handler.cjs");
const syncPath = path.resolve(__dirname, "../../server/isr-static-sync.cjs");
const { PAGE_EPOCH } = require(handlerPath) as { PAGE_EPOCH: string };

type Handler = {
  get: (key: string, ctx?: Record<string, unknown>) => Promise<{ lastModified: number; value: unknown } | null>;
  set: (key: string, data: unknown, ctx?: Record<string, unknown>) => Promise<void>;
  revalidateTag: (tags: string | string[]) => Promise<void>;
  prune: (now?: number) => Promise<{
    pages: number;
    fetchDirs: number;
    pageDirs: number;
    epochDirs: number;
    evicted: number;
  }>;
};

let tmp: string;
let distA: string;
let distB: string;

function makeDist(buildId: string): string {
  const dir = path.join(tmp, `dist-${buildId}`, "server");
  fs.mkdirSync(path.join(dir, "app"), { recursive: true });
  fs.writeFileSync(path.join(dir, "..", "BUILD_ID"), buildId);
  return dir;
}

/** Ny "process": modulen laddas om så minnes-LRU + tags-manifest börjar tomma. */
function load(serverDistDir: string, extra: Record<string, unknown> = {}): Handler {
  delete require.cache[require.resolve(handlerPath)];
  const Ctor = require(handlerPath);
  return new Ctor({ serverDistDir, maxMemoryCacheSize: 1024 * 1024, _appDir: true, experimental: {}, ...extra });
}

/** Samma process, ny instans — så som Next skapar en hanterare PER REQUEST. */
function reinstantiate(serverDistDir: string): Handler {
  const Ctor = require(handlerPath);
  return new Ctor({ serverDistDir, maxMemoryCacheSize: 1024 * 1024, _appDir: true, experimental: {} });
}

const page = (html: string, tags?: string) => ({
  kind: "PAGE",
  html,
  pageData: "rsc",
  headers: tags ? { "x-next-cache-tags": tags } : undefined,
  status: 200,
});

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "isr-cache-"));
  process.env.ISR_CACHE_DIR = path.join(tmp, "vol");
  process.env.ISR_CACHE_NO_PRUNE = "1";
  distA = makeDist("buildA");
  distB = makeDist("buildB");
});

afterEach(() => {
  delete process.env.ISR_CACHE_DIR;
  delete process.env.ISR_CACHE_NO_PRUNE;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("PersistentIsrCache", () => {
  it("minne och tagg-manifest delas mellan instanser i samma process (Next skapar en per request)", async () => {
    delete process.env.ISR_CACHE_DIR; // utan volym: BARA minnet kan ge träff
    const first = load(distA);
    await first.set("/sv/produkter/req1", page("R1"));
    const second = reinstantiate(distA);
    expect((await second.get("/sv/produkter/req1", { kindHint: "app" }))?.value).toMatchObject({ html: "R1" });
    // Tagg-manifestet är också delat: en revalidering i EN instans syns i nästa.
    await new Promise((r) => setTimeout(r, 5));
    await first.set("/sv/produkter/req2", page("R2", "_N_T_/sv/produkter/req2"));
    await new Promise((r) => setTimeout(r, 5));
    await second.revalidateTag("_N_T_/sv/produkter/req2");
    expect(await reinstantiate(distA).get("/sv/produkter/req2", { kindHint: "app" })).toBeNull();
  });

  it("prune rör aldrig en färsk .tmp (pågående skrivning), bara övergivna", async () => {
    const a = load(distA);
    const pagesDir = path.join(process.env.ISR_CACHE_DIR!, "v1", "pages", PAGE_EPOCH);
    fs.mkdirSync(pagesDir, { recursive: true });
    fs.writeFileSync(path.join(pagesDir, "fresh.gz.1.tmp"), "x");
    fs.writeFileSync(path.join(pagesDir, "abandoned.gz.2.tmp"), "x");
    const old = new Date(Date.now() - 60 * 60 * 1000);
    fs.utimesSync(path.join(pagesDir, "abandoned.gz.2.tmp"), old, old);
    expect(await a.prune()).toEqual({ pages: 1, fetchDirs: 0, pageDirs: 0, epochDirs: 0, evicted: 0 });
    expect(fs.existsSync(path.join(pagesDir, "fresh.gz.1.tmp"))).toBe(true);
  });

  it("skriver en PAGE till volymen och läser den i en NY process/bygge", async () => {
    const a = load(distA);
    await a.set("/sv/produkter/x", page("<html>A</html>"));
    const b = load(distB); // nytt bygge, tomt minne
    const hit = await b.get("/sv/produkter/x", { kindHint: "app" });
    expect(hit?.value).toMatchObject({ kind: "PAGE", html: "<html>A</html>" });
  });

  it("en icke-produktsida delas INTE mellan byggen — klienten får aldrig två byggens RSC", async () => {
    // Forumet/flikarna cachade av bygge A och servade under bygge B gav en hel
    // omladdning vid varje flikbyte i appen (buildId-jämförelsen i Nexts router).
    const a = load(distA);
    await a.set("/sv/forum", page("<html>forum A</html>"));
    await a.set("/en/sets", page("<html>sets A</html>"));
    expect((await load(distA).get("/sv/forum", { kindHint: "app" }))?.value).toMatchObject({ html: "<html>forum A</html>" });
    const b = load(distB);
    expect(await b.get("/sv/forum", { kindHint: "app" })).toBeNull();
    expect(await b.get("/en/sets", { kindHint: "app" })).toBeNull();
  });

  it("bara /<locale>/produkter/<slug> räknas som produktskal", () => {
    const { isDurablePage } = require(handlerPath);
    for (const k of ["/sv/produkter/x", "/en/produkter/30th-celebration-booster-bundle"]) expect(isDurablePage(k)).toBe(true);
    for (const k of ["/sv/produkter", "/en/produkter", "/sv/forum", "/sv/sets/sv1", "/sv/produkter/x/y", "/sv/om"])
      expect(isDurablePage(k)).toBe(false);
  });

  it("FETCH-poster (unstable_cache) delas INTE mellan byggen", async () => {
    const a = load(distA);
    await a.set("fetchkey", { kind: "FETCH", data: { body: "1" }, revalidate: 60 }, { tags: ["priser"] });
    expect((await load(distA).get("fetchkey", { kindHint: "fetch", tags: ["priser"] }))?.value).toMatchObject({
      kind: "FETCH",
    });
    expect(await load(distB).get("fetchkey", { kindHint: "fetch", tags: ["priser"] })).toBeNull();
  });

  it("revalidateTag gör en taggad PAGE till miss (blockerande omrendering), även efter omstart", async () => {
    const a = load(distA);
    await a.set("/sv/sets/x", page("S", "_N_T_/[locale]/sets/[id]/page,_N_T_/sv/sets/x"));
    await new Promise((r) => setTimeout(r, 5));
    await a.revalidateTag("_N_T_/[locale]/sets/[id]/page");
    expect(await a.get("/sv/sets/x", { kindHint: "app" })).toBeNull();
    // manifestet ligger på volymen → gäller även för nästa process
    expect(await load(distA).get("/sv/sets/x", { kindHint: "app" })).toBeNull();
  });

  it("revalidateTag på datataggen tömmer FETCH men rör inte otaggade sidor", async () => {
    const a = load(distA);
    await a.set("/sv/produkter/y", page("P"));
    await a.set("f2", { kind: "FETCH", data: { body: "2" }, revalidate: 60 }, { tags: ["priser"] });
    await new Promise((r) => setTimeout(r, 5));
    await a.revalidateTag(["priser"]);
    expect(await a.get("f2", { kindHint: "fetch", tags: ["priser"] })).toBeNull();
    expect((await a.get("/sv/produkter/y", { kindHint: "app" }))?.value).toMatchObject({ html: "P" });
  });

  it("läser byggets prerenderade filer som seed när volymen saknar posten", async () => {
    fs.mkdirSync(path.join(distA, "app", "sv"), { recursive: true });
    fs.writeFileSync(path.join(distA, "app", "sv", "om.html"), "<html>om</html>");
    fs.writeFileSync(path.join(distA, "app", "sv", "om.rsc"), "rsc-om");
    const a = load(distA);
    const hit = await a.get("/sv/om", { kindHint: "app" });
    expect(hit?.value).toMatchObject({ kind: "PAGE", html: "<html>om</html>", pageData: "rsc-om" });
  });

  it("prune tar gamla sidor och andra byggens datacache + sidor, aldrig det egna byggets", async () => {
    const a = load(distA);
    await a.set("/sv/produkter/old", page("old"));
    await a.set("/sv/forum", page("forum A"));
    await a.set("fa", { kind: "FETCH", data: {}, revalidate: 60 }, { tags: [] });
    const b = load(distB);
    await b.set("fb", { kind: "FETCH", data: {}, revalidate: 60 }, { tags: [] });
    await b.set("/sv/forum", page("forum B"));
    const r = await b.prune(Date.now() + 60 * 24 * 3600 * 1000);
    expect(r).toEqual({ pages: 1, fetchDirs: 1, pageDirs: 1, epochDirs: 0, evicted: 0 });
    expect(await b.get("fb", { kindHint: "fetch", tags: [] })).not.toBeNull();
    expect((await b.get("/sv/forum", { kindHint: "app" }))?.value).toMatchObject({ html: "forum B" });
  });

  // ⛔ 2026-09-10: volymen gick till 80 % (4 av 5 GB) på tolv dygn. Två orsaker,
  // ett test var: en epok-bump lämnade hela förra generationen oigenkännlig på disk
  // (den låg kvar tills den blev PAGE_MAX_AGE gammal), och den durabla cachen har
  // inget tak alls — ~63 600 produktvägar × ~90 KB ryms inte i volymen ens vid EN epok.
  it("prune tar döda epoker OCH den gamla platta layouten, aldrig den egna epoken", async () => {
    const a = load(distA);
    await a.set("/sv/produkter/lever", page("lever"));
    const pagesRoot = path.join(process.env.ISR_CACHE_DIR!, "v1", "pages");
    fs.mkdirSync(path.join(pagesRoot, "3"), { recursive: true });
    fs.writeFileSync(path.join(pagesRoot, "3", "dead.gz"), "gammal epok");
    fs.writeFileSync(path.join(pagesRoot, "platt.gz"), "gammal layout"); // epoken satt bara i hashen
    const r = await a.prune();
    expect(r.epochDirs).toBe(2);
    expect(fs.existsSync(path.join(pagesRoot, "3"))).toBe(false);
    expect(fs.existsSync(path.join(pagesRoot, "platt.gz"))).toBe(false);
    expect((await a.get("/sv/produkter/lever", { kindHint: "app" }))?.value).toMatchObject({ html: "lever" });
  });

  it("prune håller den durabla katalogen under budgeten och tar äldst skriven först", async () => {
    try {
      const a = load(distA);
      for (const slug of ["a", "b", "c"]) await a.set(`/sv/produkter/${slug}`, page("x".repeat(4000)));
      const dir = path.join(process.env.ISR_CACHE_DIR!, "v1", "pages", PAGE_EPOCH);
      const files = fs.readdirSync(dir).sort();
      // Entydig ålder: files[0] äldst, files[2] nyast (namnen är hashar, inte ordning).
      files.forEach((f, i) => {
        const t = new Date(Date.now() - (3 - i) * 60_000);
        fs.utimesSync(path.join(dir, f), t, t);
      });
      const sizes = files.map((f) => fs.statSync(path.join(dir, f)).size);
      // Budget = precis de två nyaste ⇒ exakt den äldsta ska ryka.
      process.env.ISR_PAGES_MAX_MB = String((sizes[1] + sizes[2]) / 1048576);
      expect(await a.prune()).toMatchObject({ evicted: 1 });
      const kvar = fs.readdirSync(dir);
      expect(kvar).not.toContain(files[0]);
      expect(kvar).toContain(files[2]);
    } finally {
      delete process.env.ISR_PAGES_MAX_MB;
    }
  });

  // ⛔ 2026-12-24: påhittade adresser och sökord blev varsin fil i två kataloger utan tak —
  // vem som helst kunde fylla volymen med en slinga.
  const buildDir = () => path.join(process.env.ISR_CACHE_DIR!, "v1", "pages-by-build", "buildA");
  const fetchDir = () => path.join(process.env.ISR_CACHE_DIR!, "v1", "fetch", "buildA");
  const pagesDir = () => path.join(process.env.ISR_CACHE_DIR!, "v1", "pages", PAGE_EPOCH);
  /** Ger filerna entydig ålder i namnordning: [0] äldst. */
  const ageInOrder = (dir: string) => {
    const files = fs.readdirSync(dir).sort();
    files.forEach((f, i) => {
      const t = new Date(Date.now() - (files.length - i) * 60_000);
      fs.utimesSync(path.join(dir, f), t, t);
    });
    return files;
  };
  const BUDGETS = ["ISR_BUILD_PAGES_MAX_MB", "ISR_FETCH_MAX_MB", "ISR_PRUNE_AFTER_MB"];
  const mb = (blocks: number) => String((blocks * 4096) / 1048576);
  const data = { kind: "FETCH", data: { body: "1" }, revalidate: 60 };

  it("prune håller byggets sidor och datacachen under var sitt tak, äldst först, utan att röra produktskalen", async () => {
    try {
      const a = load(distA);
      for (let i = 0; i < 5; i++) {
        await a.set(`/sv/sets/pahittat-${i}`, page("x"));
        await a.set(`sokord-${i}`, data, { tags: [] });
        await a.set(`/sv/produkter/${i}`, page("x"));
      }
      const pages = ageInOrder(buildDir());
      const fetches = ageInOrder(fetchDir());
      // Små poster räknas som hela block (4 kB), annars hade ett tak på 500 MB rymt miljontals filer.
      process.env.ISR_BUILD_PAGES_MAX_MB = mb(2);
      process.env.ISR_FETCH_MAX_MB = mb(3);
      expect(await a.prune()).toEqual({ pages: 0, fetchDirs: 0, pageDirs: 0, epochDirs: 0, evicted: 0 });
      expect(fs.readdirSync(buildDir()).sort()).toEqual(pages.slice(3));
      expect(fs.readdirSync(fetchDir()).sort()).toEqual(fetches.slice(2));
      expect(fs.readdirSync(pagesDir())).toHaveLength(5);
    } finally {
      for (const k of BUDGETS) delete process.env[k];
    }
  });

  it("prune tar det egna byggets uråldriga poster och övergivna .tmp, aldrig en pågående skrivning", async () => {
    const a = load(distA);
    await a.set("/sv/om", page("gammal"));
    await a.set("farsk", data, { tags: [] });
    const [old] = fs.readdirSync(buildDir());
    const ancient = new Date(Date.now() - 36 * 24 * 3600 * 1000);
    fs.utimesSync(path.join(buildDir(), old), ancient, ancient);
    fs.writeFileSync(path.join(fetchDir(), "pagar.gz.1.tmp"), "x");
    fs.writeFileSync(path.join(fetchDir(), "overgiven.gz.2.tmp"), "x");
    fs.utimesSync(path.join(fetchDir(), "overgiven.gz.2.tmp"), ancient, ancient);
    await a.prune();
    expect(fs.readdirSync(buildDir())).toEqual([]);
    const kvar = fs.readdirSync(fetchDir());
    expect(kvar).toContain("pagar.gz.1.tmp");
    expect(kvar).not.toContain("overgiven.gz.2.tmp");
    expect(kvar).toHaveLength(2);
  });

  it("en post som skrivs om medan prune raderar den finns kvar efteråt", async () => {
    const fsp = require("node:fs/promises") as typeof import("node:fs/promises");
    const { unlink, rename } = fsp;
    try {
      const a = load(distA);
      await a.set("/sv/forum", page("gammal"));
      ageInOrder(buildDir());
      process.env.ISR_BUILD_PAGES_MAX_MB = "0.0001";
      // Skrivningen börjar precis när raderingen är på väg och hade annars hunnit före den.
      let write: Promise<void> | undefined;
      fsp.unlink = async (file) => {
        write ??= a.set("/sv/forum", page("ny"));
        await new Promise((r) => setTimeout(r, 40));
        return unlink(file);
      };
      await a.prune();
      fsp.unlink = unlink;
      await write;
      expect(write).toBeDefined();
      expect((await load(distA).get("/sv/forum", { kindHint: "app" }))?.value).toMatchObject({ html: "ny" });

      // Och tvärtom: skrivningen har redan börjat ⇒ prune hoppar över filen.
      // Skrivningen hålls öppen tills prune är klar: hann den bli färdig före var filen en vanlig
      // post över det nästan tomma taket, och då är det rätt att den raderas (föll så i CI 12-25).
      let finish = () => {};
      const pruned = new Promise<void>((r) => (finish = r));
      fsp.rename = async (from, to) => {
        await pruned;
        return rename(from, to);
      };
      const pending = a.set("/sv/forum", page("nyast"));
      await a.prune();
      expect(fs.readdirSync(buildDir()).filter((n) => !n.endsWith(".tmp"))).toHaveLength(1);
      finish();
      await pending;
      expect((await load(distA).get("/sv/forum", { kindHint: "app" }))?.value).toMatchObject({ html: "nyast" });
    } finally {
      fsp.unlink = unlink;
      fsp.rename = rename;
      for (const k of BUDGETS) delete process.env[k];
    }
  });

  it("mycket skrivet ⇒ städning i bakgrunden, utan att vänta sex timmar och utan att fördröja set()", async () => {
    try {
      const a = load(distA);
      delete process.env.ISR_CACHE_NO_PRUNE;
      process.env.ISR_FETCH_MAX_MB = mb(4);
      process.env.ISR_PRUNE_AFTER_MB = mb(10);
      // Räknaren är modulglobal: Next skapar en ny hanterare per request.
      for (let i = 0; i < 9; i++) await reinstantiate(distA).set(`k${i}`, data, { tags: [] });
      expect(fs.readdirSync(fetchDir())).toHaveLength(9);
      for (let i = 9; i < 40; i++) await reinstantiate(distA).set(`k${i}`, data, { tags: [] });
      await vi.waitFor(() => expect(fs.readdirSync(fetchDir()).length).toBeLessThan(20));
      expect(await a.get("k39", { kindHint: "fetch", tags: [] })).not.toBeNull();
    } finally {
      (require(handlerPath) as { _resetShared: () => void })._resetShared();
      for (const k of BUDGETS) delete process.env[k];
    }
  });

  it("utan volym: fail-open (bara minne + seed), ingen kastning", async () => {
    delete process.env.ISR_CACHE_DIR;
    const a = load(distA);
    await a.set("/sv/produkter/z", page("Z"));
    expect((await a.get("/sv/produkter/z", { kindHint: "app" }))?.value).toMatchObject({ html: "Z" });
    expect(await load(distA).get("/sv/produkter/z", { kindHint: "app" })).toBeNull();
  });
});

describe("syncStaticAssets", () => {
  it("återställer gamla chunks in i bygget, arkiverar nya och rensar bara gamla som bygget saknar", () => {
    const { syncStaticAssets } = require(syncPath) as {
      syncStaticAssets: (o: { cacheDir: string; buildStaticDir: string; now?: number }) => {
        restored: number;
        archived: number;
        pruned: number;
        bytes: number;
      };
    };
    const cacheDir = path.join(tmp, "vol");
    const buildStatic = path.join(tmp, "next-static");
    fs.mkdirSync(path.join(buildStatic, "chunks"), { recursive: true });
    fs.writeFileSync(path.join(buildStatic, "chunks", "new-abc.js"), "new");
    // Volymen har en gammal chunk (annat bygge) och en uråldrig som ska bort.
    fs.mkdirSync(path.join(cacheDir, "static", "chunks"), { recursive: true });
    fs.writeFileSync(path.join(cacheDir, "static", "chunks", "old-def.js"), "old");
    fs.writeFileSync(path.join(cacheDir, "static", "chunks", "ancient-000.js"), "ancient");
    const ancient = new Date(Date.now() - 100 * 24 * 3600 * 1000);
    fs.utimesSync(path.join(cacheDir, "static", "chunks", "ancient-000.js"), ancient, ancient);

    const r = syncStaticAssets({ cacheDir, buildStaticDir: buildStatic });
    expect(r).toMatchObject({ restored: 1, archived: 1, pruned: 1 });
    expect(r.bytes).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(buildStatic, "chunks", "old-def.js"))).toBe(true);
    expect(fs.existsSync(path.join(cacheDir, "static", "chunks", "new-abc.js"))).toBe(true);
    expect(fs.existsSync(path.join(cacheDir, "static", "chunks", "ancient-000.js"))).toBe(false);
    // ⛔ En chunk som fortfarande finns i bygget rensas aldrig, hur gammal den än är.
    fs.utimesSync(path.join(cacheDir, "static", "chunks", "new-abc.js"), ancient, ancient);
    expect(syncStaticAssets({ cacheDir, buildStaticDir: buildStatic }).pruned).toBe(0);
  });
});
