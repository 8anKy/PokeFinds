/**
 * Skannerns nya utseende (components/features/scanner-v2.tsx): vad panelen får visa och hur priset skrivs.
 */
import { existsSync, readFileSync } from "node:fs";
import { fitCard } from "@/components/features/scanner-v2-bulk";
import { scanValueOre } from "@/lib/scan-value";
import { describe, expect, it } from "vitest";
import { SCAN_HIT_ORE, scanPrice, scanVisibleInPanel, type V2Scan } from "@/components/features/scanner-v2";
import { previewAllowed } from "@/lib/feature-preview";

const scan = (id: string, status: V2Scan["status"]): V2Scan => ({ id, status, captured: "data:,", match: null, quantity: 1 });

describe("scanVisibleInPanel", () => {
  it("en träff syns först när den LANDAT på högen (annars står kortet i raden medan bocken visas)", () => {
    const landed = new Set(["a"]);
    expect(scanVisibleInPanel(scan("a", "matched"), landed)).toBe(true);
    expect(scanVisibleInPanel(scan("b", "matched"), landed)).toBe(false);
    expect(scanVisibleInPanel(scan("c", "choose"), landed)).toBe(false);
  });

  it("väntande och misslyckade skanningar syns direkt", () => {
    const none = new Set<string>();
    expect(scanVisibleInPanel(scan("a", "identifying"), none)).toBe(true);
    expect(scanVisibleInPanel(scan("b", "nomatch"), none)).toBe(true);
    expect(scanVisibleInPanel(scan("c", "error"), none)).toBe(true);
  });
});

describe("scanPrice", () => {
  it("hela kronor från 100 kr, ören under", () => {
    expect(scanPrice(SCAN_HIT_ORE)).toBe("100\u00a0kr");
    expect(scanPrice(247_876)).toBe("2\u00a0479\u00a0kr");
    expect(scanPrice(34)).toMatch(/0,34/);
  });
});

describe("förhandsvisningen SCANNER_V2", () => {
  it("bara admin (eller listad e-post) tills flaggan släpper den", () => {
    expect(previewAllowed({ feature: "SCANNER_V2", role: "USER", email: "a@b.se" })).toBe(false);
    expect(previewAllowed({ feature: "SCANNER_V2", role: "SUPERADMIN" })).toBe(true);
    expect(previewAllowed({ feature: "SCANNER_V2", role: "USER", publicFlag: "1" })).toBe(true);
  });

  it("skannersidan ritar nya panelen BARA bakom flaggan, och kvoten bär den", () => {
    const page = readFileSync("src/app/[locale]/(scan)/skanna/page.tsx", "utf8");
    expect(page).toContain("v2={v2On}");
    // Nya layouten ritas HELT av ScannerV2Chrome; den gamla layoutens delar bara utan flaggan — aldrig blandat
    // (ägaren 2026-11-28: "it looks like you have morphed the old design with the new design").
    expect(page).toContain("{props.v2 && props.chrome}");
    expect(page).toContain("<ScannerV2Chrome");
    expect(page).toContain("{!props.v2 && (");
    expect(page).toContain('props.mode === "single" && !props.v2 && (');
    expect(page).toContain("{flash && !props.v2 && (");
    expect(page).toContain('{view === "capture" && !v2On && topbar}');
    expect(readFileSync("src/app/api/scanner/quota/route.ts", "utf8")).toContain('v2: previewAllowedFor("SCANNER_V2", user)');
  });

  it("bulk-kortens id skapas före setScans, och sökningen/granskningen är nya utseendets egna ytor", () => {
    const page = readFileSync("src/app/[locale]/(scan)/skanna/page.tsx", "utf8");
    // React kör setScans-uppdateraren SENARE: skapades id:n där var kartan tom när animationen byggde sina
    // kort, och bara stillbilden syntes (ägaren 2026-11-28, tre rundor).
    const ids = page.indexOf("for (const { index } of sendable) idByCell.set(index, nextId());");
    expect(ids).toBeGreaterThan(0);
    expect(page.indexOf("setBulkRun({ key: Date.now(), cards")).toBeGreaterThan(ids);
    // Nya skannern öppnar aldrig det gamla detaljarkets sökläge eller den gamla granskningen.
    expect(page).toContain("{detailsItem && !(v2On && detailsSearch) && (");
    expect(page).toContain('{view === "review" && !v2On && (');
    // Raden över "Granska" öppnar granskningen, inte kortarket.
    expect(page).toContain('onOpen={() => setView("review")}');
    // Stillbilden ligger UNDER skannerns yta — annars göms panelen korten ska flyga ned i.
    expect(readFileSync("src/components/features/scanner-v2-bulk.tsx", "utf8")).toContain('pointer-events-none fixed inset-0 z-[1]');
  });

  it("bulk-kanten följer kortets fyra hörn, och faller tillbaka på lådan när hörnen är orimliga", () => {
    const rect = { left: 100, top: 100, width: 120, height: 160 };
    // Ett kort som lutar ~8°, mindre än lådan runt det.
    const rad = (8 * Math.PI) / 180;
    const [w, h, cx, cy] = [100, 140, 160, 180];
    const corner = (dx: number, dy: number): [number, number] => [cx + dx * Math.cos(rad) - dy * Math.sin(rad), cy + dx * Math.sin(rad) + dy * Math.cos(rad)];
    const quad = [corner(-w / 2, -h / 2), corner(w / 2, -h / 2), corner(w / 2, h / 2), corner(-w / 2, h / 2)];
    const fit = fitCard(rect, quad);
    expect(fit.width).toBeCloseTo(100, 3);
    expect(fit.height).toBeCloseTo(140, 3);
    expect(fit.angle).toBeCloseTo(8, 3);
    expect(fit.left + fit.width / 2).toBeCloseTo(160, 3);
    // Inga hörn, liggande kort eller hörn utanför lådan ⇒ lådan som den är.
    expect(fitCard(rect)).toEqual({ ...rect, angle: 0 });
    expect(fitCard(rect, [[100, 100], [220, 100], [220, 180], [100, 180]])).toEqual({ ...rect, angle: 0 });
    expect(fitCard(rect, quad.map(([x, y]) => [x + 400, y] as [number, number]))).toEqual({ ...rect, angle: 0 });
    // Ett klart kort i rutnätet öppnar nya kortarket, aldrig det gamla detaljarket.
    const review = readFileSync("src/components/features/scanner-v2-review.tsx", "utf8");
    expect(review).toContain('s.status === "matched" ? () => setCardId(s.id)');
    expect(review).not.toContain("onOpenDetails");
  });

  it("värdet följer kortets skick med appens procenttabell, och ett graderat kort räknas inte om", () => {
    // Under 100 kr: EX 95 %, PL 44 %. Från 100 kr: EX 92 %, PO 25 %.
    expect(scanValueOre(5000, "NEAR_MINT", false)).toEqual({ ore: 5000, estimated: false });
    expect(scanValueOre(5000, "MINT", false)).toEqual({ ore: 5000, estimated: false });
    expect(scanValueOre(5000, "EXCELLENT", false)).toEqual({ ore: 4750, estimated: true });
    expect(scanValueOre(5000, "PLAYED", false)).toEqual({ ore: 2200, estimated: true });
    expect(scanValueOre(20000, "EXCELLENT", false)).toEqual({ ore: 18400, estimated: true });
    expect(scanValueOre(20000, "POOR", false)).toEqual({ ore: 5000, estimated: true });
    expect(scanValueOre(20000, "POOR", true)).toEqual({ ore: 20000, estimated: false });
    expect(scanValueOre(null, "POOR", false)).toEqual({ ore: null, estimated: false });
    const page = readFileSync("src/app/[locale]/(scan)/skanna/page.tsx", "utf8");
    expect(page).toContain("scans={v2On ? v2Scans : scans}");
    expect(page).toContain("scans={v2Scans.map((sc) => {");
  });

  it("gästen får nya skannern när den är släppt, och släppspaken står i Railway-filen", () => {
    // Gästens kvotsvar saknade flaggan helt — en släppt skanner hade ändå visat gamla vyn för ej inloggade.
    expect(readFileSync("src/app/api/scanner/quota/route.ts", "utf8")).toContain('v2: previewAllowedFor("SCANNER_V2", null)');
    // En variabel som sätts i Railway utan att stå i filen raderas vid nästa apply.
    expect(readFileSync(".railway/railway.ts", "utf8")).toContain("FEATURE_SCANNER_V2_PUBLIC: preserve()");
    // Enhetens egen spak (/skanna?v2=1) — enda sättet att prova nya vyn utan konto före släppet.
    const page = readFileSync("src/app/[locale]/(scan)/skanna/page.tsx", "utf8");
    expect(page).toContain("setQuota(scannerV2Local() ? { ...(d as ScanQuota), v2: true } : (d as ScanQuota));");
  });

  it("nya skannerns Pro-ark är samma köp som överallt: samma knapp, samma planer, villkorsraden vid knappen", () => {
    const sheet = readFileSync("src/components/features/scanner-v2-pro-sheet.tsx", "utf8");
    // Inte en andra paywall: knappen, priserna och villkorsraden kommer ur de delade delarna.
    expect(sheet).toContain("<UpgradeButton webCheckout={webCheckout} compact plan={effective} label={cta} tone=\"light\" />");
    expect(sheet).toContain("useProPlans(webCheckout && webYearPlan)");
    expect(sheet).toContain("usePlanCopy(plans, effective)");
    expect(sheet).toContain('{note ?? tp("subRenewNote")}');
    expect(sheet).toContain('href="/villkor"');
    expect(sheet).toContain('href="/integritetspolicy"');
    // Restock-ledet följer pausflaggan, och kontoarket har ingen köpknapp.
    expect(sheet).toContain('restockAlertsPausedClient() ? t("v2Included") : t("v2IncludedRestock")');
    const signup = sheet.slice(sheet.indexOf("function SignupBody"));
    expect(signup).not.toContain("UpgradeButton");
    // Värden väljer arket på förhandsvisningens sort — bara skannern i nya utseendet skickar den.
    expect(readFileSync("src/components/features/paywall-sheet.tsx", "utf8")).toContain('if (preview?.kind === "scanner") {');
    const page = readFileSync("src/app/[locale]/(scan)/skanna/page.tsx", "utf8");
    expect(page).toContain('if (v2On) scannerPaywall("save");');
    expect(page).toContain("{limitOpen && !v2On && (");
  });

  it("kameraanalysen pausas medan ett paywall-ark ligger över kameran", () => {
    // Analysen läser en bildruta ~8 ggr/s på huvudtråden; med arket uppe hackade draget (ägaren 2026-11-28).
    const page = readFileSync("src/app/[locale]/(scan)/skanna/page.tsx", "utf8");
    expect(page).toContain("const paywallUp = useSyncExternalStore(onPaywallOpenChange, paywallIsOpen, () => false);");
    expect(page).toContain("}, [cameraState, view, mode, detailsId, settingsOpen, binderOpen, paywallUp, guideMode]);");
    expect(readFileSync("src/components/features/paywall-sheet.tsx", "utf8")).toContain("setPaywallOpen(open);");
  });

  it("osparade kort ligger kvar när nya skannern stängs — ingen fråga, ingen tidsgräns", () => {
    const page = readFileSync("src/app/[locale]/(scan)/skanna/page.tsx", "utf8");
    expect(page).toContain("if (scans.length > 0 && addedCount === null && !v2Ref.current) {");
    expect(page).toContain('parkedTray = { scans: keep, view: "capture", detailsId: null, at: Date.now(), keep: true };');
    expect(page).toContain("parkedTray && (parkedTray.keep || Date.now() - parkedTray.at < PARKED_TRAY_TTL_MS)");
  });

  it("svepet ut ur skannern får huvudtråden för sig själv: ingen kameraanalys och ingen oskärpa medan fingret drar", () => {
    const page = readFileSync("src/app/[locale]/(scan)/skanna/page.tsx", "utf8");
    expect(page).toContain("if (!video || !canvas || document.hidden || gestureRef.current) return next();");
    expect(page).toContain('el.dataset.swiping = "1";');
    expect(readFileSync("src/styles/globals.css", "utf8")).toContain("[data-swiping] *");
    // Sidan under skannern är färdigritad från början — inte utlagd och ritad i samma ögonblick som svepet börjar.
    expect(page).toContain('underlay.style.display = "block";');
    expect(page).toContain('underlay.style.willChange = "transform";');
    expect(page).toContain("const hideUnderlay = () => undefined;");
  });

  it("lägg-till-animationen följer det riktiga sparandet (bunten, L-A)", () => {
    const review = readFileSync("src/components/features/scanner-v2-review.tsx", "utf8");
    // Startar först när sparandet börjat (gästen får kontoarket i stället) …
    expect(review).toContain('if (!adding || addPhase !== "idle") return;');
    // … bocken väntar på svaret, och sparades inget blir det ingen bock.
    expect(review).toContain('if (addPhase !== "gather" || addedCount === null) return;');
    expect(review).toContain("if (addedCount === 0) {");
    // Summan visas bara när ALLA poster sparades; poster och kort räknas var för sig (en post kan vara 2 st).
    expect(review).toContain("addedCount === addSnap.current.items");
    expect(review).toContain("liveTotals.current = { items: matched.length, count, total };");
    expect(readFileSync("src/styles/globals.css", "utf8")).toContain("@keyframes scanv2-gather");
  });

  it("skannern börjar i den vy som gällde senast — gamla vyn blinkar inte förbi innan kvotsvaret kommit", () => {
    const page = readFileSync("src/app/[locale]/(scan)/skanna/page.tsx", "utf8");
    expect(page).toContain("const [v2On, setV2On] = useState(() => scannerV2Last());");
    expect(page).toContain('window.localStorage.getItem(SCANNER_V2_LAST_KEY) !== "0"');
    // Ingen yta väljer vy direkt på kvotsvaret längre (det är null i första rutan).
    expect(page).not.toMatch(/quota\?\.v2 [!=]==/);
  });

  it("bildtipsen i nya skannern är visningen (B-D), med samma råd på båda språken och utklippen på plats", () => {
    const page = readFileSync("src/app/[locale]/(scan)/skanna/page.tsx", "utf8");
    expect(page).toContain("{guideMode && !v2On && (");
    expect(page).toContain("<ScanTipsV2 open={guideMode !== null}");
    const tips = readFileSync("src/components/features/scanner-v2-tips.tsx", "utf8");
    // Arket är alltid monterat: scenen måste börja om när det öppnas, annars har bocken redan spelat klart.
    expect(tips).toContain('key={`${open ? "open" : "closed"}-${mode}-${reduce ? "still" : step}`}');
    const sv = JSON.parse(readFileSync("messages/sv.json", "utf8")).Scanner;
    const en = JSON.parse(readFileSync("messages/en.json", "utf8")).Scanner;
    for (const k of ["v2TipSingle1", "v2TipSingle2", "v2TipSingle3", "v2TipBulk1", "v2TipBulk2", "v2TipBulk3"]) {
      for (const key of [k, `${k}Body`]) {
        expect(sv[key], key).toBeTruthy();
        expect(en[key], key).toBeTruthy();
      }
    }
    for (const f of ["demo-card", "demo-mini-1", "demo-mini-6"]) expect(existsSync(`public/scan-guide/${f}.webp`), f).toBe(true);
  });
});
