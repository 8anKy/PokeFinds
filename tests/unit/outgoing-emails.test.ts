import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { outgoingEmails, shorten } from "../../scripts/lib/outgoing-emails.mjs";

// Byggs ihop här: skriven rakt ut hade spärren stoppat sin egen testfil.
const REAL = ["kalle.karlsson", "gmail.com"].join("@");
const log = (body: string, message = "Rättar något") => `commit abc\n${message}\n\ndiff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/src/x.ts\n@@ -1 +1 @@\n${body}\n`;

describe("mejladresser i en utgående ändring", () => {
  it("hittar en ny adress i tillagda rader och i commit-meddelandet", () => {
    expect(outgoingEmails(log(`+  email: "${REAL}",`))).toEqual([{ address: REAL, file: "src/x.ts" }]);
    expect(outgoingEmails(log("+x", `Slår ihop kontot ${REAL}`))).toEqual([{ address: REAL, file: "commit-meddelandet" }]);
  });

  it("att ta bort en adress, eller en som står bredvid ändringen, går att pusha", () => {
    expect(outgoingEmails(log(`-  email: "${REAL}",\n   gammal: "${REAL}",\n+  x`))).toEqual([]);
  });

  it("släpper igenom egna adresser, exempel, bilder och sådant som redan är publikt", () => {
    const line = "+ hej@scoutr.se a@example.com b@mail.test logo@2x.png 1+x@users.noreply.github.com @types/node";
    expect(outgoingEmails(log(line, "Co-Authored-By: Claude <noreply@anthropic.com>"))).toEqual([]);
    expect(outgoingEmails(log(`+ ${REAL}`), (a: string) => a === REAL)).toEqual([]);
  });

  it("npm:s egna rader i låsfilen räknas inte", () => {
    expect(outgoingEmails(log(`+ ${REAL}`).replace("b/src/x.ts", "b/package-lock.json"))).toEqual([]);
  });

  it("visar aldrig hela adressen", () => {
    expect(shorten(REAL)).toBe("ka…@gmail.com");
    expect(shorten("a@example.com")).toBe("a…@example.com");
  });
});

describe("kroken", () => {
  it("är körbar för sh och kopplad till spärren", () => {
    expect(readFileSync(".gitattributes", "utf8")).toContain(".githooks/* text eol=lf");
    expect(readFileSync(".githooks/pre-push", "utf8")).toContain("exec node scripts/guard-outgoing.mjs");
  });

  it("stoppar en riktig push med en adress i, och släpper igenom när den är borta", () => {
    const dir = mkdtempSync(join(tmpdir(), "push-sparr-"));
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", stdio: "pipe" });
    const guard = (input: string) => {
      try {
        execFileSync("node", [join(process.cwd(), "scripts/guard-outgoing.mjs")], { cwd: dir, input, encoding: "utf8", stdio: "pipe" });
        return "";
      } catch (e) {
        return String((e as { stderr: string }).stderr);
      }
    };
    try {
      git("init", "-q", "-b", "main");
      writeFileSync(join(dir, "a.txt"), "hej\n");
      git("add", ".");
      git("commit", "-qm", "start");
      const base = git("rev-parse", "HEAD").trim();
      writeFileSync(join(dir, "a.txt"), `kund: ${REAL}\n`);
      git("commit", "-qam", "två");
      const bad = guard(`refs/heads/main ${git("rev-parse", "HEAD").trim()} refs/heads/main ${base}\n`);
      expect(bad).toContain("ka…@gmail.com i a.txt");
      expect(bad).not.toContain(REAL);
      // Borttagen i en NY commit räcker inte: den ligger kvar i historiken.
      writeFileSync(join(dir, "a.txt"), "hej igen\n");
      git("commit", "-qam", "tre");
      expect(guard(`refs/heads/main ${git("rev-parse", "HEAD").trim()} refs/heads/main ${base}\n`)).toContain("STOPPADES");
      git("reset", "-q", "--soft", base);
      git("commit", "-qam", "ihopslagen");
      expect(guard(`refs/heads/main ${git("rev-parse", "HEAD").trim()} refs/heads/main ${base}\n`)).toBe("");
      // En spärrad commit stoppar allt som bygger på den.
      git("config", "--add", "guard.blockedCommit", base);
      expect(guard(`refs/heads/main ${git("rev-parse", "HEAD").trim()} refs/heads/main ${base}\n`)).toContain("spärrad commit");
      git("config", "--unset-all", "guard.blockedCommit");
      // En ny gren (fjärr-sha = nollor) och en borttagen gren.
      expect(guard(`refs/heads/ny ${git("rev-parse", "HEAD").trim()} refs/heads/ny ${"0".repeat(40)}\n`)).toBe("");
      expect(guard(`(delete) ${"0".repeat(40)} refs/heads/ny ${base}\n`)).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
