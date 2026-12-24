import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { maskEmail, maskEmails, maskError, publicDomains } from "@/lib/log-mask";

const db = vi.hoisted(() => ({ findMany: vi.fn(), update: vi.fn() }));
const mail = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { user: db } }));
vi.mock("@/lib/mailer", () => mail);

import { runProExpiryNotice } from "@/jobs/pro-expiry-notice";

/**
 * Repot är publikt, och det är Actions-loggarna också. Veckobrevets torrkörning skrev en rad per
 * mottagare med hela adressen, och Discord-inbjudan skrev adress och namn. Vakten läser källkoden,
 * för nästa utskick skrivs genom att kopiera ett gammalt.
 */
const ROOT = resolve(__dirname, "../..");

describe("maskEmail / maskEmails / maskError", () => {
  it("visar första tecknet och toppdomänen, aldrig resten", () => {
    expect(maskEmail("anna.testsson@example.com")).toBe("a***@e***.com");
    expect(maskEmail("a@b.example.se")).toBe("a***@b***.se");
  });

  it("något som inte är en adress avslöjar inget", () => {
    expect(maskEmail("")).toBe("***");
    expect(maskEmail("anna")).toBe("***");
    expect(maskEmail("@example.com")).toBe("***");
  });

  it("maskar varje adress i en text och lämnar användar-id:n orörda", () => {
    expect(maskEmails('422 {"to":"anna@example.com"} <bo+x@example.se>.')).toBe(
      '422 {"to":"a***@e***.com"} <b***@e***.se>.'
    );
    expect(maskEmails("--only=cm0abc123 --only=åsa@exämple.se")).toBe("--only=cm0abc123 --only=å***@e***.se");
  });

  it("rör inte paketversioner och sökvägar i en stackspårning", () => {
    const line = "at send (/app/node_modules/@prisma/client/x.js:1:2) paket@1.2.3";
    expect(maskEmails(line)).toBe(line);
  });

  it("felet behåller meddelande och stack men inte adressen", () => {
    const text = maskError(new Error("Resend 422: anna@example.com avvisad"));
    expect(text).toContain("Error: Resend 422: a***@e***.com avvisad");
    expect(text).toContain("\n    at ");
    expect(maskError("anna@example.com")).toBe("a***@e***.com");
  });
});

describe("publicDomains", () => {
  const at = (domain: string, n: number) => Array.from({ length: n }, (_, i) => `person${i}@${domain}`);

  it("en egen domän skrivs aldrig ut, stora leverantörer alltid", () => {
    const emails = [...at("gmail.com", 3), "x@fornamnefternamn.se", ...at("litet-ab.se", 2), "y@Hotmail.se"];
    expect(publicDomains(emails)).toEqual(["gmail.com (3)", "hotmail.se (1)", "övriga (3)"]);
  });

  it("en okänd domän syns från tre adresser", () => {
    expect(publicDomains(at("skolan.se", 2))).toEqual(["övriga (2)"]);
    expect(publicDomains(at("skolan.se", 3))).toEqual(["skolan.se (3)"]);
  });

  it("det som inte får plats räknas också som övriga, så summan stämmer", () => {
    const emails = ["gmail.com", "hotmail.com", "outlook.com"].flatMap((d, i) => at(d, 5 - i));
    expect(publicDomains(emails, 2)).toEqual(["gmail.com (5)", "hotmail.com (4)", "övriga (3)"]);
    expect(publicDomains([])).toEqual([]);
  });

  it("nattens registreringsrapport går genom den, aldrig genom den råa topplistan", () => {
    const source = readFileSync(resolve(ROOT, "scripts/signup-verification-report.ts"), "utf8");
    expect(source).toContain("publicDomains(");
    expect(consoleCalls(source).filter((c) => c.call.includes("topDomains"))).toEqual([]);
  });
});

describe("pro-expiry-notice", () => {
  afterEach(() => vi.restoreAllMocks());

  it("loggar id och maskad adress när ett mejl faller, även när felet citerar adressen", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const now = new Date("2026-12-24T03:00:00Z");
    db.findMany.mockResolvedValue([
      {
        id: "user_1",
        name: "Anna",
        email: "anna@example.com",
        role: "USER",
        planTier: "FREE",
        bonusProUntil: new Date("2026-12-26T03:00:00Z"),
        stripeProUntil: null,
        notificationSettings: {},
      },
    ]);
    mail.sendMail.mockRejectedValue(new Error("Resend 422: anna@example.com"));

    const result = await runProExpiryNotice(now);

    expect(result.failed).toBe(1);
    expect(db.update).not.toHaveBeenCalled();
    const logged = error.mock.calls.flat().map(String).join("\n");
    expect(logged).toContain("user_1 (a***@e***.com)");
    expect(logged).not.toContain("anna@example.com");
  });
});

/** Alla .ts/.mjs under en katalog, relativt repots rot med snedstreck framåt. */
function sources(dir: string): string[] {
  return readdirSync(resolve(ROOT, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(?:ts|mjs)$/.test(f) && !f.includes("node_modules"))
    .map((f) => join(dir, f).replace(/\\/g, "/"));
}

/** Positionen strax efter parentesen eller klammern som stänger den på `start`. */
function closing(source: string, start: number): number {
  const [open, close] = source[start] === "(" ? "()" : "{}";
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    if (source[i] === open) depth++;
    else if (source[i] === close && --depth === 0) return i + 1;
  }
  return source.length;
}

/** Varje console-anrop, även över flera rader: från parentesen till dess motsvarighet. */
function consoleCalls(source: string): { line: number; call: string }[] {
  return [...source.matchAll(/console\.(?:log|error|warn|info|debug)\(/g)].map((m) => ({
    line: source.slice(0, m.index).split("\n").length,
    call: source.slice(m.index, closing(source, m.index + m[0].length - 1)),
  }));
}

/** Adressen rakt av: `u.email`, `input.to` eller `${email}` som inte går genom maskEmail(). */
const leaksAddress = (call: string) =>
  /\.email\b|\binput\.to\b|\$\{\s*email\s*\}/.test(call.replace(/maskEmails?\([^()]*\)/g, ""));

/** Console-anrop i ett catch-block som skriver ut det fångade felet utan maskError(). */
function rawErrorLogs(source: string): string[] {
  return [...source.matchAll(/\bcatch \((\w+)[^)]*\) \{/g)].flatMap((m) => {
    const block = source.slice(m.index, closing(source, m.index + m[0].length - 1));
    const raw = new RegExp(`(?:[,(]|\\$\\{)\\s*${m[1]}\\s*(?:[,)}.?]|instanceof\\b)`);
    return consoleCalls(block)
      .map((c) => c.call)
      .filter((call) => raw.test(call.replace(/mask(?:Error|Emails?)\([^()]*\)/g, "")));
  });
}

/**
 * Dragningen skriver vinnarens adress, för ägaren ska kunna nå hen. Den körs bara för hand mot
 * prod från den egna datorn; testet nedan ser till att inget workflow börjar köra den.
 */
const LOCAL_ONLY = ["scripts/giveaway-draw.ts"];

/** Tjänster som bara appen kör. Railways logg är inte publik; testet nedan håller jobben borta. */
const WEB_ONLY = ["src/services/invites.ts", "src/services/oauth-account.ts", "src/services/trial-messages.ts"];

describe("ingen adress i loggen från scripts/, src/jobs/ och det jobben kör", () => {
  const jobs = [...sources("scripts"), ...sources("src/jobs")];
  // Larmjobben skickar via src/services/notifications.ts, så tjänsterna skriver i samma publika logg.
  const files = [...jobs, ...sources("src/services"), "src/lib/mailer.ts"];

  it("vakten känner igen läckan och släpper det maskade", () => {
    expect(leaksAddress("console.log(`  ${user.email}`)")).toBe(true);
    expect(leaksAddress("console.log(email, `${email}`)")).toBe(true);
    expect(leaksAddress("console.log(`${maskEmail(user.email)}`)")).toBe(false);
    expect(leaksAddress("console.log(users.filter((u) => u.emailVerifiedAt).length)")).toBe(false);
    expect(leaksAddress("console.error(`till ${input.to}`)")).toBe(true);
    const raw = ['console.error("a", e)', "console.error(`${String(e)}`)", 'console.warn("a", e instanceof Error ? e.message : e)'];
    const masked = ['console.error("a", maskError(e))', 'console.log("via (e-post)")', "console.error(`${maskError(e).slice(0, 9)}`)"];
    expect(rawErrorLogs(`try { x } catch (e) { ${[...raw, ...masked].join("; ")} }`)).toEqual(raw);
    expect(consoleCalls("x;\nconsole.log(\n  f(a),\n  u.email\n);")).toEqual([
      { line: 2, call: "console.log(\n  f(a),\n  u.email\n)" },
    ]);
  });

  it("inget console-anrop skriver ut en adress", () => {
    expect(files.length).toBeGreaterThan(100);
    const leaks = files
      .filter((f) => ![...LOCAL_ONLY, ...WEB_ONLY].includes(f))
      .flatMap((f) =>
        consoleCalls(readFileSync(resolve(ROOT, f), "utf8"))
          .filter((c) => leaksAddress(c.call))
          .map((c) => `${f}:${c.line}`)
      );
    expect(leaks).toEqual([]);
  });

  it("en fil som skickar mejl loggar aldrig felet rått, för svaret kan citera mottagaren", () => {
    const raw = files
      .filter((f) => !WEB_ONLY.includes(f))
      .flatMap((f) => {
        const source = readFileSync(resolve(ROOT, f), "utf8");
        if (!/\bsendMail\(/.test(source)) return [];
        // Pushfelet i giveaway-utskicket kommer från Apple/Google, som aldrig får adressen.
        return rawErrorLogs(source)
          .filter((call) => !call.includes("PUSH-FEL"))
          .map((call) => `${f}: ${call}`);
      });
    expect(raw).toEqual([]);
  });

  it("inget skript eller jobb kör en tjänst som bara appen får köra", () => {
    const name = new RegExp(`services/(?:${WEB_ONLY.map((f) => f.slice("src/services/".length, -3)).join("|")})["']`);
    expect(jobs.filter((f) => name.test(readFileSync(resolve(ROOT, f), "utf8")))).toEqual([]);
  });

  // /profil/<id> är publik: en lista med id:n är en lista med användarnamn. Bara ett mejl som föll får ha det.
  it("en torrkörning eller ett lyckat utskick skriver inget användar-id", () => {
    const mailers = jobs.filter((f) => /\bsendMail\(/.test(readFileSync(resolve(ROOT, f), "utf8")));
    expect(mailers).toContain("scripts/send-discord-invite.ts");
    const leaks = mailers.flatMap((f) =>
      consoleCalls(readFileSync(resolve(ROOT, f), "utf8"))
        .filter((c) => /\b(?:u|r|user)\.id\b/.test(c.call) && !/maskError\(|PUSH-FEL/.test(c.call))
        .map((c) => `${f}:${c.line}`)
    );
    expect(leaks).toEqual([]);
  });

  it("omkörningslistan bär användar-id, och --only tar emot både id och adress", () => {
    const notices = jobs.filter((f) => /^scripts\/send-/.test(f));
    for (const f of notices) {
      const source = readFileSync(resolve(ROOT, f), "utf8");
      expect(source, f).not.toMatch(/retry\w*\.push\(\w+\.email\)/);
      if (source.includes("--only=")) expect(source, f).toMatch(/(\w)\.id === only \|\| \1\.email === only/);
    }
  });
});

describe("mottagaren i ett manuellt utskick syns inte i Actions-loggen", () => {
  const DIR = resolve(ROOT, ".github/workflows");
  const workflows = readdirSync(DIR).map((name) => ({
    name,
    yml: readFileSync(resolve(DIR, name), "utf8").replace(/\r\n/g, "\n"),
  }));
  const withRecipient = workflows.filter((w) => /^ {6}(?:to|only|skip):$/m.test(w.yml) && /send|digest/.test(w.yml));

  it("hittar alla sju utskicken", () => {
    expect(withRecipient.map((w) => w.name).sort()).toEqual([
      "discord-invite.yml",
      "giveaway-launch-notice.yml",
      "giveaway-notice.yml",
      "rebrand-notice.yml",
      "release-notes-notice.yml",
      "restock-paused-notice.yml",
      "weekly-digest-manual.yml",
    ]);
  });

  it.each(withRecipient)("$name maskar i första steget och tar värdet via env", ({ yml }) => {
    const steps = yml.slice(yml.indexOf("\n    steps:\n"));
    const first = steps.split(/\n {6}- /)[1];
    expect(first).toContain("::add-mask::");
    expect(first).toContain("$GITHUB_EVENT_PATH");
    expect(first).not.toContain("${{");

    // Inskjutet i run-texten skrivs värdet ut i stegets rubrik, och skalet hade tolkat det.
    const inline = yml
      .split("\n")
      .filter((l) => /\$\{\{\s*inputs\.(?:to|only|skip)\s*\}\}/.test(l) && !/^ {10}(?:TO|ONLY|SKIP): \$/.test(l));
    expect(inline).toEqual([]);
  });

  it("inget workflow kör ett skript som skriver ut adresser", () => {
    for (const script of LOCAL_ONLY) {
      expect(workflows.filter((w) => w.yml.includes(script)).map((w) => w.name)).toEqual([]);
    }
  });
});
