/**
 * Ett visningsnamn får inte se ut som Scoutr eller som någon annans namn (2026-12-24):
 * osynliga tecken bort före jämförelsen, och hela ord som "support" är reserverade.
 */
import { describe, expect, it } from "vitest";
import { baseDisplayName, cleanDisplayName, isReservedDisplayName } from "@/lib/display-name";

const ch = (...codes: number[]) => String.fromCodePoint(...codes);

describe("cleanDisplayName", () => {
  it.each([
    ["nollbredd", 0x200b],
    ["nollbreddsfog", 0x200d],
    ["omvänd skrivriktning", 0x202e],
    ["mjukt bindestreck", 0xad],
    ["hangulfyllnad", 0x3164],
    ["tom punktskrift", 0x2800],
    ["variantväljare", 0xfe0f],
  ])("tar bort %s", (_, code) => {
    expect(cleanDisplayName(`An${ch(code)}na${ch(code)}`)).toBe("Anna");
  });

  it("gör likadana namn likadana: breda bokstäver, lös ring och dubbla mellanslag", () => {
    expect(cleanDisplayName(ch(0xff21) + "nna")).toBe("Anna");
    expect(cleanDisplayName("A" + ch(0x34f, 0x30a) + "sa")).toBe(ch(0xc5) + "sa");
    expect(cleanDisplayName(`  Anna ${ch(0x200b)} \n Svensson${ch(0xa0)}`)).toBe("Anna Svensson");
  });

  it("rör inte vanliga namn", () => {
    for (const n of ["Åsa Öberg", "kort_kungen", "Pikachu ⚡", "O'Neil", "José 97"]) expect(cleanDisplayName(n)).toBe(n);
  });
});

describe("isReservedDisplayName", () => {
  it.each(["Scoutr Support", "scoutr", "FOILIO", "Admin1", "ScoutrSupport", "scoutr_team", "Team Moderator", `Sup${ch(0x200b)}port`])(
    "nekar %s",
    (n) => expect(isReservedDisplayName(n)).toBe(true)
  );

  // Varumärket har ingen ordgräns i ett ihopskrivet namn, och rollerna böjs på svenska.
  it.each([
    "scoutrsupport",
    "SCOUTRSupport",
    "Scoutrteam",
    "scoutrs",
    "TeamFoilio",
    `sco${ch(0x200b)}utrteam`,
    "Moderatorn",
    "Administrator",
    "Administratör Anna",
    "supporten",
  ])("nekar %s", (n) => expect(isReservedDisplayName(n)).toBe(true));

  it.each(["Anna", "Badminton", "Adminius", "Supporter", "Scout", "Moderat", "Åsa Öberg", "", "123"])("släpper %s", (n) =>
    expect(isReservedDisplayName(n)).toBe(false)
  );
});

describe("Google/Apple-namn", () => {
  it("städas, och ett reserverat blir Samlare i stället för ett fel", () => {
    expect(baseDisplayName(`Anna${ch(0x200b)}`, null)).toBe("Anna");
    expect(baseDisplayName("Scoutr Support", "kalle@x.se")).toBe("Samlare");
    expect(baseDisplayName(null, "support@x.se")).toBe("Samlare");
    expect(baseDisplayName(ch(0x200b, 0x200b, 0x200b), "kalle@x.se")).toBe("kalle");
  });
});
