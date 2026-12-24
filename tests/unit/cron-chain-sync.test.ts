import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * NATTKEDJAN (2026-08-05). Fyra jobb som förut hade var sin cron (02:00 / 04:00 /
 * 05:00 / 05:30) är länkade med `workflow_run` så att de bildar EN sammanhängande
 * körning. Skälet är Neons prismodell: notan är VAKEN TID och varje väckning köper
 * minst 300 s debiterad tid, så fyra spridda starter kostade fyra väckningar.
 *
 * ⛔ LÄNKEN ÄR EN STRÄNG SOM MATCHAS MOT ETT `name:`-FÄLT I EN ANNAN FIL. Byter någon
 *    namn på ett uppströmsjobb bryts kedjan TYST: jobbet slutar helt köra, ingen
 *    körning blir röd, och det syns först när Tradera-priser eller CardTrader-
 *    varianter börjat stå still i flera dygn. Exakt den sortens tysta bortfall som
 *    `bulk-cap-sync.test.ts` finns för — därför samma sorts vakt här.
 *
 * Testet läser filerna som TEXT (js-yaml är inget deklarerat beroende i det här
 * projektet, och en vakt ska inte införa ett).
 */
const DIR = resolve(__dirname, "../../.github/workflows");

const read = (file: string) => readFileSync(resolve(DIR, `${file}.yml`), "utf8").replace(/\r\n/g, "\n");

/** `name: Foo (dagligen)` → "Foo (dagligen)". Första name: på radbörjan är jobbets. */
function workflowName(file: string): string {
  const m = read(file).match(/^name:\s*(.+?)\s*$/m);
  if (!m) throw new Error(`hittade inget name: i ${file}.yml`);
  return m[1].replace(/^["']|["']$/g, "");
}

/** `workflows: ["Foo"]` → "Foo". */
function upstreamName(file: string): string {
  const m = read(file).match(/^\s*workflows:\s*\[\s*["'](.+?)["']\s*\]/m);
  if (!m) throw new Error(`hittade ingen workflow_run-uppströmslänk i ${file}.yml`);
  return m[1];
}

// Kedjan, i ordning. Varje par är (jobb, dess uppströmsjobb).
// ⛔ HÖGST TRE LED: GitHub fyrar `workflow_run` max tre nivåer djupt från roten.
// Ett fjärde led fyrar ALDRIG och felet är helt tyst — tradera-sold-sweep låg som
// led 4 i två månader med noll körningar (upptäckt 2026-08-12). Ska ett nytt jobb
// in i nattfönstret läggs det som ett STEG i ett befintligt led, aldrig som länk 4.
const CHAIN: [downstream: string, upstream: string][] = [
  ["tradera-sweep", "scrape-all"],
  ["cardtrader-refresh", "tradera-sweep"],
  ["tradera-sold-sync", "cardtrader-refresh"],
];

/** Körningen som startade ett led, så som `github.event.workflow_run` beskriver den. */
interface UpstreamRun {
  event: string;
  conclusion: string;
}

/** Jobbets `if:` (jobbnivå, inte stegnivå). */
function jobCondition(file: string): string {
  const m = read(file).match(/^jobs:\n {2}[\w-]+:\n(?: {4}#.*\n)* {4}if: (.+)$/m);
  if (!m) throw new Error(`hittade inget if: på jobbet i ${file}.yml`);
  return m[1];
}

/**
 * Räknar ut villkoret i stället för att jämföra text: det är UTFALLET som inte får bli fel.
 * GitHubs uttryck och JavaScript betyder samma sak så länge villkoret bara består av
 * `github.*`, strängar i enkla citattecken, startsWith() och ! && || == !=. Det kontrolleras först.
 */
function jobRuns(file: string, eventName: string, upstream?: UpstreamRun): boolean {
  const condition = jobCondition(file);
  const rest = condition.replace(/'[^']*'|\bstartsWith\b|\bgithub(?:\.\w+)+/g, "");
  expect(rest).toMatch(/^[\s()!&|=,]*$/);
  const github = { event_name: eventName, event: { workflow_run: upstream } };
  const startsWith = (s: string, prefix: string) => s.toLowerCase().startsWith(prefix.toLowerCase());
  return Boolean(new Function("github", "startsWith", `return (${condition});`)(github, startsWith));
}

/**
 * Spelar upp kedjan: varje led ser föregående leds händelse och utfall, och ett led som
 * hoppas över avslutas som "skipped". Returnerar leden som faktiskt körde.
 */
function playChain(start: UpstreamRun, outcome: string, links = CHAIN): string[] {
  const ran: string[] = [];
  let upstream = start;
  for (const [file] of links) {
    const runs = jobRuns(file, "workflow_run", upstream);
    if (runs) ran.push(file);
    upstream = { event: "workflow_run", conclusion: runs ? outcome : "skipped" };
  }
  return ran;
}

describe("nattkedjan av GitHub-workflows", () => {
  it.each(CHAIN)("%s pekar på %s:s faktiska name:", (downstream, upstream) => {
    expect(upstreamName(downstream)).toBe(workflowName(upstream));
  });

  // Bara kedjans FÖRSTA länk får ha en klocka. Får ett nedströmsjobb tillbaka sin
  // egen cron är vi tillbaka i fyra väckningar utan att någon märker det.
  it.each(CHAIN.map(([d]) => d))("%s har ingen egen schedule kvar", (file) => {
    expect(read(file)).not.toMatch(/^\s*schedule:/m);
  });

  it("scrape-all är den enda klockstyrda starten i kedjan", () => {
    expect(read("scrape-all")).toMatch(/^\s*- cron: "0 2 \* \* \*"/m);
  });

  // ⛔ Ingen `conclusion`-grind på success: jobben är oberoende och delar bara tidsfönster. Med
  // en success-grind hade ett misslyckat Tradera-svep tyst dödat de två efterföljande
  // jobben — en synlig röd körning utbytt mot två osynligt uteblivna.
  it.each(CHAIN.map(([d]) => d))("%s körs oavsett hur uppströmsjobbet slutade", (file) => {
    expect(read(file)).toMatch(/types:\s*\[completed\]/);
    // Enda tillåtna jämförelsen är != 'skipped' (en främmande körnings överhopp, se nedan).
    expect(read(file).replace(/workflow_run\.conclusion != 'skipped'/g, "")).not.toMatch(/workflow_run\.conclusion/);
  });

  it.each(["success", "failure", "cancelled", "timed_out", "startup_failure"])(
    "hela kedjan körs även när varje jobb slutar som %s",
    (outcome) => {
      const all = CHAIN.map(([d]) => d);
      expect(playChain({ event: "schedule", conclusion: outcome }, outcome)).toEqual(all);
      expect(playChain({ event: "workflow_dispatch", conclusion: outcome }, outcome)).toEqual(all);
    }
  );

  // `workflows:` matchar bara på namnet, så en pull request från en fork kan bära ett eget
  // workflow som heter likadant som vilket led som helst. Inget led får då köra, och överhoppet
  // får inte se ut som en äkta start för nästa led.
  it.each(["pull_request", "pull_request_target", "pull_request_review", "pull_request_review_comment"])(
    "en främmande %s-körning med rätt namn startar inget led",
    (event) => {
      CHAIN.forEach((_, i) => {
        for (const conclusion of ["success", "failure", "action_required"]) {
          expect(playChain({ event, conclusion }, "success", CHAIN.slice(i))).toEqual([]);
        }
      });
    }
  );

  it.each(CHAIN.map(([d]) => d))("%s: en manuell start passerar villkoret", (file) => {
    expect(jobRuns(file, "workflow_dispatch")).toBe(true);
  });

  // Ett jobbvillkor på roten hade kunnat ge "skipped" en äkta natt, och då stannar kedjan tyst.
  it("scrape-all har inget villkor på jobbnivå", () => {
    expect(read("scrape-all")).not.toMatch(/^ {4}if:/m);
  });

  it("inget annat workflow lyssnar på workflow_run utan att stå i kedjan", () => {
    const listeners = readdirSync(DIR)
      .filter((f) => /^\s*workflow_run:/m.test(readFileSync(resolve(DIR, f), "utf8")))
      .map((f) => f.replace(/\.ya?ml$/, ""));
    expect(listeners.sort()).toEqual(CHAIN.map(([d]) => d).sort());
  });

  it("tradera-sold-sync behåller sitt manuella val av steg", () => {
    const yml = read("tradera-sold-sync");
    expect(yml).toMatch(/^ {6}steg:\n(?: {8}.*\n)*? {8}options: \[allt, graderade-begarda\]$/m);
    expect(yml.match(/inputs\.steg != 'graderade-begarda'/g)?.length).toBe(3);
  });

  it.each(CHAIN.map(([d]) => d))("%s går fortfarande att köra manuellt", (file) => {
    expect(read(file)).toMatch(/^\s*workflow_dispatch:/m);
  });

  // Sålt-svepet är ett STEG i led 3, inte ett eget kedjeled — se kedjegränsen ovan.
  describe("tradera-sold-sweep (led 3-steget, aldrig länk 4)", () => {
    it("tradera-sold-sync kör svepet som sista steg", () => {
      expect(read("tradera-sold-sync")).toMatch(/scripts\/tradera-sold-sweep\.ts/);
    });

    it("tradera-sold-sweep.yml har varken workflow_run eller schedule", () => {
      // En workflow_run här vore länk 4 — den fyrar aldrig, och bortfallet är tyst.
      // En egen schedule vore en femte Neon-väckning.
      expect(read("tradera-sold-sweep")).not.toMatch(/^\s*workflow_run:/m);
      expect(read("tradera-sold-sweep")).not.toMatch(/^\s*schedule:/m);
    });
  });
});
