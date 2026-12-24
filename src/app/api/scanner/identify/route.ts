/**
 * POST /api/scanner/identify — LIVE kortidentifiering.
 *
 * Till skillnad från /upload skapar detta INGET ScannerJob (ingen DB-skrivning
 * per ruta) — det är tänkt att pollas med nedskalade videorutor medan användaren
 * håller upp ett kort. Returnerar bästa katalogträffar + aktuellt marknadsvärde.
 */
import { z } from "zod";
import { apiError, jsonOk } from "@/lib/api";
import { recordActivity, withStreak } from "@/services/streak";
import { effectivePlanTier, isPro } from "@/lib/plan";
import { actorKey, guestIpLimit, resolveScanActor } from "@/lib/scan-actor";
import { getGuestQuota, recordDeviceScan } from "@/services/scanner/guest-device";
import { ServiceError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";
import { getScannerQuota, identifyCard, isIntroScan, recordScanUsage } from "@/services/scanner";
import { scanCountsAgainstQuota } from "@/lib/scan-outcome";
import { buildFoilDiagnostics } from "@/services/scanner/foil";
import { buildScanPhotoKey, putImage, sniffImageType, storageEnabled } from "@/lib/object-storage";
import { scanPhotoConsent } from "@/lib/scan-photo-consent";
import { prisma } from "@/lib/db";
import {
  applyLocalNumber,
  callEngine,
  engineModeFor,
  recordShadow,
  runEngineShadow,
  shadowRecord,
} from "@/lib/scanner-engine-shadow";

export const dynamic = "force-dynamic";

/** Live-rutor är nedskalade på klienten — taket är generöst men begränsat. */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
/** Nummerremsan i admin-diagnostiken: 1280 px bred JPEG (q 0,85) ligger på
 *  ~60–120 kB base64; 200 kB är en spärr mot det oväntade, inte en budget. */
const STRIP_DIAG_MAX_CHARS = 200_000;
/** Försök per gästenhet och dygn, träff eller miss. Tio gratis skanningar ryms tio gånger om. */
const GUEST_ATTEMPTS_PER_DAY = 100;
/**
 * Missar per konto och dygn, UTÖVER kontots hela månadskvot. Taket räknar försök (träff eller miss) så att det
 * inte går att runda, och kvoten läggs på så att den som matar igenom sin samling på en dag aldrig når det.
 * ⛔ Sänk inte mycket: skannern läser ett 429 som "kvoten slut" och öppnar betalväggen.
 */
const USER_EXTRA_ATTEMPTS_PER_DAY = 2000;
const DAY_MS = 24 * 60 * 60 * 1000;

const schema = z.object({
  image: z
    .string()
    .min(1, "Bild saknas.")
    .regex(/^data:image\/[a-z+.-]+;base64,/i, "Bilden måste vara en data-URL (image/*)."),
  // Närbild på kortets NEDERKANT, där samlarnumret trycks. Valfri: kameravyn vet
  // var kortet sitter (kortramen) och kan skära ut den, en galleriuppladdning vet
  // det inte. Modellen läste annars HP:t uppe till höger som samlarnummer.
  detail: z
    .string()
    .regex(/^data:image\/[a-z+.-]+;base64,/i, "Närbilden måste vara en data-URL (image/*).")
    .optional(),
  // KONSTAVTRYCK, inset-svep: flera avtryck av SAMMA fångst beskurna olika, så
  // träffsäkerheten inte hänger på att kortet ligger exakt i ramen (mätt: ett
  // enda avtryck ger topp-15 9 % vid 6 % marginal, svepet 97 %). Varje avtryck är
  // 264 byte base64 ≈ 352 tecken — det är det som gör bildmatchningen billig:
  // klienten skickar ~1 kB UPP i stället för att ladda ner ett 5,4 MB-index.
  // Taket på 8 hindrar en klient från att beställa obegränsat med sökningar.
  fingerprints: z.array(z.string().min(1).max(1024)).max(8).optional(),
  // FLERA VIDEORUTOR, var och en ett inset-svep. Moiré och oskärpa varierar per
  // ruta, och avtrycket är gratis att räkna — så servern får välja den mest
  // avgörande rutan i stället för att döma på en enda. Taken (4 rutor × 8 avtryck)
  // binder serverns CPU: varje avtryck är en genomgång av indexet à ~8 ms.
  fingerprintFrames: z
    .array(z.array(z.string().min(1).max(1024)).max(8))
    .max(4)
    .optional(),
  // STRUKTURAVTRYCK (959 byte ≈ 1280 tecken base64), parade positionsvis med
  // färgavtrycken ovan. Belysningsimmuna särdrag som räddar SKÄRMFOTO-fallet
  // (topp-15 38,5 % → 97,1 %, se src/lib/art-fingerprint.ts). Valfria: äldre
  // cachade klienter skickar bara färg och får då exakt gamla beteendet.
  structFingerprints: z.array(z.string().min(1).max(2048)).max(8).optional(),
  structFrames: z
    .array(z.array(z.string().min(1).max(2048)).max(8))
    .max(4)
    .optional(),
  // FOLIESOND — instrumentering för frågan "kan skannern välja variant själv?".
  // Påverkar INGET i svaret: sonderna räknas gratis av klienten ur pixlar den
  // redan läst, och lagras bara i ADMIN-diagnostiken. Se src/lib/foil-probe.ts.
  foil: z
    .object({
      probe: z.string().min(1).max(1024),
      // Live-pollens sonder (~600 ms isär) — den temporala signalen. Slutarens
      // egna rutor ligger ~16 ms isär och duger inte till det.
      history: z.array(z.string().min(1).max(1024)).max(5).optional(),
    })
    .optional(),
  // FÅNGSTKVALITET — normaliserad medelgradient på kortytan, räknad av klienten
  // ur pixlar den redan läst (src/lib/frame-sharpness.ts). Påverkar INGET i
  // svaret: den bokförs bara, så tröskeln SHARP_AUTO_MIN (som i dag grindar
  // auto-slutaren på en OKALIBRERAD gissning) kan sättas på en fördelning.
  // Taket är generöst — måttet är obundet uppåt och en absurd siffra ska
  // avvisas, inte klampas tyst till något som ser rimligt ut.
  sharp: z.number().min(0).max(1000).optional(),
  // AUTO-FÅNGST (2026-11-28): satt när slutaren gick av sig själv — lägsta ruta-mot-ruta-likheten
  // den gick på (lib/auto-capture.ts). Ren mätdata: bokförs som `recall.auto` så stillhetströskeln
  // kan sättas på en fördelning och auto-fångster jämföras med manuella. Påverkar inget i svaret.
  auto: z.number().min(-1).max(1).optional(),
  // LOKAL NUMMERLÄSNING, SKUGGLÄGE (2026-09-01): appen läser samlarnumret
  // on-device (ML Kit) ur SAMMA remsa som `detail` och skickar tolkningen
  // (src/lib/on-device-number.ts). Bokförs (result.local) bredvid Geminis läsning
  // så båda kan dömas mot facit. ⛔ Rör INTE dagens skanners svar; sedan 2026-10-14
  // avgör numret bara mellan namnsyskon i SKANNERMOTORNS topp-5 (applyLocalNumber).
  // Webben skickar aldrig fältet. Taken avvisar det absurda, klampar inget.
  localNumber: z
    .object({
      ms: z.number().int().min(0).max(60_000),
      printed: z.string().max(16).nullable(),
      num: z.number().int().min(0).max(9999).nullable(),
      total: z.number().int().min(0).max(9999).nullable(),
      candidates: z.number().int().min(0).max(99),
      raw: z.string().max(400).optional(),
      err: z.enum(["timeout", "plugin"]).optional(),
    })
    .optional(),
  // SPRÅKET användaren senast valde i sessionen (EN/JP). Avgör vilken språk-
  // tvilling (samma konst) som blir svaret — se `preferTwinLanguage`.
  langHint: z.enum(["EN", "JP"]).optional(),
  // Starkare (dyrare) vision-modell — körs bara vid bekräftelse/uppladdning,
  // inte för varje live-ruta.
  precise: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    // GÄSTSKANNING (2026-08-29): appen utan konto skannar på enhets-id, med
    // eget livstidstak (10). Allt nedan som rör konto/Pro/diagnostik är
    // grindat på `actor.kind` — en gäst får billiga modellen, ingen intro-
    // skanning, inget ScannerJob (ingen rad att fästa återkoppling i).
    // FASTIDER (2026-11-13): en loggrad per skanning — mät var tiden går FÖRE optimering.
    // Ingen DB, inga personuppgifter; läses ur Railways loggar ("[scan-timing]").
    const t0 = Date.now();
    let tPrev = t0;
    const phases: string[] = [];
    const mark = (k: string) => {
      const now = Date.now();
      phases.push(`${k}=${now - tPrev}`);
      tPrev = now;
    };
    const actor = await resolveScanActor(req);
    mark("actor");
    const user = actor.kind === "user" ? actor.user : null;

    // Live-flödet pollar ~var 1,5 s (= ~40/min) → 60/min ger marginal men halverar
    // värsta-fallet (varje anrop = Claude vision = kostnad). OBS: rate-limit är
    // in-memory utan Redis → per-instans/svag på serverless. Hård budget-spärr =
    // Anthropic-kontots spend limit (sätt i konsolen) + ev. Upstash/Redis för äkta
    // distribuerad gräns. Se docs/LAUNCH-CHECKLIST.md Section 0.
    // 60 → 120/min (2026-11-28): auto-fångsten med en kortmatare går upp mot ett kort i sekunden,
    // och klienten läser ett 429 som "kvoten slut" (betalväggen). Motorn kostar inget per skanning;
    // månadskvoten nedan är det som binder bruket.
    const { ok } = await rateLimit(`scanner-identify:${actorKey(actor)}`, 120, 60 * 1000);
    if (!ok) {
      throw new ServiceError(429, "För många skanningar på kort tid. Vänta en stund.");
    }
    // Gäster även per adress: ett nytt påhittat enhets-id per anrop gick annars förbi taket ovan.
    // ⛔ Sänk inte talet — många telefoner delar adress, och ett 429 här öppnar betalväggen.
    await guestIpLimit(req, actorKey(actor), "scanner-identify", 60);

    const {
      image,
      detail,
      fingerprints,
      fingerprintFrames,
      structFingerprints,
      structFrames,
      foil,
      sharp,
      auto,
      localNumber,
      langHint,
      precise,
    } = schema.parse(await req.json());
    mark("body");
    if (image.length + (detail?.length ?? 0) > MAX_IMAGE_BYTES * 1.4) {
      throw new ServiceError(413, "Bilden är för stor. Skala ner videorutan innan den skickas.");
    }

    // Månadskvot (binder vision-kostnaden mot Pro-priset). Admin = obegränsat.
    // Gäst: 10 skanningar livstid per enhet.
    const quota =
      actor.kind === "user"
        ? await getScannerQuota(actor.user.id, effectivePlanTier(actor.user), actor.user.role, actor.deviceId)
        : await getGuestQuota(actor.deviceId, actor.ip);
    mark("quota");
    if (quota.remaining <= 0) {
      throw new ServiceError(
        429,
        !user
          ? `Dina ${quota.limit} gratis skanningar är slut. Skapa ett konto så får du 20 till.`
          : isPro(user)
            ? `Du har nått månadens gräns på ${quota.limit} skanningar. Tillbaka nästa månad.`
            : `Du har använt dina ${quota.limit} gratis skanningar denna månad. Uppgradera till Pro för fler.`
      );
    }

    // DYGNSTAKET (2026-12-24): en miss drar ingen kvot, så varken gästens 10 eller kontots 30 tog någonsin slut
    // på bilder utan kort — och motorn (ett kort i taget, ~85/min) gick att hålla upptagen för alla andra.
    // Varje inloggad miss skriver dessutom en ScannerJob-rad, som håller databasen vaken.
    const isAdmin = !!user && (user.role === "ADMIN" || user.role === "SUPERADMIN");
    if (!isAdmin) {
      const day =
        actor.kind === "guest"
          ? await rateLimit(`scanner-guest-day:${actor.deviceId}`, GUEST_ATTEMPTS_PER_DAY, DAY_MS)
          : await rateLimit(`scanner-user-day:${actor.user.id}`, quota.limit + USER_EXTRA_ATTEMPTS_PER_DAY, DAY_MS);
      if (!day.ok) throw new ServiceError(429, "För många skanningar på kort tid. Vänta en stund.");
    }

    // Standard = billiga Haiku-modellen. Sonnet (precise) körs när: (a) det är
    // användarens första skanning(ar) — wow-faktor för nya användare, eller
    // (b) klienten uttryckligen ber om det ("försök igen, skarpare") OCH är Pro.
    // Gäster får aldrig den dyra vägen — de har inte betalat med ett konto ens.
    const intro = user ? await isIntroScan(user.id) : false;
    // MOTORLÄGE (2026-09-30 admin, ALLA sedan 2026-10-14 — ägarbeslut): skannermotorn utan AI
    // svarar och Gemini anropas aldrig. Faller motorn bort avgör konstavtrycket ensamt (noVision).
    mark("intro");
    const engineMode = engineModeFor(user?.role);
    // Telefonens lästa nummer avgör mellan namnsyskon i motorns topp-5 (applyLocalNumber).
    const engine = engineMode ? await applyLocalNumber(await callEngine(image, { fast: true }), localNumber?.num) : undefined;
    mark("engine");
    if (engine?.error) console.warn("[engine] motorläge föll tillbaka:", engine.error);
    const result = await identifyCard(image, {
      engine,
      // Motorläge = ingen Gemini alls, inte ens som reserv när motorn inte svarar (ägarbeslut 2026-10-14).
      noVision: engineMode,
      precise: intro || (precise && !!user && isPro(user)),
      detailDataUrl: detail,
      fingerprints,
      fingerprintFrames,
      structFingerprints,
      structFrames,
      langHint,
    });

    // Bokför skanningen. Bara en LEVERERAD träff räknas mot kvoten (se `matched`
    // nedan och lib/scan-outcome.ts) — raden skrivs ändå, den bär mätdatan.
    //
    // För ADMIN sparas dessutom vad modellen och bilden faktiskt svarade, så den
    // verkliga träffsäkerheten kan mätas. Allt vi har i dag är TAK-siffror: varje
    // mätning bygger på frågor härledda ur samma filer som referenserna, aldrig
    // på en riktig fångst. Avtrycket (264 byte) sparas, aldrig bilden.
    mark("match");
    // FOLIEMÅTTEN räknas bara för admin — de är instrumentering, inte en
    // produktfunktion, och en vanlig rad ska inte bära diagnostik alls
    // (dataminimering). Referensavtrycket jämförs mot FÖRSTA rutans FÖRSTA
    // avtryck (inset 0), samma yta som sonden räknades på.
    const foilDiagnostics =
      isAdmin && foil
        ? await buildFoilDiagnostics({
            probe: foil.probe,
            history: foil.history,
            queryFingerprint: (fingerprintFrames?.[0] ?? fingerprints)?.[0],
            cardId: result.candidates[0]?.cardId ?? null,
          })
        : null;
    // ⛔ SAMMA REGEL SOM SIDAN RITAR (2026-10-21): "Ingen träff" och valsteget
    // räknas inte — förut räknades varje svar med en kandidat, så en misslyckad
    // skanning åt kvot. Motorn kostar inget per skanning, missen ska vara gratis.
    const matched = scanCountsAgainstQuota(result);
    // Enheten bokförs för ALLA appskanningar (gäst OCH inloggad) — det är
    // enhetens räknare som gör att ett nytt konto på samma telefon inte får
    // en ny kvot. Bara träffar, samma regel som kontokvoten.
    if (matched && (actor.kind === "guest" || actor.deviceId)) {
      await recordDeviceScan(actor.deviceId as string, user?.id ?? null);
    }
    const jobId = !user
      ? null
      : await recordScanUsage(
      user.id,
      isAdmin
        ? {
            v: 1,
            provider: result.provider,
            // API:ts egna tokental — verklig vision-kostnad per skanning.
            usage: result.usage,
            guessedName: result.guessedName,
            guessedNumber: result.guessedNumber,
            guessedEra: result.guessedEra,
            guessedHp: result.guessedHp,
            confidence: result.confidence,
            artTop: result.artTop,
            artTopLabel: result.artTopLabel,
            chosen: result.candidates[0]
              ? {
                  cardId: result.candidates[0].cardId,
                  name: result.candidates[0].name,
                  number: result.candidates[0].number,
                  setName: result.candidates[0].setName,
                  score: result.candidates[0].score,
                }
              : null,
            // ALLA rutors svep, inte bara den första: servern dömer på den ruta
            // som var mest AVGÖRANDE (searchByFrames), så en replay med bara
            // ruta 1 återger inte det verkliga beslutet. ~16 × 352 tecken ≈
            // 5,6 kB per admin-rad — bara ägarens egna skanningar bär detta.
            frames: (
              fingerprintFrames ?? (fingerprints?.length ? [fingerprints] : [])
            )
              .slice(0, 4)
              // 7 = inset-svepet (4) + outset-svepet (2) + quad-rätningen (1) —
              // replayen ska kunna återge både överflödesfallet och varpen.
              .map((f) => f.slice(0, 7)),
            structFrames: (
              structFrames ?? (structFingerprints?.length ? [structFingerprints] : [])
            )
              .slice(0, 4)
              .map((f) => f.slice(0, 7)),
            // FOLIEMÅTT + råa sonder (~2 kB). Bara ägarens egna skanningar bär
            // dem, och de påverkar ingenting i svaret — se services/scanner/foil.ts.
            foil: foilDiagnostics,
            // NUMMERREMSAN SOM BILD (2026-08-30) — BARA ADMIN, och bara för ett
            // mätprojekt: kan en GRATIS lokal OCR (tesseract) läsa samlarnumret
            // ur riktiga fångster? Numret är identiteten (rules/scanner.md), så
            // en tillförlitlig gratis läsning ersätter det mesta vision gör.
            // Utvärderas offline av scripts/scanner-number-ocr-eval.ts mot
            // `chosen`/`userChosen`. ⛔ Aldrig för vanliga användare — det är en
            // bild, inte ett avtryck, och policyn lovar att bilden inte sparas.
            // Taket avvisar en oväntat stor remsa i stället för att svälla raden.
            ...(detail && detail.length <= STRIP_DIAG_MAX_CHARS ? { strip: detail } : {}),
          }
        : undefined,
      // KVOTEN RÄKNAR TRÄFFAR: en misslyckad skanning har inte gett kunden
      // något och ska vara gratis.
      matched,
      // KOSTNADEN bokförs för ALLA användare (till skillnad från diagnostiken
      // ovan): adminpanelens "kostnad per användare" summerar de här talen, och
      // utan dem hade varje icke-admin sett gratis ut. `null` när bilden avgjorde
      // utan vision-anrop — då VAR skanningen gratis.
      result.model && result.usage
        ? { model: result.model, usage: result.usage }
        : { model: null },
      // RECALL-MÄTNINGEN — för ALLA användare. Se recordScanUsage.
      {
        art: result.artCandidateIds,
        shown: result.candidates.map((c) => c.cardId),
        // ⛔ HINKEN MÅSTE MÄRKAS VID KÄLLAN. Hoppades vision över är `shown[0]`
        // samma kort som `art[0]` PER KONSTRUKTION (tom OCR + ART_TRUST_BONUS),
        // så raden mäter grinden, inte träffsäkerheten. Omärkt låg den i samma
        // hink som de riktiga mätraderna och drog topp-1 från 39,8 % till 53,2 %
        // (mätt 2026-08-29, n=142 av 649). Samma fälla som `src: "bulk"`.
        //
        // ⛔ Härled den ALDRIG ur `result.model` — det är ett KOSTNADSFÄLT och
        // blir null även när adaptern svarade utan tokental. `artDecided` är
        // mätbegreppet och sätts där beslutet faktiskt fattas.
        ...(result.engineDecided
          ? { src: "engine" as const }
          : result.artDecided
            ? { src: "art" as const }
            : {}),
        top: result.artTop,
        margin: result.artMargin,
        // En bit: fyrade osäkerhetsregeln? Styr det gula "?" och (sedan
        // 2026-08-29) valsteget — men har aldrig bokförts, så frekvensen är okänd.
        amb: result.ambiguous,
        // Den SMALARE tröskeln — den som faktiskt visar valsteget. Skillnaden
        // mot `amb` är hur mycket vi skulle störa om frågan vidgades.
        ask: result.tied,
        // Inget kort i bilden (NO_CARD_ART_MAX) — listan hölls tom med flit.
        ...(result.noCard ? { nc: true } : {}),
        // Fångstkvaliteten klienten mätte. ⛔ Den enda vägen till ett svar på
        // "hur mycket av missarna är dålig fångst?" — revisionen 2026-08-29 kunde
        // bara mäta TAKTEN som proxy (< 1,5 s → 34,1 % miss mot 15,3 % vid > 60 s)
        // eftersom skärpan aldrig bokförts.
        sharp,
        // Grindens EGNA tal (2026-09-01): tvillingjusterad marginal + agree-
        // villkoret. ⛔ `margin` ovan är den RÅA; ett tröskelsvep ska läsa `gm`.
        gm: result.artGateMargin,
        agree: result.artAgree,
        ...(langHint ? { lh: langHint } : {}),
        ...(auto != null ? { auto } : {}),
      },
      // FÄLTAVTRYCKET — för ALLA användare, se recordScanUsage. Första rutans
      // hela variantsvep; struktur följer positionsvis (kan saknas från en äldre
      // cachad klient — då skrivs en tom lista, aldrig en påhittad).
      {
        color: (fingerprintFrames?.[0] ?? fingerprints ?? []).slice(0, 7),
        struct: (structFrames?.[0] ?? structFingerprints ?? []).slice(0, 7),
      },
      // LOKAL NUMMERLÄSNING (skuggläge) — för ALLA användare, se recordScanUsage.
      // Geminis läsning av SAMMA fångst läggs bredvid; nyckeln UTELÄMNAS när
      // vision hoppades över (ingen läsning att jämföra med) och är null när
      // vision körde utan att läsa något. `raw` bara för admin: hela OCR-texten
      // kan bära illustratör/copyright, mer än mätningen behöver för andra.
      localNumber
        ? {
            ms: localNumber.ms,
            printed: localNumber.printed,
            num: localNumber.num,
            total: localNumber.total,
            candidates: localNumber.candidates,
            ...(result.artDecided ? {} : { gemini: result.guessedNumber ?? null }),
            ...(localNumber.err ? { err: localNumber.err } : {}),
            ...(isAdmin && localNumber.raw ? { raw: localNumber.raw } : {}),
          }
        : null
    );

    mark("write");
    // SKANNERFACIT (2026-09-29) — BARA ADMIN: kortfotot sparas i bucketen så att
    // en bildmatchare utan AI kan mätas mot riktiga fångster offline
    // (scripts/scanner-photo-export.ts). Nyckeln härleds ur jobbet. Fire-and-
    // forget: ett uppladdningsfel får aldrig fälla eller fördröja skanningen.
    // Sedan 2026-10-04 även för den som SJÄLV slagit på "Hjälp till att förbättra
    // skannern" (lib/scan-photo-consent.ts). ⛔ Aldrig utan samtycket — policyn lovar det.
    // Samtycket läses bara när det kan spela roll (inloggad, inte admin, bucket finns);
    // Neon är redan vaken av jobbraden.
    if (user && jobId && storageEnabled()) {
      const owner = user.id;
      const job = jobId;
      // Fire-and-forget hela vägen — samtyckesläsningen får inte fördröja svaret.
      void (async () => {
        const allowed =
          isAdmin ||
          scanPhotoConsent(
            (await prisma.user.findUnique({ where: { id: owner }, select: { preferences: true } }))?.preferences
          );
        if (!allowed) return;
        const key = buildScanPhotoKey(owner, job);
        const bytes = Buffer.from(image.slice(image.indexOf(",") + 1), "base64");
        const type = sniffImageType(bytes);
        if (key && type === "image/jpeg") await putImage(key, bytes, type);
      })().catch((err) => console.warn("[scanner-facit] uppladdning misslyckades:", (err as Error).message));
    }

    // SKANNERMOTORN UTAN AI, SKUGGLÄGE (2026-09-30): samma fångst till motorn, svaret bokförs
    // som result.shadow. Påverkar inget i svaret; no-op tills SCANNER_ENGINE_URL är satt.
    if (jobId) {
      if (engine && !engine.error) void recordShadow(jobId, { ...shadowRecord(engine), primary: true });
      // Motorn AVVISADE bilden (4xx: för stor, går inte att avkoda) — samma svar igen, så skicka den inte en gång till.
      else if (engine?.error?.startsWith("http-4")) void recordShadow(jobId, shadowRecord(null, engine.error));
      else runEngineShadow(jobId, image, localNumber?.num);
    }

    // ⛔ `artCandidateIds` och `artMargin` är MÄTDATA och går inte ut på tråden:
    // klienten läser dem aldrig, och 15 id:n per svar är ren vikt. Marginalen
    // finns redan klient-sida där den behövs — live-pollen (`/identify-art`)
    // returnerar sin egen.
    const {
      artCandidateIds: _measurementOnly,
      artMargin: _measurementOnly2,
      artGateMargin: _measurementOnly3,
      artAgree: _measurementOnly4,
      ...clientResult
    } = result;

    const streak = user && matched ? await recordActivity(user.id, effectivePlanTier(user)) : null;
    mark("streak");
    console.log(
      `[scan-timing] total=${Date.now() - t0} ${phases.join(" ")} kb=${Math.round((image.length + (detail?.length ?? 0)) / 1024)} ` +
        // engms/engA = motorns EGEN tid (hela / t.o.m. steg A); `engine=` ovan minus engms = nät + kö.
        `eng=${engine ? (engine.error ?? "ok") : "off"} engms=${engine?.ms ?? "-"} engA=${engine?.msA ?? "-"} ` +
        `who=${user ? "user" : "guest"} trig=${auto != null ? `auto(${auto})` : "man"} hit=${matched ? 1 : 0}`
    );
    return withStreak(jsonOk({
      ...clientResult,
      remaining: Math.max(0, quota.remaining - (matched ? 1 : 0)),
      // Gör att klienten kan rapportera in användarens val (/api/scanner/feedback).
      // ⛔ SEDAN 2026-08-15 FÖR ALLA, inte bara admin: bekräftelsen är hela
      // mätningen. Med enbart admin mäter vi ägarens egna fångster, och exakt
      // den snedvridningen fick oss att tro att 79 % av skanningarna var gratis
      // när produktionen låg på 30,5 %. Rader bär nu `recall` att fästa facit i.
      jobId,
    }), streak);
  } catch (e) {
    return apiError(e);
  }
}
