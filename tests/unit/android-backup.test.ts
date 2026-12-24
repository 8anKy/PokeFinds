import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * WebView:ens kakor bär inloggningen. Följer appens data med i Googles säkerhetskopia kan
 * sessionen återställas på en annan telefon. allowBackup gäller äldre Android; från Android 12
 * styr regelfilen, även vid flytt direkt mellan telefoner.
 */
const MAIN = resolve(__dirname, "../../android/app/src/main");
const read = (file: string) => readFileSync(resolve(MAIN, file), "utf8");

describe("Android: appens data säkerhetskopieras inte", () => {
  it("manifestet stänger av kopian och pekar på regelfilen", () => {
    const manifest = read("AndroidManifest.xml");
    expect(manifest).toMatch(/android:allowBackup="false"/);
    expect(manifest).toMatch(/android:dataExtractionRules="@xml\/data_extraction_rules"/);
  });

  it.each(["cloud-backup", "device-transfer"])("%s utesluter alla områden", (section) => {
    const xml = read("res/xml/data_extraction_rules.xml");
    const block = xml.match(new RegExp(`<${section}>([\\s\\S]*?)</${section}>`))?.[1] ?? "";
    const excluded = [...block.matchAll(/<exclude domain="(\w+)"/g)].map((m) => m[1]);
    expect(excluded.sort()).toEqual(["database", "external", "file", "root", "sharedpref"]);
    expect(block).not.toMatch(/<include/);
  });
});
