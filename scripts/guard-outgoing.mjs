/**
 * SPÄRR FÖRE PUSH (2026-12-25): inga riktiga mejladresser till det publika repot.
 *
 * Repot är publikt i samma sekund som pushen är klar, och det som en gång legat ute går inte att ta
 * tillbaka. En kontroll i CI är därför för sen.
 *
 * Körs av .githooks/pre-push. Slås på en gång per klon: `git config core.hooksPath .githooks`.
 * Stoppar en ny adress i tillagda rader eller commit-meddelanden, och allt som bygger på en commit i den
 * lokala inställningen `guard.blockedCommit` (läggs till med git config --add, skrivs aldrig i repot).
 * En adress som redan finns på origin/main släpps igenom. Påhittade adresser: använd @example.com.
 * Fel larm? `git push --no-verify` — bara efter att ha läst vad som stoppades.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { outgoingEmails, shorten } from "./lib/outgoing-emails.mjs";

const ZERO = /^0+$/;
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1024 ** 3, stdio: ["ignore", "pipe", "ignore"] });
const ok = (...args) => {
  try {
    git(...args);
    return true;
  } catch {
    return false;
  }
};

const blocked = (() => {
  try {
    return git("config", "--get-all", "guard.blockedCommit").split("\n").filter(Boolean);
  } catch {
    return []; // inget inställt
  }
})();

const problems = [];
// Git skriver en rad per gren: <lokal ref> <lokal sha> <fjärr-ref> <fjärr-sha>
for (const line of readFileSync(0, "utf8").split("\n").filter(Boolean)) {
  const [ref, local, , remote] = line.split(" ");
  if (ZERO.test(local)) continue; // en gren tas bort
  if (blocked.some((commit) => ok("merge-base", "--is-ancestor", commit, local))) {
    problems.push(`${ref}: bygger på en spärrad commit (guard.blockedCommit). Utgå från origin/main i stället.`);
    continue;
  }
  const range = !ZERO.test(remote) && ok("cat-file", "-e", remote) ? [`${remote}..${local}`] : [local, "--not", "--remotes=origin"];
  const isKnown = (address) => ok("grep", "-qiF", "-e", address, "origin/main");
  for (const hit of outgoingEmails(git("log", "-p", "--no-color", "--no-ext-diff", "--format=commit %H%n%B", ...range), isKnown)) {
    problems.push(`${shorten(hit.address)} i ${hit.file}`);
  }
}

if (problems.length > 0) {
  console.error("\n⛔ PUSHEN STOPPADES — repot är publikt.\n");
  for (const p of problems) console.error("   " + p);
  console.error("\n   Är adressen påhittad: byt till @example.com. Är den riktig: ta bort den ur commiten");
  console.error("   (git commit --amend), inte bara i en ny commit — historiken blir också publik.\n");
  process.exit(1);
}
