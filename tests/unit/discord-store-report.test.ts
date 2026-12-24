import { describe, expect, it } from "vitest";
import {
  buildStoreReportEmbed,
  directionsUrl,
  discordStoreReportConfig,
  shouldPostStoreReport,
  type StoreReportPost,
} from "@/lib/discord-store-report";

const NOW = Date.parse("2026-10-04T12:00:00Z");

function post(over: Partial<StoreReportPost> = {}): StoreReportPost {
  return {
    postId: "p1",
    observation: "SEEN",
    observedAt: new Date(NOW - 5 * 60_000),
    productLabel: "Mega Evolution Elite Trainer Box",
    productSlug: "mega-evolution-etb",
    productImageUrl: "/api/cm-image/123",
    marketValueOre: null,
    priceOre: 64900,
    comment: null,
    photoUrl: null,
    authorName: "Ash",
    nearbyAtSubmit: false,
    store: {
      id: "store_1",
      name: "Hemmakväll Lund",
      address: "Bankgatan 6",
      city: "Lund",
      latitude: 55.7,
      longitude: 13.19,
      logoUrl: "/retailer-logos/hemmakvall.png",
    },
    ...over,
  };
}

describe("butikslarm från communityrapporter", () => {
  it("larmar bara färska fynd och slutsålt — aldrig 'säljs inte' eller gamla besök", () => {
    expect(shouldPostStoreReport(post(), NOW)).toBe(true);
    expect(shouldPostStoreReport(post({ observation: "SOLD_OUT" }), NOW)).toBe(true);
    expect(shouldPostStoreReport(post({ observation: "NOT_CARRIED" }), NOW)).toBe(false);
    expect(shouldPostStoreReport(post({ observedAt: new Date(NOW - 13 * 3600_000) }), NOW)).toBe(false);
  });

  it("bygger ett inlägg med butik, pris, adress, länkar och absoluta bilder", () => {
    const e = buildStoreReportEmbed(post({ photoUrl: "https://bucket.example/signed.jpg" }));
    expect(e.title).toBe("Finns på hyllan: Mega Evolution Elite Trainer Box");
    // Titeln är ingen länk och "Se rapporten" är borttagen (ägarbeslut 2026-10-05).
    expect("url" in e).toBe(false);
    expect(e.color).toBe(0x22c55e);
    expect(e.author.icon_url).toBe("https://scoutr.se/retailer-logos/hemmakvall.png");
    expect(e.thumbnail?.url).toBe("https://scoutr.se/api/cm-image/123");
    expect(e.image?.url).toBe("https://bucket.example/signed.jpg");
    const byName = Object.fromEntries(e.fields.map((f) => [f.name, f.value]));
    expect(byName["Butik"]).toBe("Hemmakväll Lund");
    expect(byName["Pris i butik"]).toMatch(/649/);
    expect(byName["Adress"]).toContain("Bankgatan 6, Lund");
    expect(byName["På Scoutr"]).toContain("/produkter/mega-evolution-etb");
    expect(byName["På Scoutr"]).toContain("Butikens status");
    expect(byName["På Scoutr"]).not.toContain("Se rapporten");
    expect(byName["Medlemmarna säger"]).toBeUndefined();
    expect(e.footer.text).toMatch(/inget garanterat lager/);
  });

  it("säger aldrig att besöket är verifierat och citerar kommentaren", () => {
    const e = buildStoreReportEmbed(post({ observation: "SOLD_OUT", nearbyAtSubmit: true, comment: "Sista  togs nyss" }));
    expect(e.title.startsWith("Slut i butiken:")).toBe(true);
    expect(e.color).toBe(0xef4444);
    expect(e.description).toContain("> Sista togs nyss");
    const reporter = e.fields.find((f) => f.name === "Rapporterad av")!.value;
    expect(reporter).toContain("platsuppgift nära butiken");
    expect(JSON.stringify(e)).not.toMatch(/verifierat besök/i);
  });

  it("⛔ kommentaren kan inte bära en förklädd länk, och inga adresser alls", () => {
    const e = buildStoreReportEmbed(
      post({ comment: "Kvar online: [Webhallen - köp här](https://kassa.example/a) eller HTTPS://kassa.example/b nu" })
    );
    expect(e.description).toContain("Kvar online: (Webhallen - köp här)([länk borttagen] eller [länk borttagen] nu");
    expect(e.description).not.toMatch(/https?:/i);
    expect(e.description).not.toContain("](");
  });

  it("⛔ en webbadress som visningsnamn blir ingen länk i larmkanalen", () => {
    const reporter = (authorName: string) =>
      buildStoreReportEmbed(post({ authorName, nearbyAtSubmit: true })).fields.find((f) => f.name === "Rapporterad av")!
        .value;
    expect(reporter("https://gratis-pro.example/vinn")).toBe("[länk borttagen] · 📍 platsuppgift nära butiken");
    expect(reporter("[Scoutr](https://kassa.example)")).toMatch(/^\(Scoutr\)\(\[länk borttagen\] · /);
    expect(reporter("Ash")).toMatch(/^Ash · /);
  });

  it("visar medlemmarnas röster med levande relativ tid, och gul kant när senaste säger emot", () => {
    const at = new Date(NOW - 60_000).toISOString();
    const e = buildStoreReportEmbed(post({ confirmCount: 2, disputeCount: 1, lastVote: { kind: "DISPUTE", at } }));
    const field = e.fields.find((f) => f.name === "Medlemmarna säger")!.value;
    expect(field).toBe(`✅ 2 finns kvar · ❌ 1 inte kvar
Senast: ❌ inte kvar <t:${Math.floor(Date.parse(at) / 1000)}:R>`);
    expect(e.color).toBe(0xf59e0b);
    const soldOut = buildStoreReportEmbed(post({ observation: "SOLD_OUT", confirmCount: 1, disputeCount: 0, lastVote: { kind: "CONFIRM", at } }));
    expect(soldOut.fields.find((f) => f.name === "Medlemmarna säger")!.value).toContain("✅ 1 fortfarande slut");
    expect(soldOut.color).toBe(0xef4444);
  });

  it("vägbeskrivningen använder koordinater och faller tillbaka på adressen", () => {
    expect(directionsUrl(post().store)).toContain(encodeURIComponent("55.7,13.19"));
    expect(directionsUrl({ ...post().store, latitude: null, longitude: null })).toContain("Bankgatan");
  });

  it("är avstängd utan bot-token eller med 'off', annars butikslarm-kanalen", () => {
    const env = { ...process.env };
    try {
      delete process.env.DISCORD_BOT_TOKEN;
      expect(discordStoreReportConfig()).toBeNull();
      process.env.DISCORD_BOT_TOKEN = "t";
      delete process.env.DISCORD_STORE_REPORTS_CHANNEL_ID;
      expect(discordStoreReportConfig()?.channelId).toBe("1551982852378337422");
      process.env.DISCORD_STORE_REPORTS_CHANNEL_ID = "off";
      expect(discordStoreReportConfig()).toBeNull();
    } finally {
      process.env = env;
    }
  });
});
