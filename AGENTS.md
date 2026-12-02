# AGENTS.md — så arbetar du i Foilio

Foilio är en SaaS för svenska Pokémon TCG-samlare: prisbevakning, restock-larm, marknadsdata,
samlingsvärde, kortskanning och community. Eget varumärke, egen design, svensk copy.
**LIVE på https://foilio.se.** En `git push origin main` DEPLOYAR direkt till produktion.

## Så är den här filen byggd

1. **Det du läser nu är den handskrivna delen** — hur du arbetar i projektet: verifiering, gränser,
   var saker bor, och vilken av regelfilerna som gäller vilka filer.
2. **Under markören längre ned ligger hela `CLAUDE.md` ordagrant** — projektets nuläge, alla durabla
   beslut och alla mätta tal. Den delen är GENERERAD (`npx tsx scripts/sync-agents-md.ts`).
   ⛔ Redigera den inte här. **`CLAUDE.md` är kanonisk**; ändra där och kör om skriptet.
   `tests/unit/agents-md-sync.test.ts` fäller sviten om filerna glidit isär, så en glömd körning kan
   inte bli tyst. Läs den delen — den är inte en bilaga, det är förutsättningarna för allt arbete här.
3. **`.claude/rules/*.md` är delsystemens regler.** Varje fil har en `paths:`-lista i frontmatter.
   Claude Code laddar dem automatiskt när man rör en matchande fil; **andra agenter måste öppna dem
   själva**. Tabellen längre ned säger vilken du ska läsa när.
4. Git-historiken är sessionsdagboken. Commit-meddelandena förklarar VARFÖR — läs dem när något ser
   udda ut i stället för att anta att det är slarv.

## Kommentarerna i koden är dokumentation, inte brus

Kodbasen är tät på långa svenska kommentarer som börjar med **⛔** eller **⚠️**. De är inte
utsmyckning: nästan varje sådan rad är en incident någon har betalat för — nedtid, felaktiga larm,
en faktura. **Läs dem innan du ändrar raden de sitter på, och ta aldrig bort en utan att veta varför
den skrevs.** Skriver du ny kod som fångar en icke-uppenbar fälla: skriv en likadan kommentar, på
svenska, som förklarar konsekvensen — inte mekaniken.

## Kostnadsdoktrinen styr VARJE designbeslut

Projektets viktigaste invariant, i kortform. **Den fullständiga versionen med alla mätta tal står
längre ned** — läs den innan du föreslår något som rör data.

- **Neons nota är VAKEN TID — räkna väckningar, aldrig rader.** Compute är ~95 % av notan och varje
  väckning köper **minst 300 s debiterad tid**. En funktion som gör en billig SQL-fråga varannan
  minut är dyrare än en som gör tusen frågor en gång per natt.
- **Nya bakgrundsjobb läggs som ETT STEG i ett befintligt nattjobb**, aldrig som egen cron. Neon är
  redan vaken i det fönstret.
- **Nattkedjan får ALDRIG bli längre än tre led** (`workflow_run`): GitHub fyrar max tre nivåer från
  roten, det fjärde ledet fyrar aldrig — tyst.
- **En läsning per jobb, aldrig per varv.** Ett DB-uppslag i en loop med tusentals varv räckte en
  gång för att hålla computen vaken dygnet runt.
- **Publika sidor får inte röra databasen i onödan.** Produktsidan är ett DB-fritt skal; nyhetsflödet
  är en JSON-fil på Railway-volymen. Frågan "kan den här ytan läsas utan att väcka Neon?" ska ställas
  varje gång.
- **Kostar något pengar — lägg fram siffran och invänta ägarens OK innan du bygger.**

## Caching och ISR är kvot-kritiskt

- Publika läs-sidor är ISR-cachade (`revalidate = 3600`), **aldrig `force-dynamic`** — det var
  orsaken till hög CPU och Neon-CU en gång och får inte återinföras.
- **Rot-layouten, marketing-layouten och `SiteHeader` får ALDRIG kalla `auth()` eller `cookies()`** —
  då blir HELA appen dynamisk. Session läses klientsidigt.
- En routes färskhet blir det **lägsta** värdet bland alla cachade läsningar i renderingen. En
  `cachedRead` med kort TTL kapar alltså sidans `revalidate` utan att någon märker det.
- `unstable_cache` JSON-serialiserar: `Date` blir sträng och ett `Set` blir `{}` vid cache-TRÄFF.
  Returnera arrayer och wrappa datum i `new Date(...)`.
- En serverrenderad `Link` från `@/i18n/navigation` läser locale ur **headers** och fäller statisk
  rendering ("Page changed from static to dynamic at runtime") ⇒ HTTP 500. Använd `<a>` med
  locale-prefix i serverkomponenter; i klientkomponenter är `Link` oproblematisk.

## Hårda invarianter (bryt dem inte)

Urvalet nedan är det som oftast bryts. Hela listan står längre ned.

- **Priser lagras i öre** (heltal) + `currency`. Visa via `formatPrice()`. Aldrig float.
- **0 kr är inget pris.** `priceOreFromEur()` är enda vägen EUR→öre och ger `null` när resultatet
  inte är positivt. "–" betyder "vi vet inte", "0 kr" betyder "gratis".
- **Dygnsnyckel är UTC**, aldrig lokal midnatt (`utcToday()` / `utcDaysAgo()`).
- **Inga fabricerade priser eller data.** Bara verifierade källor. Ingen påhittad strukturerad data,
  inga `aggregateRating` vi inte har.
- **All copy på svenska**, premium men lekfull ton, mörkt tema. Engelska finns som andraspråk —
  ny användarvänd feltext kräver en rad i `src/lib/api-error-i18n.ts` **och** båda språkfilerna.
- **Nämn ALDRIG inspirations- eller konkurrentsidor** i kod, copy eller docs.
- **Migrationen måste ligga före koden.** Ny kod som läser nya kolumner mot en omigrerad databas ger
  500 för alla, och Dockerfilens `migrate deploy || true` tiger ihjäl felet. Kör
  `node scripts/with-prod-db.mjs npx prisma migrate deploy` manuellt före push vid schemaändring.
- **Prod-DB från CLI körs ALLTID via `node scripts/with-prod-db.mjs <cmd>`.** ⛔ Gräv aldrig fram
  hemligheten i skalet — det materialiserar lösenordet i kommandoraden, terminalhistoriken och
  agent-transkriptet.
- **Inga hårdkodade hemligheter.** GDPR: dataminimering, export och radering måste alltid fungera.
- **Designtokens, inte hex.** Svart yta, turkos signaturaccent (`holo.cyan`). `surface-overlay` är en
  interaktiv fyllning, inte en bakgrund. Sidans vågräta luft är 10 px på mobil (`px-2.5 sm:px-6`) och
  delas av allt som möter kanten.
- **`NEXT_PUBLIC_*`-flaggor bakas in VID BYGGET.** De måste speglas i `next.config.mjs` **och** stå
  som `ARG` + `ENV` i Dockerfile, annars bakas defaultvärdet in oavsett vad som står i Railway. Ett
  påslag kräver därför en ny deploy, inte bara en variabel.

## Så verifierar du innan du säger att något är klart

Kör allt tre; ingen av dem är valfri när du rört kod:

```bash
npx tsc --noEmit      # typerna
npx vitest run        # hela enhetssviten (~2 500 tester, ~20 s)
npm run build         # produktionsbygget — fångar det de andra två missar
```

Har du rört en publik rutt: starta `npx next start` och begär sidan på riktigt. Flera fel i det här
projektet (500 på en död slug, tom lista trots data) syntes varken i typerna eller i testerna.

Rör du ett jobb: kör det med `--dry` först. Alla jobbskript har det läget.

**Rapportera utfall ärligt.** Misslyckas ett test, säg det med utdata. Hoppade du över ett steg, säg
det. Skriv aldrig "verifierat" om du bara läst koden.

## Kommandon

```bash
npm install                                     # --legacy-peer-deps vid peer-konflikt
npm run dev                                     # utveckling
npm run build && npx next start                 # produktionsbygge lokalt
npx vitest run tests/unit/<fil>.test.ts         # ett testfilspaket
node scripts/with-prod-db.mjs npx tsx scripts/<x>.ts   # ETT skript mot prod-DB
```

DEV-databasen är en lokal PostgreSQL 18 som Windows-tjänst (`postgresql-x64-18`, db `pokefinds`) —
ingen Docker behövs. PROD är Neon (Frankfurt).

## Git och deploy

- **`git push origin main` deployar till produktion.** Verifiera först. Är du på main och osäker —
  gör en gren.
- Railways `build.watchPatterns` hoppar över `.github/`, `.claude/`, `docs/`, `tests/`, `ios/`,
  `android/` och `*.md`. En push som bara rör dem deployar alltså INTE (varje deploy nollar cachen).
- Commit-meddelanden är på svenska och förklarar **varför**, inte vad diffen redan visar. Mät om du
  påstår något ("mätt 2026-09-09: 0 av 18").
- Ägaren har gett stående tillåtelse att commita och pusha utan att fråga — men bara efter
  verifiering, och aldrig för något ofärdigt som blir synligt för användare.

## Gränser du inte överskrider utan att fråga

- Ändra inte `.railway/railway.ts`, `Dockerfile`-taken eller autosuspend-inställningar utan att lägga
  fram konsekvensen. Ett fel där har kostat 6,5 timmars nedtid.
- Slå inte på pausade funktioner (restock-larm, prislarm) — de är pausade av mätta skäl.
- Lansera inte grindat innehåll (community v2, nyhetsflödet). Grindarna är ägarbeslut.
- Radera aldrig produktrader för att "städa" — `hiddenAt` är normalvägen; en radering tystar
  Discord-lanen permanent.

## Regelverk per delsystem — läs rätt fil

`.claude/rules/*.md`. Öppna den som matchar filerna du rör.

| Fil | Gäller | Hårdaste regeln |
|---|---|---|
| `scraping-restock.md` | `src/scrapers/**` | Shopifys `available` ≠ köpbar; frånvaro ur feeden kollas, tolkas inte |
| `discord-restock.md` | Discord-lanen | Lanen är gratis på villkor — den når ALDRIG databasen |
| `matching-import.md` | katalogimport, matchning | `OTHER` var det enda som höll skräpet ute — härda vakterna före en vidgning |
| `catalog-curation.md` | katalogstädning | Denylist FÖRE apply; identiteten måste överleva normaliseringen |
| `cm-pricing.md` | Cardmarket-priser | Singlar = CM engelska NM-"From" rakt av; guiden är INTE CM:s From |
| `base-printings.md` | tryckningsvarianter | Tryckningen är identitet, inte en prisnivå |
| `jp-sets.md` | japanska set | Namnuppslag MÅSTE filtrera på `language` |
| `scanner.md` | `src/services/scanner/**` | Numret är identiteten; läs `docs/SCANNER-STATUS.md` först |
| `grading.md` | AI-gradering | `maxOutputTokens` är taket för TÄNKANDE + SVAR på Gemini 3 |
| `auth-accounts.md` | inloggning, konton | En cookie som JS skriver har inte den livslängd du anger |
| `billing-entitlements.md` | Pro, Stripe, RevenueCat | Glöms grenen i `proUserWhere()` får kunden Pro i UI:t men inga larm |
| `alerts-setwatch.md` | larm, set-bevakning | Regeln utvärderas vid LARMTILLFÄLLET, i BÅDA vägarna |
| `marketplace-tradera.md` | Tradera, graderat | Graderat är en EGEN vara — domen tas på annonsen, aldrig på kategorin |
| `catalog-browse.md` | `/produkter`, sök | Ofiltrerad katalog personaliseras ALDRIG |
| `collection-portfolio.md` | samling, portfölj | Poster (lots), aldrig ett snitt i databasen; TRE set-tal som aldrig blandas |
| `ui-shell.md` | `src/components/**`, layouter | Porträttlås; bredd ensam ≠ desktop; min-height drar av spacer + safe-area |
| `admin-ops.md` | admin | Tre utfall, aldrig två: kostnadsförd / gratis / OMÄTT |
| `legal-copy.md` | villkor, policy | Ångerrätten är den PROPORTIONELLA modellen |
| `community-v2.md` | forum, meddelanden | Grindat tills ägaren testat; chatten pollar ALDRIG Neon |
| `news-events.md` | `/nyheter`, `/evenemang` | Flödet är en fil på volymen, aldrig en tabell; artikeltext återges aldrig |

## Var saker bor

```
src/app/[locale]/          rutter (routegrupper: (marketing) (app) (mer) (scan) (auth) (portfolio))
src/components/            features/ · layout/ · ui/
src/lib/                   ren logik och domar — testbart, inga sidoeffekter
src/services/              DB-nära affärslogik
src/scrapers/              butiksadaptrar + runner
scripts/                   engångs- och jobbskript (kör med `npx tsx`, alla har --dry)
prisma/schema.prisma       datamodellen
tests/unit/                vitest — vakterna som fångar återfall
.claude/rules/             delsystemsreglerna
.github/workflows/         all automatik
docs/                      SETUP.md, LAUNCH-CHECKLIST.md, TODO.md, SCANNER-STATUS.md
```

## Arbetssätt

- **Gör det som efterfrågas, hela vägen.** Krymp inte uppdraget, vidga det inte. Blir en del blockerad
  — gör resten klart och säg tydligt vad du lämnade och varför.
- **Mät i stället för att gissa.** Det här projektet har en lång rad beslut som vändes när någon
  faktiskt mätte. Har du ett antagande som styr designen: verifiera det, och skriv talet i koden.
- **En sanning, ett ställe.** Två ställen som räknar samma sak blir förr eller senare två svar. Domar
  bor i `src/lib/`, delas av jobbet och appen, och testas.
- **Fail-safe åt rätt håll.** En osatt variabel ska ge det säkra läget: pausat, dolt, "vi vet inte".

<!-- GENERERAT AV scripts/sync-agents-md.ts — REDIGERA INTE NEDAN -->

# Scoutr (f.d. Foilio) — Pokémon TCG-marknadsplattform för Sverige

SaaS för svenska Pokémon TCG-samlare: prisbevakning, restock-alerts, marknadsdata, samlingsvärde,
kortskanning, community. Eget varumärke ("Scoutr", hette Foilio till 2026-10-12), egen design, svensk copy. Nämn ALDRIG
inspirations-/konkurrentsidor i kod, copy eller docs.

> **Filen håller NULÄGE, durabla TVÄRGÅENDE beslut och vad som är kvar.** Delsystemsregler bor i
> `.claude/rules/` (laddas automatiskt via `paths:`). Sessionsdagbok = git-historiken.
> Incidentnarrativ (varför, hur det upptäcktes) = minnesfilerna.
>
> ⛔ **DEN HÄR FILEN SPEGLAS ORDAGRANT IN I `AGENTS.md`** — Codex och de flesta andra agenter läser
> den, inte den här. Efter varje ändring: `npx tsx scripts/sync-agents-md.ts`. Glöms det fäller
> `tests/unit/agents-md-sync.test.ts` sviten. CLAUDE.md är kanonisk; AGENTS.md redigeras aldrig för
> hand nedanför sin markör.

## Nuläge
- **GUMMIBANDSSTUDS PÅ VARJE SIDA SEDAN 2026-12-02 (ägaren)**: telefonens egen studs på dokumentet (html
  `overscroll-behavior-y: auto`, studsvakten i `pwa-register.tsx` borttagen) och på sidornas egna scrollytor (SwipeBack,
  produktvyn, profilens helskärm: `overscroll-y-contain`). ⚠️ iPhone kräver NYTT APPBYGGE: `native/ios/AppDelegate.swift`
  slår nu PÅ `bounces` på dokumentets scrollvy (installerade appar stänger av den, och deras gamla skal stänger även av
  inre ytors studs vid återkomst från bakgrunden = "första svepet studsar inte"). Android får det direkt. ⛔ Lås aldrig
  skalet till skärmens höjd för en studs (Mer-provet gav svarta band).
  **TILLFÄLLIGT tills 1.7 (ägaren)**: i iPhone-appar ≤ 1.6 (`FoilioApp/x.y` i UA, stämpel `data-ios-bounce-fix` i
  rotskriptet) rullar flikarnas skal (Utforska, Samling, Community/forum, Mer) i EGEN yta över hela skärmen
  (`components/layout/tab-bounce.tsx` + "TILLFÄLLIG STUDS" i globals.css). `MARKETING_VERSION` är 1.7 ⇒ nya bygget
  stämplas aldrig. ⛔ Riv allt (lista i tab-bounce.tsx) när 1.7 är tvingande. Prov: `work/autoscan/e2e-tab-bounce.mjs`.
- **MER (M-E), BEVAKNINGAR OCH INSTÄLLNINGAR I NYA UTSEENDET SEDAN 2026-12-02 (ägarbeslut, godkänt på canvasen)**:
  Mer utan foliekort och utan logotyphuvud på telefon (`/mer` i `OWN_MOBILE_TOP`): namnet som rubrik, "Kvar i <månad>" som
  två glasrutor (skanningar ∞ för Pro, AI-gradering x av y med turkos streck, ikonen en slab), vit Pro-knapp för gratis,
  en platt lista (Inställningar = reglage-ikon). Gästen: samma sida, skanningsrutan läses på telefonen (enhets-id).
  Bevakningar: ordflikar + antal, en PRO-rad överst för gratis (missade påfyllningar när de finns), glasreglage.
  Inställningar: sökpiller + platta rader + "Plan". `/mer/om`, `/mer/kontakt` (textruta → `/api/contact`, mejl till
  hej@scoutr.se med avsändaren som svarsadress, bara inloggade, 5/dygn) och `/mer/prenumeration` (bara Pro; riktiga
  räkningar, inga betalningsräknare); publika `/om` och `/kontakt` orörda (SEO, villkor §8). Kvar på canvasen: Notiser, Utmärkelser, Bjud in, Gradera,
  Meddelanden, Nyheter (tre förslag var, väntar på ägarens val). Prov: `work/autoscan/e2e-mer.mjs`.
- **UTFORSKA I NYA UTSEENDET SEDAN 2026-12-02 (ägarbeslut, hör till samma paket som raden nedan)**: på telefon inget
  sidhuvud på `/produkter`, bara den långa sökrutan; snabbraden som ord; nya produktkort (delas med setsidor och
  sökträffar); arken i samma utseende, panel till höger på bred skärm; set-filtret som förut med putsad design.
  Regler: `ui-shell.md` "UTFORSKA I NYA UTSEENDET". ⚠️ Provat lokalt mot sådda produkter, inte på telefon.
- **MENYRAD, TILLÄGGSARK OCH KORTVY I NYA UTSEENDET SEDAN 2026-12-01 (ägarbeslut, släppt för alla i ett svep)**:
  (1) **Menyraden = "Ön"**: platsen man står på breddas och får sitt namn (`bottom-tabs.tsx`, regler i `ui-shell.md`).
  (2) **Tilläggsarket = "5b-K2"** (`collection-quick-add-popover.tsx`): bild + pris, Rått/Graderat och skick som ord, små
  knappar för version/pärm/köpt för, antal bredvid den vita knappen. ⛔ Ingen text under priset utom när ett graderat
  kort saknar graderat pris; aldrig "≈". (3) **Kortvyn = "KV-E10"** (`product-detail-view.tsx` m.fl., telefon + bred
  skärm): raden över priset utan källa i parentes; graderat = en rad BRICKOR över kurvan (bolag + betyg, sålt pris,
  lägsta till salu) — tryck = betygets kurva ERSÄTTER kurvan, tryck på vald = betygen som rutnät, krysset vid rubriken
  = tillbaka till ograderat; källorna väljs i arket "Visa i kurvan" (en eller flera i SAMMA kurva) bakom en liten knapp.
  ⛔ **Kurvan har EN FÄRG PER SORTS KÄLLA** (ägaren, går före en-accent-regeln för just linjerna): Cardmarket turkos,
  annonser/"till salu" bärnsten `#d9890b`, sålt violett `#8b7cf6` — tokens `chart.*` = `SOURCE_COLORS` (vaktat av
  `brand-color-sync.test.ts`; Tradera-knappens färg följde med till bärnstenen). **Bevaka-arket** har prisfall med
  målpris (Varje prisfall / −5 / −10 / −20 % / Eget pris — procenten fyller samma `targetPrice`), **"Något fel?"** är
  rutor två i bredd. Bred skärm: arken blir panelen till höger (Samlingens mönster). `PAGE_EPOCH` 21 → 22.
  ⚠️ Antalet affärer står inte längre UT på graderade priser (bara i `title`) — ägaren godkände brickorna så; säg till
  honom om det ska tillbaka. ⚠️ Provat lokalt med låtsad data (inga lokala produkter), inte på telefon och inte den
  riktiga breda produktsidan. Prov: `work/autoscan/e2e-{meny,kortvy,kv-sheets,lagg-till-k2}.mjs`.
- **GLID OCH SVEP BARA PÅ TELEFON SEDAN 2026-12-01** (ägaren: produkten gled in på datorn): bredden avgör först
  (`lib/swipe-navigation.ts`), regler i `ui-shell.md`.
- **SAMLINGEN ÄR EN NY YTA FÖR TELEFON OCH BRED SKÄRM SEDAN 2026-12-01 — GAMLA VYN ÄR BORTTAGEN (ägarbeslut)**:
  upplägg B-2 från canvasen. Telefon: pärmen som en knapp, tre kort i bredd med värde och vinst per kort, vinsten uppe
  vid värdet. Bred skärm: pärmarna i en vänsterspalt, sex kort i bredd, arken som en panel till höger — sajtens
  sidhuvud orört. Kortets ark (skick, köpt för, gradering, pärm, visa produkt, sälj, ta bort — sparas när arket stängs),
  favoritstjärna + "Favoriter först" (`CollectionItem.favorite`). **Setsidan i samlingen** (`/samling/set/<id>`): varje
  kort i setet, de man har i färg och de man saknar gråa, Kort/Master set. **Samla utan konto**: gästens skannade kort
  sparas på telefonen (aldrig på servern) och flyttas in i kontot vid inloggning. Borttaget med gamla vyn: "Lägg till
  manuellt" på bred skärm. ⚠️ Provat lokalt, inte på telefon — läs ägarens första intryck och loggarna.
  Regler: `.claude/rules/collection-portfolio.md` överst.
- **NYA SÄLJFLÖDET (TRADERA) ÄR SLÄPPT FÖR ALLA SEDAN 2026-11-30 (ägarbeslut)**: `FEATURE_SELL_FLOW_PUBLIC=1` i Railway
  (ta bort variabeln = gamla säljarket tillbaka). "Sälj på Tradera" i skannerns granskning → var för sig / tillsammans /
  blanda → listan → alla annonser läggs upp i tur och ordning (`scanner-v2-sell.tsx`, `lib/sell-flow.ts`, `lib/tradera-group.ts`).
  ⚠️ Provat bara mot mockad Tradera vid släppet — första riktiga annonserna ska läsas. **Samma flöde från Samlingen sedan
  samma dag** ("Sälj" på ett kort, "Sälj N på Tradera" i väljläget, "Vilka exemplar?" för kort man äger flera av), även för
  FÖRSEGLADE produkter (egna skickord, egen frakt från 1 kg — kortens brevfrakt gäller aldrig en ask); bred skärm har gamla arket
  kvar. Arken med textfält glider upp över tangentbordet (`V2Sheet keyboardLift`); Samlingen under flödet flyttas i parallax.
  Kvar: "Till salu"-märkning i skannerns granskning. Regler: `.claude/rules/scanner.md` sist.
- **SVEPET MELLAN SIDOR FINSLIPAT 2026-11-30** (ägaren bad om det): samma utseende, mindre arbete — kopian av sidan under
  tar bara med det som syns, ligger färdigritad under produktvyn, inglidningen är CSS-animationer, svepet börjar utan hopp.
  ⛔ Reglerna (sex punkter + prov) står i `.claude/rules/ui-shell.md` "SVEPETS FLYT"; vaktat av `swipe-underlay.test.ts`.
- **NYA SKANNERN ÄR SLÄPPT FÖR ALLA SEDAN 2026-11-28 (ägarbeslut)**: `FEATURE_SCANNER_V2_PUBLIC=1` i Railway (står i
  `.railway/railway.ts`; ta bort variabeln = gamla vyn tillbaka, ingen kodändring). Första delen av appens nya
  utseende — resten (menyrad, Samling, Community, Mer) ritas på canvas först, ingen kod före ägarens godkännande.
  Nya vyn = `scanner-v2*.tsx`: kameravy, Auto/Ett kort/Flera kort, granskningsrutnät, kortark, sökark, Pro-ark
  ("P-B") + kontoark för ej inloggad; osparade kort ligger kvar när skannern stängs. Gamla vyns kod ligger kvar
  bakom flaggan. ⛔ Prova ändringar med `work/autoscan/e2e-bulk.mjs` / `e2e-free.mjs` (riktiga sidan, låtsaskamera)
  före "live". ⛔ Ark som hackar: pausa bakgrundsarbetet FÖRST (live-pollen). Regler: `.claude/rules/scanner.md`.
- **PRIS PER SKICK = PROCENT AV CARDMARKETS NM (ägarbeslut 2026-10-26)**: Cardmarkets sju skick (nytt enum-värde
  `LIGHT_PLAYED`), två tabeller efter NM-pris (< 100 kr: 100/100/95/80/63/44/33, ≥ 100 kr: 100/100/92/75/57/38/25),
  alltid märkt "Uppskattat". Ingen officiell branschstandard finns — talen är MÄTTA på ~10 000 kort ur CardTraders
  golv (`lib/condition-prices.ts`). CardTraders egna skickpriser visas inte längre. ⛔ Mät om kvartalsvis
  (`scripts/condition-ratio-report.ts`-metoden) och visa ägaren nya tal FÖRE ändring. Samlingsvärdet värderar lösa kort på sitt skick (`valueRawCollectionItems`; förseglat och eget `estimatedValue` orörda, slab med affärer på affärerna).
- ⛔ **DOLT TILLS ÄGAREN SÄGER TILL (2026-10-26)**: Discord-knappen i SIDHUVUDET och veckoserien —
  en spak per funktion i `src/lib/hidden-features.ts`. Giveawayn SYNLIG igen sedan 2026-10-31 (ägaren). Veckoserien dold = inget kort, inget firande och ingen
  ny dag bokförs (`recordActivity` → null); redan intjänad påfyllning gäller månaden ut. Giveawayns lotter räknas
  fortsatt ur aktiviteten. Veckoserie-raden är struken ur `app-release.json` (1.6) — lägg tillbaka den vid påslag.
- **PRISER = CARDMARKET + KATALOGLUCKOR STÄNGDA (ägaren 2026-10-15: "fel priser, kort saknas, ta bort
  CardTrader, visa sålt")**. Revision mot leverantörens hela feed (EN 23 426 + JP 21 651 rader): JP komplett,
  EN-felen hade tre orsaker — utropsvakten fällde äkta engelska premier, CardTrader tog rubriken (1 251 kort),
  SVP-promos frusna sedan juni. Regler: `cm-pricing.md` punkt 3–5 överst. ⛔ **CardTrader prissätter bara
  där CM saknar NM-pris** (Reverse Holo, 1st Edition utanför Base) — aldrig ett kort med CM-pris. Graderade
  rutan visar SÅLT (eBay, annars Tradera; `cellSold`), begärt bara märkt "Till salu". **Katalogluckor**:
  Prize Pack 1–9 (1 271 kort) via `import-en-set-from-provider.ts --new-episodes` (veckosteg); kort som
  BARA finns på Cardmarket (temadäckens stämplade tryckningar som Moltres xDRI 229, JP-startdäck, WCD,
  Battle Academy, tränarkit) via `scripts/import-cm-only-singles.ts` — identitet ur CardTraders katalog
  (namn/nummer/tryckning/`pokemon_language`, bara EN+JP), id + pris (prisguidens UPPSKATTNING) + bild ur CM,
  `tcgExternalId "cm:<idProduct>"`. ⛔ Nya kort föds bara i HELT nya set; i set vi har länkas bara (underset
  med annat nummerformat gav annars dubbletter). ⛔ Skannern indexerar inte omtrycken (`lib/scanner-exclusion.ts`
  — samma konst + nummer som originalet hade stulit träffar); de visas som VAL under originalet (samma namn + samma siffror ⇒ först bland syskonen och `sameArt`). **Undantag sedan 2026-10-23**: unika cm-kort (inget vanligt kort med det normaliserade namnet, ingen WCD, konst < 0,9 mot indexet) får `Card.scannerInclude` (154 st, Ancient Mew) av `scripts/build-scanner-unique-cards.ts --apply` — veckosteg i import-new-sets.yml efter konstavtrycken, före engine-sync. Veckoimporten kör `import-cm-only-singles.ts --apply --labelled --fill-ct-sets`. Kinesiska/koreanska CM-set ingår aldrig. **+2026-10-23** (`--fill-ct-sets --labelled`): 783 kort i våra CT/CM-byggda set (WCD, League/Misc Promos — Ancient Mew —, Battle Academy, startdäck) + 50 stämplade varianter; ⛔ aldrig i speglar av pokemontcg.io-set eller CT:s "Pokémon Center" (= våra "Specialversion").
  **Ägarbeslut samma kväll (frågat, besvarat)**: (1) CardTrader BEHÅLLS på 1st Edition utanför Base; **Reverse Holo
  prissätts sedan 2026-10-23 av leverantörens `include_variants` (CM:s engelska NM-golv för reverse, verifierat mot
  CM:s filtrerade sidor) med CardTrader som RESERV** där leverantören saknar värde — `cm-pricing.md` punkt 8. (2) Utropsvakten behålls (EN med
  språkbekräftelse, JP utan) — **10x + glapp > 25 € sedan 2026-10-16** (ägaren, frågat: 4x fällde en äkta NM-From på 446 kort). (3) Graderade rutor utan affärer visar begärt märkt "Till salu", aldrig omärkt.
  (4) Rubriken: en Tradera-annons slår ALDRIG ett CM-pris (`headlineCandidates`, ersätter 09-22-regeln för rubriken).
  **CM-only-korten**: pris = prisguidens `low` (= CM:s From; enspråksutgåvor ⇒ inget språkfel), levande; vakt från 2 €
  (`cmOnlyGuidePrice`); ⛔ **`low` är lägsta annons i ALLA skick** — sedan 2026-10-23 måste den vara ≥ 50 % av lägsta försäljningssnittet, annars uppskattning (Ancient Mew: Poor-exemplaret 19,95 € visades som pris, NM ≈ 109 €). Bild = CardTraders blueprintbild via `/api/ct-image` (CM:s singelbilder kräver expansionskod
  vi saknar), reserv = originalkortets bild. **Setbrickor**: set utan (eller med död) logotyp får en ritad bricka av
  tre kort (`scripts/generate-set-tiles.ts`, `public/set-logos/generated/`, 184 set 2026-10-15).
- **PRO = 59 KR/MÅN ELLER 12 MÅN À 39 KR MED 14 DAGAR GRATIS (ägarbeslut 2026-10-19)**: befintliga prenumeranter
  behåller 49 kr (gamla priset ligger kvar i alla butiker — inget besked behövs). Paywall-arket = design "A+"
  (kortet man stod på + låsta Tradera/graderat-rader i turkos, planval med 12 månader förvalt). iOS-åtagandet
  kräver nytt Codemagic-bygge (RC 13.7.4); webbens bindning hålls av Stripe-webhooken. Påminnelse dag 12 i
  morgonrundan. Regler: `billing-entitlements.md` sist.
- **FOILIO HETER SCOUTR SEDAN 2026-10-12 (ägarbeslut, EUIPO-anspråket på FOILIO)**: all synlig text, mejl, logga
  (`public/brand/scoutr-*`, källfiler + generatorer i `work/scoutr-logo/`, original-6 sparad som alt) och domänen
  **scoutr.se** (Cloudflare-zon, Railway-domän, Resend verifierad; Brevo används INTE längre — bulk går via Resend).
  ⛔ Interna id är MEDVETET kvar: `se.foilio.app`, UA-taggen `FoilioApp/`, `x-foilio-device`, skannerpluginet
  `foilio-text-recognition`, lagringsnycklar `foilio:*`, skrapans `FoilioBot` — ett byte hade brutit installerade appar.
  foilio.se är kvar som ANDRA värd: `LEGACY_HOST_REDIRECT_TO` (Railway) ger webbläsare/crawlers 301 till scoutr.se
  (`lib/legacy-host.ts`), men de INSTALLERADE APPARNA (≤1.4 laddar foilio.se) undantas tills 1.5 är tvingande
  (`app-release.json` `minVersion`). `/api`, `/.well-known` och filer hoppas av middleware-matchern ⇒ webhooks som
  pekar på foilio.se fungerar. Mejl: scoutr.se är PRIMÄR domän i Google Workspace sedan 2026-10-18 (användaren omdöpt till milos@scoutr.se; milos/hej/info/kontakt/support@foilio.se är alias, foilio.se sekundär domän — ta aldrig bort den; DKIM `google._domainkey` på båda, MX smtp.google.com); `EMAIL_REPLY_TO`/`LEGAL_ENTITY_EMAIL=hej@scoutr.se`. ⛔ Behåll foilio.se ≥ 1 år (gamla appar, 301-ranking, Google-kontot heter numera milos@scoutr.se). Memory:
  `project_rename_to_scoutr`.
- **VECKOBREVET ÄR STOPPAT — VECKOPUSH OM SAMLINGEN I STÄLLET (ägarbeslut 2026-10-13, brevet kändes spammigt)**:
  mejlsteget i `scrape-all.yml` är borttaget (koden + `weekly-digest-manual.yml` finns kvar, inställningsraden är dold).
  `src/jobs/portfolio-push.ts` = steg på samma plats: söndagar (UTC, `PORTFOLIO_PUSH_WEEKDAY`), aldrig under tysta
  timmar, högst en gång/vecka (`JobMarker "portfolio-push"`, stämplas FÖRE utskicket). Text i `lib/portfolio-push.ts`
  (testad): värde + MARKNADENS rörelse på poster ägda ≥ 8 d (nyskannat är ingen vinst; procent bara när de är ≥ 90 %
  av värdet) + största lyft (≥ 20 kr, ≥ 5 %). Spak `notificationSettings.portfolioPush` (saknad = på), `push` är
  master. iOS-only (APNs). Torrkörning: `scripts/portfolio-push-run.ts --dry-run --force` (70 mottagare 10-13).
- **GRADERADE KORT I SLAB I SAMLINGEN (ägarbeslut 2026-10-15, Pro)**: en post med bolag + betyg ritas i sin slab med
  bolagets etikett-REPLIKA (`components/features/graded-slab.tsx`; PSA/CGC/BGS/SGC/TAG egna, övriga generisk — ägaren valde
  repliker medvetet; ber ett bolag oss ta bort sin ⇒ generisk samma dag) och värderas på SÅLDA affärer (`lib/graded-value.ts`:
  median av de 5 senaste inom 365 d, eBay först, Tradera som reserv, aldrig blandat, ALDRIG begärt). Inga affärer ⇒ ograderat
  värde + raden "Inget graderat pris ännu". Läses vid request ur `GradedSale` (skrivs bara av nattsvepen ⇒ ingen ny tabell);
  slabbar är platta i värdegrafen och utanför movers. Gratiskontot: kortet som vanligt + låst betygschip ⇒ paywall-arket med
  SITT kort i slabben (`preview` i `openPaywallOrNavigate`, samma ark/rader/knapp). Graderingen SPARAS även för gratis.
  `computeCollectionValue` slår upp planen själv (eller `graded:`). Bolag/betyg: `lib/graded-slab.ts` (PSA har inget
  9.5; SGC/TAG valbara). Graderingen väljs även VID TILLÄGG (2026-10-15): "+"-arket, produktsidan (`GradingPicker`,
  bara kort) och skannerns granskningsrad (två väljare) — gratis ⇒ förhandsvisande paywall efter sparat (`lib/slab-preview.ts`).
  ⛔ **eBay-SVEPEN VÄLJER I NIVÅER sedan 2026-10-15** (`jobs/graded-sweep-select.ts`): bevakade + ägda graderade varje
  natt → heta (visade 30 d, ej kollade på 3 d) → värdefulla (≥ 50 kr, äldst först) → svans (15 % reserverad). MÄTT: kort
  < 20 kr gav eBay-affärer på 0,8 %, ≥ 200 kr på 42 %, och rotationen över hela katalogen lät Mega Darkrai ex 116 stå
  okollad 30 d (begärt döljs efter 14). Jobbtaket i `tradera-sold-sync.yml` 110 → 150 min (10-07/10-09 dog i taket).
  ⛔ **eBay-SÅLT FRÅGAR LEVERANTÖRENS EGET ID (`Card.tcggoId`, skrivs av cardmarket-refresh)** — deras `tcgid` är inte
  vårt för de nyaste seten ("PBL-116" mot "me5-116") och gav 0 affärer för hela seten (Darkrai 116: ~150 hos dem).
  Profilsidan visar fortfarande ograderat (v1). Memory: `project_graded_slabs_portfolio_2026_10_15`.
- **GIVEAWAY MED LOTTER (2026-10-13, ägarbeslut)**: `/giveaway` (routegrupp `(mer)`, gäster ser pris + krav), pris
  30th Celebration ETB — ENDA vinsten (ägarbeslut 2026-10-13, inga Pro-pris). Start 2026-10-26 00:00 (flyttad från 10-15, 10-17, 10-20 och 10-23, ägarbeslut; DOLD före: 404 + ingen Mer-rad, admin ser den; flytta med `GIVEAWAY_STARTS_AT`). ⛔ Aktivitet RÄKNAS från 2026-10-23 (`countsFrom`, `GIVEAWAY_COUNTS_FROM`) — den var öppen den dagen innan den doldes, och det som hann göras får inte försvinna, slut 2026-11-17 23:59 svensk tid
  (ägarbeslut 2026-10-31: INGET förtida slut vid 1 000 TikTok-följare längre; `GIVEAWAY_CLOSES_AT` flyttar slutet).
  Lotter (`lib/giveaway.ts`, ren + testad): anmäld 5 · skannat UNIKT kort i samlingen 1 st (max 100) · inbjuden vän
  som verifierat OCH återbesökt 10 st · +5 per sådan vän som gick med i Discord VIA SCOUTR som NY medlem (`Invite.discordJoinedAt`, satt när Discord svarar 201 — redan medlem ger inget; dragningen kollar INTE om vännen är kvar, ägarbeslut 2026-10-31). **Länken delas; koden skrivs in BARA på giveaway-sidan (ägarbeslut 2026-10-31)** — inte i onboardingen (`redeemInviteCode`, 7 dagar) — för länkens cookie når inte fram via appars inbyggda webbläsare; `Invite.source` = "link"/"code" syns i admin → Giveaway — INGET TAK på inbjudningar sedan 2026-10-31 (ägarbeslut) · restock-larm 5 · Discord kopplat via "Koppla Discord" (lägger in
  personen i servern; kollas inte vid dragningen) 5 · "Följ på Facebook" 5 (SJÄLVDEKLARERAT, verifieras inte — ägarbeslut 2026-10-31; `GiveawayEntry.facebookFollowedAt`) · klar AI-gradering 3 st (max 3 = gratiskvoten) ⇒ inget max per person. Admin → Giveaway visar varje deltagares lotter + inbjudna vänner. Anmälan kräver INGA användarnamn sedan 2026-10-31 (vinnaren uppger dem via e-post). ⛔ Lotterna LAGRAS INTE — räknas ur
  `ScannerJob.addedCardId` (ett jobb = ett kort, satt av `POST /api/collection` när skannern skickar `scanJobId`),
  samlingen (borttaget kort dras av), `Invite` och `WatchlistItem` (`services/giveaway.ts`, 60 s personlig cache).
  ⛔ Bara SKANNADE kort ger lotter (ägarbeslut): Pro kan skanna fler än gratiskontots 30/mån — känd avvägning, tagen
  av ägaren mot rådet att räkna även sökta kort. Följ/kommentera/tagga går inte att verifiera via API ⇒ krav som
  kontrolleras manuellt på vinnaren. Dragning: `scripts/giveaway-draw.ts` (viktad, deterministisk på seed, logg med
  e-post till OS-temp — aldrig repot). ⛔ Reglerna lovar att användarnamnen raderas senast 3 mån efter dragningen
  (`GiveawayEntry`) — gör det.
- **COMMUNITY MED BUTIKSRAPPORTER (2026-10-03)**: Forum heter Community i UI:t; befintliga `/forum`-länkar fungerar. Flödet visar breda bildinlägg med bildserier, avatar, bildtext och gilla/spara/dela/kommentarer. Bildserien följer fingret med native scroll-snap, laddar först en miniatyr och förbereder grannbilder vid användarens interaktion; nya förhandsbilder görs i klienten (768 px), gamla 320 px fungerar fortsatt. Flödet filtreras med EN rad i tre lägen — Allt · I butik · Köp & sälj (`lib/community-feed-modes.ts`) — och "I butik" har växeln **Bara färska fynd** (Finns, ≤ 12 h, senaste rösten inte "inte kvar"; cachenyckeln bär ett 10-minutersfack). Fyra tomma grupper är dolda i skrivrutan (finns kvar i DB). Nya butiksrapporter kräver en katalogprodukt (`productSlug`); API:t verifierar synlig produkt och hämtar namnet ur katalogen. Katalogsöket visas direkt i statusarket; äldre fritextrapporter behålls. Pris i butiken är obligatoriskt för alla tre statusar (positiva heltalsöre + SEK), visas direkt och sparas på rapporten; gamla rapporter har null pris. Det nya formuläret begär ingen besökstid eller GPS, tid sätts vid delning. Kommentar/bilder är fortsatt valfria. `CommunityStore` är en FYSISK filial (förslag granskas före publicering); `CommunityStoreReport` hör till ETT vanligt communityinlägg och delar dess moderering/GDPR-radering. Närhet är FRIVILLIG: tidigare besök kan rapporteras hemifrån. Enhetens koordinater behandlas tillfälligt och sparas aldrig i rapporten; bara en ungefärlig signal när färsk, exakt GPS ligger nära en godkänd butiksposition. **Signalen verifierar INTE ett besök.** Besökstid, inte publicering eller svar, avgör sortering och färskhet (12 h ⇒ aktuell status okänd). Ort/butik/produkt filtreras på uttryckligt tryck, ingen DB per tangenttryck. Katalogen cachas 24 h, rapportflödet delas i cache och invalideras vid skrivningar. Inga nya crons eller leverantörsabonnemang; trafikens merkostnad är OMÄTT. Karta-fliken har Leaflet + OSM, klustrade markörer och butiker i kartvyn (panorering helt i klienten). ⛔ **INGEN PLATSÅTKOMST ALLS sedan 2026-10-05 (ägarbeslut)**: Min plats, användarens kartpunkt, "jag är vid butiken" i förslagsformuläret, `geolocation=(self)` (nu `()`), Androids LOCATION-behörigheter och iOS usage-strängen är BORTTAGNA; servern tar fortfarande emot äldre klienters valfria `location` men inget nytt skickar den. Bara den öppnade kartan laddar tiles enligt OSM-policy, ingen offline/prefetch. 327 källkontrollerade filialer (49 Lekextra, 124 Lekia, 12 Webhallen, 44 Kandyz, 71 Hemmakväll, 2 Costco, Gekås Ullared och 24 specialistfilialer) i `src/data/community-stores-curated.json`, 314 med källkontrollerade filialkoordinater; engångsimport via `scripts/seed-community-stores.ts --dry/--apply`. Ingen gissad position: 13 filialer (12 Hemmakväll + Leksaksaffären) väntar på position och visas med adress; `seed-community-stores.ts --fill-positions --apply` fyller BARA null-positioner. Lekextra/Lekia/Webhallen/Kandyz-filialers kortsortiment är obekräftat och märks uttryckligen så; kedjans Pokémon-varor är inte bevis för TCG-sortiment i varje filial. Nya butiksförslag kan få en kartpunkt även hemifrån. Kartloggor är begränsade till 40 px oavsett zoom; frivillig Leaflet-prefix visas inte, OSM-attribution behålls. Ett tryck på en bild gör INGENTING (ägarbeslut 2026-10-09) — profilen nås via namn/avatar, foton zoomas genom att NYPA (`use-pinch-zoom.ts`, kopia i fast lager som fjädrar tillbaka). Profilens Inlägg = 2-kolumners 4:5-rutnät (`profile-post-grid.tsx`); en ruta öppnar en helskärmsvy (portal, z-45, bakåt stänger) med personens inlägg i flödesform från det valda. Kommentarer glider upp i appens gemensamma bottenark utan sidbyte; Bakåt stänger arket. Kommentarläsningen cachas delat i 1 h med samma modererings-/GDPR-invalidation som flödet, ingen pollning. Inläggsmenyn behåller anmälan/radering/marknadsåtgärder. Profilens namnrad sitter fast i profilens egen scrollbehållare; desktop har sidhuvudet ovanför. Community har bara Flöde/Karta; kartan har sök/följfilter/platskontroll ovanpå och en butikslista under samt en större sökbar lista med alla matchande filialer, även utanför kartvyn/utan position. Kartan flyttas direkt med fingret utan aktiveringsknapp. En färdig ortsökning zoomar till ortens verifierade filialpunkter; delvisa ortnamn ger tryckbara förslag, utan geokodningstjänst eller nya DB-anrop. Alla butiker i kartvyn visas under kartan och scrollar som EN sida utan egen scrollbehållare eller kapning till fyra rader; den större listan har alla filialer oberoende av kartvyn. Rader är hela tryckytor och öppnar butiksdetaljer utan omordning, hop-scroll eller panorering; Visa på kartan är en uttrycklig åtgärd. Kataloglistan sorteras efter ort. Butikens status läses vid öppning i bottenark, gamla rapportlänkar fungerar där. Mobilens profilhuvud använder top-0 i behållaren som redan har safe-area-padding (59 px telefoninset gav annars 118 px). Statusarket visar katalogprodukt + tre statusval + obligatoriskt pris; kommentar och bilder är valfria och dolda under Fler detaljer (valfritt) tills användaren expanderar. Ingen besökstid eller GPS-kontroll visas. En delad status behåller kartan/flödet öppet.  Riktade pushlarm är ännu inte påslagna. **Färska rapporter (Finns/Slut, ≤ 12 h) postas till Discords butikslarm-kanal sedan 2026-10-04** (`lib/discord-store-report.ts`, samma kanal som restock-lanens `"stores"`); "Säljs inte" postas aldrig. Andra medlemmar röstar på en färsk rapport — **Finns kvar / Inte kvar** (Slut-rapport: **Fortfarande slut / Finns igen**); rapportkortet har ingen dela/spara och åtgärderna ligger längst ned. Varje röst redigerar samma Discord-meddelande, aldrig ett nytt. ⛔ Meddelande-id:t sparas på rapporten (`discordMessageId`) och spegeln raderas med inlägget, vid moderatorns döljning och vid kontoradering. Källrevision: `docs/COMMUNITY-STORES-AUDIT.md`. Regler: `.claude/rules/community-v2.md`.
- **BUTIKSNYHETER FRÅN INSTAGRAM → DISCORD (2026-10-05)**: `store-social.yml` (startas av restock-lanens
  `kickoff` var ~20:e min) läser utvalda butikers senaste inlägg via Metas **Business Discovery** (gratis, officiellt;
  vårt IG-konto @bostkie + Page-token som inte går ut, `META_ACCESS_TOKEN`-secret) och postar Pokémon-släppbesked
  till kanalen `STORE_SOCIAL_CHANNEL_ID`. ⛔ Facebook och TikTok ingår INTE (inget läs-API vi får), Stories syns inte.
  ⛔ Ingen AI (ägarbeslut): domen är `classifyStorePost` (`lib/store-social-filter.ts`, fixturer = riktiga inlägg).
  ⛔ Bara SET och FÖRSEGLAT (ägarbeslut 2026-10-06): kräver setnamn (katalogens nya + kommande set, `set-names.json`
  bredvid ruttabellen) eller produktord; Pokémon-merch (Polaroid, plush, figurer, kläder, spel) fälls alltid.
  Undantag: en FÖRSENING ("Pokemon som skulle släppas idag är försenat") går fram utan setnamn — kräver Pokémon i
  brödtexten och inget fraktord (PostNord, beställningar), annars hade leveransförseningar slunkit in.
  ⛔ DB-fri; Metas tak 200 anrop/h ⇒ högst 45 konton per körning, ROTERAR via markör i state; samma text från
  flera filialer postas en gång per 7 d (`lib/store-social-rotation.ts`). Scriptet slutar vid 90 %. Handtagen: `src/data/store-instagram.json` — ⛔ BARA
  ägarens utvalda (2026-10-06): billiga butiker med direktleverantör som FAKTISKT postar om Pokémon (Swepoke,
  Speltrollet, Fantasia North, Manatörsk, Spelexperten, Alphaspel, Lekia + 34 Lekia-, 21 Kandyz-, 10 Hemmakväll- och 5 Lekextra-filialer vars inlägg passerar filtret, 2026-10-06, + GameShop.se — 78 konton). Döda konton (Goblinen,
  Dragon's Lair) och kedjor som aldrig postar Pokémon (Webhallen, MaxGaming, SF-Bok) är utelämnade med flit. Ny butik
  seedas tyst. Utdrag + länk ut, aldrig hela inlägget. Token dör om ägarens FB-lösen byts ⇒ röd körning (kod 190).
- **MEJLEN = "SVART HOLO" (ägarbeslut 2026-10-06)**: alla mallar i `src/emails/templates.ts` delar palett, sidhuvud
  (märket som bild + "Foilio" som TEXT, så en blockerad bild aldrig blir en trasig ruta) och en foliekant överst i kortet.
  Produktlarmen visar produktbild + butikslogga (`AlertMedia`, skickas in av `services/notifications.ts`; relativa
  URL:er görs absoluta mot APP_URL-konstanten), knapp till BUTIKEN och "Jämför alla butiker i Foilio" till vår sida.
  ⛔ Inga pilar ("→") i mejl (ägarbeslut, vaktat i `email-templates.test.ts`). Veckobrevet har kvar sitt EGET skal.
- **UPPDATERINGSSKÄRMEN I APPEN (ägarbeslut 2026-10-06, ersätter remsan)**: helskärm när en nyare version finns,
  med nyheterna ur EN fil för båda telefonerna: `src/data/app-release.json` (version, datum, `minVersion`, nyheter sv/en).
  ⛔ Vid varje släpp: skriv filen. iPhone visar den först när App Store HAR versionen (Apples lookup, som också
  ger DATUMET — filens datum är bara reserv/Android; 1.4 stod på 8 okt men släpptes 6 okt); Android först
  när `androidOnPlay: true` (sätt den när Play publicerat — inget publikt uppslag finns). Under `minVersion` = tvingad
  (ingen "Senare"). Domen: `lib/app-release.ts` (testad). Webben/inget native-bygge.
- **FOILIO.SE-LÄNKAR ÖPPNAR APPEN (2026-10-06)**: AASA + `applinks:foilio.se` (codemagic.yaml) + Android
  `autoVerify`; `AppLinkHandler` navigerar. ⛔ Android kräver `public/.well-known/assetlinks.json` med Play-nyckelns
  SHA-256 — finns (två fingeravtryck, verifierat mot Googles Digital Asset Links-API 2026-10-20). ⛔ Slå aldrig på Resends klickspårning — omskrivna länkar öppnar webbläsaren.
- **LIVE** på https://foilio.se — **Railway** (`divine-reflection/PokeFinds`) + Neon serverless Postgres
  (Frankfurt). Deploy = `git push origin main` (Dockerfile, node:22-slim). Ingen Vercel. Railway blockar
  SMTP-portar → mejl via Resend HTTP API (`src/lib/mailer.ts`).
  ⛔ **Railway-inställningarna bor i `.railway/railway.ts` (Infrastructure as Code) sedan 2026-09-02.**
  `railway.json` är BORTTAGEN 2026-09-02 (Config as Code, cutoff 2026-12-01) — värdena APPLICERADES med
  `railway config apply` och ligger i tjänstens inställningar; `railway config plan` ska visa "up to date", allt
  annat är drift från dashboarden. ⛔ Återinför aldrig railway.json — en tjänst kan inte styras av båda systemen. Filen pinnar `restartPolicyType: ALWAYS` (självåtervinningen
  KRÄVER den — sajten låg nere 6,5 h 2026-08-31 när den saknades), `sleepApplication: false` och
  `build.watchPatterns` (pushar som bara rör `.github/`, `docs/`, `tests/`, `.claude/`, `ios/`, `android/` eller
  `*.md` deployar INTE — varje deploy nollar FETCH-cachen; 9 deployer/dygn mätt 09-01). ⛔ Kör `railway config
  plan/apply` från **PowerShell** med `@railway/cli/bin` först i PATH — i Git Bash pekar `$_` på en MSYS-sökväg
  och SDK:ns versionskoll säger felaktigt "kräver CLI ≥ 5.42.1". `railway` (npm, devDependency) MÅSTE finnas i
  node_modules — CLI:n evaluerar filen med node.
- **Apex är kanonisk sedan 2026-08-14** (var `www`). DNS hos Cloudflare: `foilio.se` grå (DNS-only,
  CNAME-flattening → Railway, eget cert), `www` orange och existerar BARA för Redirect Rule → 301 till apex.
  ⛔ Registrera aldrig `www` som custom domain på Railway igen — då servar den appen parallellt.
  ⛔ **En 301 är gratis bara för webbläsare.** Stripes webhook-leverans, `curl` utan `-L` och de flesta
  API-klienter följer den INTE. Varje MASKINELL URL måste peka direkt på apex: `NEXTAUTH_URL`,
  `NEXT_PUBLIC_APP_URL`, Stripe-webhooken, OAuth-redirects (Discord/Tradera), `/api/revalidate`-defaults i
  workflows. Missas en är felet TYST — webhooken "levereras" aldrig, cachen invalideras aldrig.
  ⛔ Sessionscookien är host-only (`sessionCookieOptions`) → **byte av värdnamn loggar ut alla igen.**
  ⚠️ Cachade gamla NS-poster (~2 h TTL) får sajten att se död ut för enstaka användare — mät med
  `Resolve-DnsName foilio.se -Type NS -Server <resolver>` innan något felsöks i appen.
- **Katalog komplett**: ~173 set, ~20k singlar + ~2100 sealed (0 saknade mot pokemontcg.io). ~868 singlar
  + ~24 sealed saknar genuint CM-marknadsdata → ärlig "–"/döljs tills data finns.
  **+ Japanska singlar sedan 2026-08-29** (~5 550 kort, 47 set; 24 JP-set saknar kort hos leverantören) —
  regler i `.claude/rules/jp-sets.md`. RapidAPI-baslinjen är nu ~1 880/3 000 per dygn.
- **Priser**: singlar = Cardmarket engelska NM-"From" (RapidAPI) × live-kurs; sealed = CM `lowest`;
  graf/historik = CM trend. ⛔ **Sedan 2026-10-12 (ägarbeslut)**: en From > 10× högsta försäljningssnittet
  (och > 25 € över det; 4× t.o.m. 2026-10-16) är ett UTROP ⇒ uppskattning (EN + JP), och sealed tar ALDRIG guidens `low` (alla språk) som engelskt pris —
  se `.claude/rules/cm-pricing.md` överst.
- **PORTFÖLJGRAFEN FRYSES MED VÄRDET (2026-10-12)**: grafen slutar på dagen settle-steget senast körde
  (`JobMarker["collection-settle"]`) och ankras i `Product.settledTrendOre` — före nattens CM-jobb syns
  ingen ny dag, och snapshots andra jobb skriver rör inte kurvan.
- ⛔ **`useSession().update()` ÄR EN NO-OP HOS OSS** (`SessionProvider session={null}`): använd
  `refreshSessionToken()` (`lib/client-session.ts`). Köpt Pro syntes förut först efter 30 min/omlogg.
- **GRADERADE PRISER = TRE KÄLLOR, ALLA LIVE**: Tradera-sålt (`GradedSale`), eBay-SÅLT ur PRISLEVERANTÖREN
  (RapidAPI `/ebay-sold-offers`, sedan 2026-09-16) och eBay-BEGÄRT via Browse (sedan 2026-09-15). Arket visar dem
  som separata märkta rader. ⚠️ Browse-svepet fick `401 invalid_client` i Actions VARJE natt 09-15 → 10-06 (felformad
  GitHub-secret, steget var grönt ändå); secreten omsatt + verifierad i Actions 2026-10-06. Läs `[graded-ask]`-raden.
  ⛔ **RÅA KORT MED BETYG I TITELN (2026-10-06)**: "PSA 10 Contender/potential/utmanare/lockande", "PSA 10?" är
  OGRADERADE — `isAspirationalGradeTitle` slår nu även Traderas attribut-väg (säljaren fyller i PSA/10 på råa kort);
  två betyg eller omgradering/korsgradering i titeln = en slab. Och `gradedTooSoonAfterRelease`: inget graderat
  inom **21 dygn** från setets släpp (mätt: alla "graderade" ≤ 16 d var råa, första äkta slabbar 29 d) — gäller
  alla tre källor. 91 rader städades (`scripts/purge-implausible-graded.ts`). **BEGÄRT via EBAY BROWSE**: gratis (~5 000
  anrop/dygn per app), EN sökning per kort i kategori 183454 med aspekten `Graded:{Yes}`, bucketad per
  (bolag, betyg) ur TITELN med `detectGrading` (`lib/graded-ask.ts`, ren + testad) och skriven som ETT
  TILLSTÅND i `GradedAsk` (`jobs/graded-ask-sweep.ts`, steg sist i `tradera-sold-sync.yml`). Bevakade kort
  varje natt, resten roterar på `gradedAskCheckedAt` (~en vecka vid 4 000/dygn); läsmodellen döljer rader
  äldre än 14 d. ⛔ **BEGÄRT ÄR INTE SÅLT**: egen tabell bredvid `GradedSale`, egen rubrik ("Graderade till
  salu"), källa + antal + originalvaluta står UT. ⛔ Varje träff måste BEVISA sig (numret i titeln, språk,
  tryckning, fastpris — auktionsbud är inget begärt pris, lotter kastas); hellre tom rad än främmande pris.
  USD → öre via `priceOreFromUsd` (samma nollvakt som EUR). ⛔ 429 = sluta och skriv det som hann, aldrig
  retry. Nycklarna `EBAY_CLIENT_ID`/`EBAY_CLIENT_SECRET` är GitHub-secrets; ⛔ en NY produktionsnyckel svarar
  `401 invalid_client` tills "Marketplace Account Deletion"-undantaget är inskickat. `scripts/ebay-graded-probe.ts`
  provar en sökning utan DB. **SÅLT på eBay**: `jobs/ebay-sold-sweep.ts` (steg efter ask-svepet, ~600 anrop/dygn
  ur RapidAPI-kvoten, rotation `Product.ebaySoldCheckedAt`) ⇒ `GradedSale` med `source: "ebay"`, eBay UK i GBP;
  leverantörens matchning är LÖS ⇒ samma bevisvakter som ask-svepet; datat släpar ~2 mån. PriceCharting
  behövs inte längre — memory `graded-price-sources`.
- **SKANNERMOTORN UTAN AI ÄR SKANNERN FÖR ALLA, GEMINI AV (ägarbeslut 2026-10-14)** (`scanner-engine/`, egen
  Railway-tjänst som SOVER mellan passen): SIFT + faiss + RANSAC + inlärd bildvektor. `SCANNER_ENGINE_PRIMARY=all`
  (railway.ts). Skuggrapporten före bytet (7 d, 1 304 domar): motorn 85,8 % mot Gemini-skannerns 83,6 %; svaga
  punkten = EN ↔ JP-tryck (rätt kort oftast #2). ⛔ INGEN vision som reserv: svarar motorn inte avgör konstavtrycket
  ensamt (`identifyCard({ noVision })`), osäkert ⇒ valsteget. Telefonens on-device-nummer väljer mellan NAMNSYSKON i
  motorns topp-5 (`pickByLocalNumber`, replay 49 rättade / 4 förstörda); sessionens språkhint på motorn mättes NETTO
  NEGATIV — använd den inte. Graderingen (`GRADING_PROVIDER`) går fortfarande på Gemini. Skuggrapporten jämför inte
  längre två skannrar (motorlägesrader räknas bort) — följ rättelsefrekvensen i stället. Data i bucketen
  `scanner-engine/<DATA_VERSION>/`. Drift/kostnad: `scanner-engine/README.md`. ⛔ Allt som läggs till i Railway-dashboarden MÅSTE in i `.railway/railway.ts` — filen
  från 09-02 hade annars raderat bucketen + 14 variabler vid nästa apply; läs ALLTID "to destroy" i plan.
  **+ INLÄRD BILDVEKTOR SEDAN 2026-10-08 (ägarbeslut: "train the system if needed" + "skannern ska bli bättre
  för varje gång")**: finjusterad SigLIP2-base (tränad lokalt ENBART på katalogbilder med syntetiska
  mobilfoto-förvanskningar) som int8-ONNX i motorn (`EMB_VERSION`, bucket `scanner-engine/emb/<v>/`). Föreslår
  kandidater + AVGÖR när geometrin har < 15 inliers. Offline: suddiga/mörka foton 66,5 → 78,7 %, skarpa oförändrade.
  ⛔ Full int8 förstör modellen (cos 0,4–0,6) — fc2 + head ligger kvar i fp32. ⛔ Språket (EN/JP) avgörs fortfarande
  av motorns regionkontroll, aldrig av vektorn. ⛔ Samtyckta skanningsfoton får INTE tränas på (policyn). Träning +
  mätning: `scripts/scanner-proto/{train_embed,export_embed,hybrid_eval}.py`, `scanner-engine/test_emb.py`.
- **Google-/Apple-inloggning (kod klar 2026-08-29, AKTIVERAS AV ENV)**: webb = NextAuth-providers
  (`lib/auth.ts`), app = NATIVT SDK via `@capgo/capacitor-social-login` → id_token → provider
  `native-token` (verifieras mot JWKS i `lib/oauth-id-token.ts`). Google blockar sitt WEBBFLÖDE i
  WebViews — därför nativt; Apple på Android kör webbflödet (`appleid.apple.com` i `allowNavigation`).
  Knapparna visas bara när `GOOGLE_CLIENT_ID` / `APPLE_CLIENT_ID` finns (speglas till `NEXT_PUBLIC_*`
  i `next.config.mjs`, bakas in vid BYGGET). Apples client secret SIGNERAS I RUNTIME ur `.p8`
  (`lib/apple-client-secret.ts`, max 6 mån — hårdkoda aldrig). ⛔ `passwordHash` är nullable sedan
  migrationen `20260829120000` — `authorize()` nekar explicit. ⛔ Apple form_post ⇒ pkce-/callback-
  cookien MÅSTE vara `SameSite=None` (satt i `authOptions.cookies`). Konton ur OAuth får samma
  kreatörsattribution/bonus/välkomstmejl som formuläret (`services/oauth-account.ts`). Ett nytt
  iOS-bygge (Codemagic) krävs: `Info.plist` har `REPLACE_WITH_IOS_CLIENT_ID`-platshållare +
  `App.entitlements` (applesignin + aps). Env-tabellen: `docs/SETUP.md`.
- **Gästskanning i appen (2026-08-29)**: `/skanna` ligger i `(scan)` (utanför auth-gejtade `(app)`) och
  släpper in utloggade i APPEN på ett enhets-id (`x-foilio-device`: iOS Keychain-UUID /
  ANDROID_ID — båda överlever ominstallation; webben kräver konto). **10 skanningar livstid per enhet**,
  konto ger 30/mån där använt = **max(konto, enhet)** — så gästens 10 ingår i första månadens 30 och
  "radera konto, skapa nytt" ger ingen ny kvot. `GuestDevice` raderas ALDRIG med kontot (SetNull).
  Modell: `src/lib/guest-device.ts`, DB: `services/scanner/guest-device.ts`, vem-skannar: `lib/scan-actor.ts`.
  ⛔ Nya enhetsrader IP-bromsas (20/dygn). Vaktat av `tests/unit/guest-device.test.ts`.
- **Funktioner live**: watchlist/prisbevakning, restock-alerts (41 butiker), samlingsvärde, AI-gradering
  (`/gradera`), live kort-skanner (`/skanna`), community, admin, PWA, **set-komplettering** (Set-fliken i
  `/samling` + stapel på `/sets/[id]`).
- **GRATISKONTOT HAR ETT RESTOCK-LARM, 4 MIN EFTER PRO (ägarbeslut 2026-09-15, konvertering)**: Bevaka gav
  förut gratiskontot ingenting (raden sparades, larmet avfyrades aldrig) och ingen lärde sig vad Pro är. Nu
  ingår ETT restock-larm = det ÄLDSTA objektet med `restockAlert` på (`lib/free-restock-alert.ts`), levererat
  `FREE_RESTOCK_ALERT_DELAY_MINUTES` (4) efter Pro via `Alert.notBefore` + `alertDueWhere` i
  `dispatchPendingAlerts`; push och mejl bär raden "Pro-medlemmar fick det här för 4 min sedan". ⛔ Talet är en
  KONSTANT, inte env — copyn (spec-bladet "1 · 4 min efter Pro", arken) vaktas mot det i
  `tests/unit/free-restock-alert.test.ts`. ⛔ 4 min är ett KOSTNADSVAL: restock-hit-rutten fyrar en timer
  `delay + 15 s` efter hiten och Neon (autosuspend 300 s) är då fortfarande vaken — noll extra väckningar;
  över ~4,5 min köper varje hit-fönster en väckning (≈ $1/mån). Domen tas på TVÅ ställen: skrivning
  (`addWatchlistItem` ⇒ `restockAlertDenied`, `updateWatchlistItem` ⇒ 403 `FREE_RESTOCK_ALERT_LIMIT` ⇒
  klienten öppnar paywall-arket) och larmtillfället (`restockWatchersFor` i `services/alerts.ts`: planen ur
  relationen `user`, aldrig `proUserWhere()` i where — en Pro som fallit till Free får bara sitt äldsta).
  "Alla restocks", set-bevakning och prislarm är fortfarande Pro. Första Bevaka-trycket på en enhet visar
  `FreeWatchIntroSheet` (tak, ena larmet, Pro direkt; localStorage-nyckel `foilio:free-watch-intro:v1`) och
  appen ber om push-tillstånd direkt efter (`promptPushAfterWatch`). ⛔ Nämn aldrig konkurrenter i copyn
  när erbjudandet jämförs — bara vad som ingår hos oss.
- **PÄRMAR I SAMLINGEN (2026-09-21)**: `Portfolio` + `CollectionItem.portfolioId` — EN samling, flera etiketter.
  ⛔ Standardpärmen = `portfolioId NULL` på posten (ingen backfill, inga ändrade skrivvägar); pärm ↔ where bara via
  `lib/portfolio-limit.ts`. Totalvärde/set-komplettering/utmärkelser/veckobrev räknar ALLA poster; `/samling?parm=`
  visar EN pärms värde/graf/vinst. Offentlig/privat PER PÄRM (profilen visar bara offentliga), `User.isPublicCollection`
  är en SPEGEL ("minst en offentlig"). **Tak 1 gratis / 5 Pro** (ägarbeslut; andra pärmen = paywallen, kod
  `PORTFOLIO_LIMIT`). Väljare i skannern, snabbtillägget, desktopformuläret; "Flytta" i mobilens väljläge. Regler:
  `.claude/rules/collection-portfolio.md`.
- ⛔ **CSV-IMPORT AV SAMLINGEN ÄR DOLD TILLS ÄGAREN HAR TESTAT KLART (2026-09-10).** Knappar, sida och
  samtliga import-API:er öppnas bara när servervariabeln `COLLECTION_IMPORT_PUBLIC=1`; osatt spak ger
  404 även på en gissad URL. Koden nedan beskriver flödet när grinden öppnas.
  `/samling/importera` läser CSV/TSV i webbläsaren (komma,
  semikolon, tabb eller pipe; max 5 000 rader), tolkar vanliga rubriker och låter användaren rätta
  kolumnmappningen. Matchningsstegen är slug → externt kort-id → set + nummer → namn + nummer →
  namn + set → entydigt namn; ⛔ en tvetydig rad gissas ALDRIG utan visas för val, och en omatchad
  rad kan sparas som `customTitle` utan påhittat värde. Hela filen skrivs atomiskt till egna lots med
  `CollectionImport`/`importId`, dubblettvarnas på innehållshash och kan ångras i ett svep. Utländska
  inköpspriser räknas INTE om till dagens kurs; de lämnas tomma och redovisas i granskningen. Foilios
  export bär nu set/nummer/variant/externt id/slug sist i filen så en återimport blir exakt utan att
  bryta gamla kalkylark. Regler: `.claude/rules/collection-portfolio.md`.
- **COMMUNITY V2 ÄR PUBLIKT SEDAN SENAST 2026-09-15** (`COMMUNITY_V2_PUBLIC` satt i Railway, verifierat: `/forum`
  renderar trådar för en vanlig webbläsare). ✅ `DISCORD_MARKET_CHANNEL_ID` = serverns befintliga 💱│köp-trade-sälj
  (2026-10-09): bara marknadsgruppens annonser, alla foton som bilagor, spegeln tas bort när annonsen blir
  Såld/Avslutad/raderas/döljs eller kontot raderas (`services/market-discord.ts`). Historiken nedan beskriver grindningen som gällde före släppet.
- **COMMUNITY V2 I KOD SEDAN 2026-09-03, VAR GRINDAT TILLS ÄGAREN TESTAT** (`.claude/rules/community-v2.md`):
  forum med kurerade grupper + Köp/Sälj/Byt-trådar (`/forum`), bilder i Railway Bucket, 1:1-meddelanden via SSE
  (`/meddelanden`, aldrig pollning), Tradera-annonser på profilen (egen spak). Syns BARA för admin, för
  native-byggen med UA-taggen `FoilioApp/` (≥ 1.2, TestFlight) och när `COMMUNITY_V2_PUBLIC=1`. Alla andra ser
  `/community` = "snart här" som förut. ⛔ Lansering = släpp 1.2 i App Store OCH sätt `COMMUNITY_V2_PUBLIC=1`
  i Railway (bakas in vid bygget) OCH skapa Discord-kanalen + `DISCORD_MARKET_CHANNEL_ID`. Kräver ett NYTT
  Codemagic-bygge för att UA-taggen ska finnas (`appendUserAgent` i `capacitor.config.ts`).
  **Forumregler + ordfilter sedan 2026-09-05**: `User.forumRulesAcceptedAt` — dialogen (`ForumRulesGate`) är
  bekvämlighet, REGELN bor på servern (`lib/forum-rules.ts`: tråd/svar ⇒ 403 + kod `FORUM_RULES`). Ordfiltret
  (`lib/profanity.ts`) BLOCKERAR vid skrivning (kod `PROFANITY`), maskerar aldrig; listan är medvetet smal
  (vardagsord som "fan", "skitbra", "prick" är utelämnade med flit) — lägg till ord där, aldrig regexar i rutter.
  `ServiceError.code` följer med i API-svaret och blir `ApiError.code` i klienten, som översätter i stället
  för att visa serverns svenska text. **Regelversion**: `FORUM_RULES_VERSION` (`lib/forum-rules-version.ts`)
  + `User.forumRulesVersion` — höj talet när reglerna ändras i sak ⇒ alla frågas igen. Stoppade försök loggas i
  `ModerationEvent` (admin → Rapporter, "Blockerade ord"); ⛔ `detail` är det normaliserade ordet, aldrig texten.
- ⛔ **SERVERFEL ÖVERSÄTTS VIA TABELL, INTE VIA KODER PER KAST (2026-09-05)**: tjänsterna kastar svensk text på
  ~130 ställen; `apiError` (async) slår upp texten i `src/lib/api-error-i18n.ts` → nyckel i `ApiErrors`-namnrymden
  och svarar på engelska när anroparen är engelsk (NEXT_LOCALE-cookien, annars referer `/en/`). En text utanför
  tabellen går ut orörd. **Ny användarvänd feltext ⇒ ny rad i tabellen + båda språkfilerna** —
  `tests/unit/api-error-i18n.test.ts` vaktar pariteten. Alla anrop är `return apiError(e)` i async-handlers.
- **`/mer` bor i routegruppen `(mer)`, inte `(app)` (2026-09-05)**: gäster ska få språk/om/legal/Discord + konto-rad
  där, och `(app)`-layouten skickar alla gäster till inloggningen. Inloggad ⇒ samma AppShell som (app).
  Undersidorna (`/mer/utmarkelser`, `/mer/bjud-in`) kräver konto själva. ⛔ Streckkodsläget i skannern är
  AVSTÄNGT (ägarbeslut 2026-09-05): `barcodeSupported()` returnerar false; koden ligger kvar.
- **PRISSIDAN = HOLO-KORT + SPEC-BLAD, OCH UPPGRADERINGSPROMPTER ÖPPNAR ETT ARK (2026-09-05)**: `/priser`
  visar ett holografiskt Pro-kort (`pro-holo-card.tsx`, tilt via pekare/gyro, foil/gnistor/kantljus via
  @property-animerade CSS-variabler i globals.css) och Free mot Pro som SPEC-BLAD (`pro-spec-table.tsx`,
  rader ur `Pricing.specRows` + pausbara `specRowsPrice`/`specRowsRestock` via `pausableFeatures`, som nu
  är generisk). Varje Pro-låst yta (Max-perioden, Tradera-lagret, set-bevakning, bulk/kvot i skannern,
  Uppgradera-knappar) anropar `openPaywallOrNavigate()` (`lib/paywall.ts`) ⇒ `PaywallSheetHost` i
  rot-layouten glider upp ett bottenark med kortet, de rader där Pro skiljer sig och SAMMA `UpgradeButton`
  (nu i `components/features/`); utan värd faller den tillbaka på `/priser`. ⛔ `/priser` finns kvar
  (SEO, Mer-tabben, Stripes återkomst-URL, App Store-granskningen) — arket är en snabbare väg till samma
  knapp, INTE en andra paywall: samma rader, samma pausflaggor, samma Apple 3.1.2-text vid knappen.
  ⛔ Navigationsposter (header, sidfot, Mer) länkar fortfarande till sidan; bara PROMPTER öppnar arket.
  Vaktat av `restock-pause-copy`/`price-alert-pause`/`watchlist-limit-copy-sync` (porterade till
  spec-raderna) + `paywall-open.test.ts`.
- **FAKTAPANEL UNDER PRODUKTBILDEN PÅ DESKTOP (2026-09-22)**: `product-facts-panel.tsx`, data ur skalet
  (`lib/product-facts.ts`, DB-fritt, 30 d ISR ⇒ formändring = PAGE_EPOCH-bump). Ligger ABSOLUT i vänsterspalten
  (`top-[466px]` = 450 px brunn + 16) så underkanten ALLTID är i linje med prishistorikkortet och raden aldrig
  växer; renderas först när priset hämtats; rader döljs NIVÅVIS via container-frågor i globals.css
  (`.facts-t2/.facts-t3`, `@layer utilities` — `flex` på Fact slår components). Singlar: "Om kortet" ur
  `Card.artist/types/weakness*/retreatCost/regulationMark/dexId/flavorText` (backfill
  `scripts/backfill-card-facts.ts`: TCGdex + pokemontcg.io-reserv, COALESCE per fält, stämpel `factsCheckedAt`,
  steg i `import-new-sets.yml`); < 4 fakta ⇒ ingen panel. Förseglat: "I lådan" ur VERIFIERADE familjeregler
  (ETB per era, EN/JP-box, bundle, blister, mini/Poké Ball/ex-tin, ex-box, tech sticker …) + kurerad tabell per
  slug med källa (`src/data/sealed-contents-curated.ts`, vinner). ⛔ **Aldrig LLM, aldrig butikstext, aldrig ett
  gissat antal (ägarbeslut)** — overifierat ⇒ null. Revision: `scripts/audit-sealed-contents.ts`.
- **PRODUKTVYN = "HJÄLTE" + EN BAKÅTKNAPP I HELA APPEN (ägarbeslut 2026-09-05, gren `feat/produktvy-hjalte`)**:
  på mobil är produktbilden en scen över hela bredden med en flytande bakåtcirkel, ett rundat ark glider upp
  med titel → pris (`LivePricePanel`, ingen kortram) → två lika breda knappar → prishistorik (`ProductPriceCard`
  `plain`) → en rad som scrollar till butikerna; när scenen scrollat bort tar en smal rad (cirkel + namn + pris)
  över. Inget logotyphuvud, inga brödsmulor, ingen "Tillbaka"-rad på mobil (desktop behåller brödsmulor + två
  spalter). Overlayn renderar INTE `SiteHeader` längre. Butiksraderna bär butikens logga (`RetailerLogo`,
  44 px kvadrat med 10 px radie, "Lägst"-tagg på första köpbara raden). ⛔ **`BackCircle` (`ui/back-circle.tsx`)
  är appens ENDA bakåtknapp** — `PageBackButton` är BORTTAGEN; undersidor renderar `SubpageHeader`
  (cirkel + titel + EN högeråtgärd som `CircleButton`) och MÅSTE stå i `lib/subpage-routes.ts`, där
  `SiteHeaderGate` döljer logotyphuvudet på mobil (annars dubbel chrome; `tests/unit/subpage-routes.test.ts`).
  Loggorna: `scripts/fetch-retailer-logos.ts` bygger färdiga 128×128-plattor (ljus/mörk botten efter märkets
  ljushet) i `public/retailer-logos/` och skriver `Retailer.logoUrl` med `--apply` (41 av 50 har en; resten
  får sin initial). Cardmarket = deras officiella märke (help.cardmarket.com/en/Downloads, fritt för den som
  länkar). ⛔ Loggorna är IDENTIFIERARE vid butikens egen annons (referensbruk) — ber en butik oss ta bort sin:
  fil + logoUrl bort samma dag. Design-canvas: memory `product-view-redesign-directions`.
- ⛔ **NYHETER & EVENEMANG ÄR DOLDA TILLS ÄGAREN SÄGER TILL (2026-09-09)** — byggt och deployat, men inte
  färdigt. `NEWS_FEED_PUBLIC=1` i Railway öppnar det (`src/lib/news-feed-gate.ts`); spaken stänger TRE saker
  samtidigt och alla tre behövs: headerknappen (vägen dit), sidorna (en gissad URL) och sitemapen (en
  inbjudan till något oavslutat ger URL:en "Crawled – currently not indexed", och den stämpeln sitter kvar).
  ⛔ Värdet BAKAS IN VID BYGGET — det speglas i `next.config.mjs` OCH står som `ARG`+`ENV` i Dockerfile;
  ett påslag kräver därför en ny deploy. Jobben fortsätter fylla flödet under tiden, med flit: när spaken
  slås på ska innehållet redan finnas där. Beskrivningen nedan gäller ytan när den är påslagen.
- **NYHETER & EVENEMANG (byggt 2026-09-09)** (`.claude/rules/news-events.md`): `/nyheter` + `/evenemang`,
  nådda via headerns knapp bredvid kontot. Discord-knappen sitter sedan 2026-10-06 till VÄNSTER om nyhetsknappen
  (liten blurple-platta, glyf på mobil, även i appen) och visas oavsett nyhetsspaken. ⛔ Kontoplatsens
  platshållare får sin bredd ur `<html data-auth>` (inline-skriptet) FÖRE första målningen — ett hopp vid
  hydreringen lämnade en spökikon under headerns backdrop-blur i iOS-appen.
  ⛔ **Flödet är en JSON-FIL på Railway-volymen, aldrig en tabell** — nyhetslistan öppnas av varje besökare
  och en Neon-väckning köper minst 300 s. Skrivs av `POST /api/cron/feed-publish` (x-cron-secret), läses av
  sidorna bakom `cachedRead` med egen tagg. **En `lane` per producent**: `rss` = `news-feed.yml` (DB-FRITT,
  3 ggr/dygn — ⛔ **RSS-HÄMTNINGEN ÄR NEDLAGD 2026-09-12**, ägaren fick en Nintendo Direct-roundup förbi
  godkännandet; lanen bär nu bara `news.json` (normalt tom) + evenemang ur `events.json`), `curated` =
  godkänt ur inkorgen (nedan) — **den enda vägen för nyheter**. ⛔ **`foilio`-lanen (setsläpp ur katalogen, `feed-foilio.ts` som steg i
  scrape-all) är NEDLAGD 2026-09-11** och `news.json` är TÖMD — ägaren ville inte ha "nytt i Foilio"-
  posterna eller de automatiska setsläppen; `feed-build.ts` skickar foilio-lanen TOM varje körning tills
  volymen är ren. Rutten ersätter EN lane i taget — utan `lane` hade det jobb som körde sist raderat det
  andras poster. ⛔ Vi återger aldrig
  en artikels text: en HÄMTAD post är rubrik + ingress + källa + länk UT och får aldrig en `slug`; en post
  vi SJÄLVA skrivit (`slug` + `body`) får sidan `/nyheter/<slug>` med vår text och länken till originalet
  längst ned. Omslag i tre steg: postens egen `imageUrl` → sidans `og:image` (hämtas av jobbet; evenemangens
  affisch tas ur BILJETTSIDAN) → kategoriikon som vattenstämpel. Våra egna nyheter får ett RITAT omslag
  (`scripts/make-feed-cover.ts`, genereras lokalt och checkas in — aldrig `next/og` i drift, minnet är kapat). Filer i `.github/feed/`
  (utanför `watchPatterns` ⇒ ingen deploy, ingen DB): `news.json` (handskrivet, normalt tom), `events.json`
  (manuell reserv) och `inbox.json` (rutinen). ⛔ Ingen "påminn mig"; ⛔ ingen självpublicerande källa igen.
  **+ NYHETSINKORG sedan 2026-09-11 (ägarbeslut, tredje lanen `curated`)**: en VECKOVIS (måndagar 04:00 UTC sedan 2026-09-28, var daglig) Claude Code-MOLNRUTIN
  (instruktion i `.github/feed/ROUTINE.md`) söker webben + läser butikernas nyhetsbrev i Gmail och pushar
  svenska UTKAST till `.github/feed/inbox.json` (`scripts/feed-inbox-add.mjs`, beroendefritt); `news-feed.yml`
  levererar dem till `/api/cron/feed-inbox` ⇒ `drafts.json` på volymen; ägaren godkänner i admin → *Nyheter*
  (rätta text, ladda upp eget omslag → `feed/covers/` på volymen, `/api/feed-cover/`). ⛔ `curated` står inte
  i `JOB_LANES` — `feed-publish` hade raderat de godkända. DB-fritt hela vägen. Regler: `news-events.md`.
- **GUIDER FÖR SEO (`/guider`, 2026-09-23, ägarbeslut)**: set-guider + köpguider, skilda från /nyheter (appens
  flöde). ⛔ Innehållet är en INCHECKAD FIL (`src/content/guides.ts`) — helstatiska sidor, prerenderade vid bygget,
  ingen DB/volym; ny guide = ny post + push. ⛔ Bara verifierade fakta med källa i `sources`, INGA priser i texten
  (vaktat av `tests/unit/guides-content.test.ts`), texten är svensk även under `/en/` ⇒ kanonisk URL alltid svensk.
  ⛔ Läckor/butikslistningar/varumärken står BARA i ett `note`-block med `tone: "rumor"` (gul ruta "Obekräftat"),
  aldrig i löptexten. Kalendern `kommande-pokemon-set` (EN + JP) är navet och ligger först i listan.
  Nås via sidfoten, sitemapen (med ärligt `lastModified`) och "Läs guiden"-länken på setsidan (`guideForSet`).
- **GUIDAD TUR I APPEN (2026-09-23, ägarbeslut: "användaren trycker")**: 9 steg på mobil (sök → "+" → klockan → produkt →
  Bevaka → Samling → Mer → Bevakningar-raden → Skanna; gäster 8, utan Bevakningar) som markerar RIKTIGA knappar (`data-tour`-attribut) och går vidare när användaren själv tryckt
  (rutt/overlay), "Avsluta guiden" i varje steg (var "Hoppa över" — lästes som att bara steget hoppades över). Steg + regler: `src/lib/app-tour.ts`, ritning `components/features/app-tour.tsx`
  (rot-layouten), tillstånd = localStorage, "Visa guiden igen" i Mer (`/produkter?guide=1`). ✅ **SLÄPPT FÖR ALLA 2026-09-23** (`FEATURE_APP_TOUR_PUBLIC=1` i Railway,
  läses i runtime via `/api/feature-preview`); befintliga användare får den en gång per enhet (localStorage). ⛔ Skanna är sista steget (kameratillstånd), turen väntar ut cookie-bannern
  (den täcker flikarna på mobilwebben), ett mål som inte dyker upp hoppas över i stället för att lämna skärmen mörk.
  ⛔ "+", klockan och Bevaka är INFO-steg (tryck vs håll in förklaras) — de skapar riktig data och öppnar ark ovanpå turen.
  **Välkomstskärm före turen** (EN skärm, inte tre bilder — ägarbeslut): "Visa mig runt" startar turen, "Jag klarar mig
  själv" markerar den sedd. Visas för den som inte sett turen, första gången på Utforska; `?guide=1` hoppar över den.
- ⛔ **TRE TAL OM ETT SET, ALDRIG BLANDADE**: `totalCards` = printedTotal (talet på kortet, som skannern
  läser — byt ALDRIG mening på den); `totalCardsFull` = hela setet inkl. secret rares (kompletteringens
  nämnare); master set-nämnaren = de TRYCKNINGAR VI listar, aldrig TCGdex tal — en nämnare användaren inte
  kan NÅ är en lögn om deras samling. 0 = OKÄNT ⇒ ingen stapel alls. Regler: `.claude/rules/collection-portfolio.md`.
- ⛔ **PULL RATES GÅR INTE ATT VISA ÄRLIGT** (utrett 2026-08-20, öppna inte frågan igen): ingen officiell
  källa finns, den enda uppmätta är varken maskinläsbar eller tillåten att återanvända, och de breda
  sajterna kallar sina egna tal simulerade uppskattningar. `1/(antal kort med sällsyntheten)` ÄR INTE ODDS —
  paket sätts samman från tryckark. Vi visar `SetComposition` i stället, med en synlig rad om varför.
- **Katalogflödet är hands-off**: nya set + singlar (`import-new-sets.yml`, sön 03:30 UTC), sealed
  CM-pris/trend + set-etiketter (`runCardmarketRefresh`), butiks-SKU:er KOPPLAS på befintliga produkter.
  Inget manuellt steg återstår — bevaka bara RapidAPI-kvoten vid stora släpp.
  ⛔ **SEALED-KATALOGEN VÄXER BARA UR CARDMARKET (ägarbeslut 2026-09-30)**: butiker SKAPAR inga produkter
  (`STORE_IMPORT_CREATES` i runner.ts, av) — en omatchad annons lämnas okopplad och prövas om när katalogen
  växer (`StoreListing.unmatchedAt`). Nya produkter föds med ett exakt `idProduct`, NATTLIGEN som steg i
  cardmarket-refresh: engelska `import-sealed-from-cardmarket.ts` (90 dygn, var veckovis), japanska
  `src/jobs/cm-jp-sealed-import.ts` (leverantörens `/pokemon-jp/products`, id ur CM-katalogen på exakt namn,
  utan id skapas inget). Dubblettskyddet är exakt (ägt idProduct / japanskt namn), ingen LLM. MÄTT: 204 av 218
  butiksskapade produkter på 90 dygn hade gömts av ägaren. Regler: `matching-import.md`.
  ⛔ **RAPIDAPI GER `cardmarket_id: null` FÖR ETT HELT NYTT SET** (mätt 2026-09-05 på Delta Reign: CM hade
  alla 18 `idProduct` sedan 08-20, RapidAPI noll av dem 16 dygn senare). Utan ett id är setet OSYNLIGT för
  HELA flödet på en gång: importens huvudloop skapar en produkt utan CM-offer (ingen länk, inget pris),
  RECENT_DAYS-läget hoppar över den, gratis-katalog-fallbacken kräver ett EN-syskon i expansionen som ett
  nytt set per definition saknar, och `cardmarket-refresh` gör `best.cardmarket_id == null → continue` (varken
  pris eller set-etikett). Id:t återfinns därför ur CM:s EGNA nonsingles-katalog på EXAKT namn
  (`src/lib/cm-catalog-names.ts`, används av båda) — ⛔ aldrig fuzzy: båda listorna är CM:s egna katalognamn,
  och ett namn som pekar på flera `idProduct` kastas hellre än gissas (4 av 5 044). ⛔ En rad får aldrig kapa
  ett id en annan rad redan bär — då visar en av produkterna en främmande prisgraf.
  ⛔ **Konstavtryck byggs på TVÅ ställen sedan 2026-09-02**: söndagsjobbet (efter bildlagningen) OCH som sista
  steg i `cardmarket-refresh` — `jp-singles-refresh` SKAPAR kort dagligen (5 075 st 2026-09-01) och ett kort utan
  `artFingerprint` är osynligt för skannerns bildmatchning tills nästa bygge. Appens art-index cachar 24 h
  (`ART_INDEX_TTL_MS`) ⇒ nya avtryck syns i skannern inom ett dygn efter jobbet (eller vid deploy).
- ⛔ **Prishistorik byggs FRAMÅT** — ingen legitim källa ger äkta retroaktiv daglig historik (CM-grafen får
  ej skrapas, RapidAPI ger bara 7d/30d-snitt). Öppna aldrig backfill-frågan igen.

## Auto-uppdatering (GitHub Actions; publikt repo → obegränsade minuter)
`cardmarket-refresh` **01:00 UTC via väckarklockan** + `hot-card-refresh` 21:00, `tradera-sweep` 04:00, `scrape-all` 02:00,
⛔ `restock-watch` är **PAUSAD sedan 2026-08-23** (se nedan), `discord-restock` (loop-i-jobbet, egen
takt per butik, pingas var 2:a min).
DB-skrivningar kör med `mapPool`-samtidighet så de hinner klart före timeout.
- ⛔ **ETT `schedule:`-KLOCKSLAG ÄR ETT GOLV, INTE EN STARTTID** — mätt vecka 39: `scrape-all` "02:00"
  startade 06:58–08:05 UTC, `cardmarket-refresh` "13:00" 16:48–17:37. **Väckarklockan (2026-09-28)** =
  `kickoff`-jobbet i `discord-restock.yml` (lanen startar ett jobb var ~20:e min dygnet runt) startar
  `cardmarket-refresh` 01:00 UTC och `morning-alerts` 07:00 svensk tid med `gh workflow run` (GITHUB_TOKEN
  får trigga workflow_dispatch — ingen PAT). En start per dygn ("finns en körning sedan klockslaget?").
  CM-jobbets egen schedule (14:00) är RESERV och hoppar över sig själv när nattkörningen gått (`gate`).
  ⛔ Prislarm skapade 22–07 svensk tid bär `notBefore` = 07:00 (`lib/quiet-hours.ts`); `morning-alerts`
  → `/api/cron/alerts-due` skickar dem (en Neon-väckning/dygn). Restock-larm har inga tysta timmar.
  ⛔ `freeDelayMinutes`-raden ("Pro fick det för N min sedan") gäller BARA restock — ett nattlarm hade annars sagt "240 min".
- ⛔ **Nattkedjan får ALDRIG bli längre än tre led**: scrape-all → tradera-sweep → cardtrader-refresh är
  länkade med `workflow_run` för att dela ETT Neon-fönster. GitHub fyrar max tre nivåer från roten; led 4
  fyrar ALDRIG, tyst. **Nya nattjobb läggs som STEG i ett befintligt led.** `workflows:` matchar
  `name:`-FÄLTET — byter du namn på ett uppströmsjobb slutar de efterföljande köra tyst. ⛔ Ingen
  `conclusion`-grind (byter en synlig röd körning mot tre osynligt uteblivna). Vaktat av
  `tests/unit/cron-chain-sync.test.ts`.
- **Utmärkelser**: `achievement-sweep` är ett STEG i `scrape-all` (aldrig egen cron — en extra start är en
  extra väckning à ≥300 s). Fem set-baserade satser över HELA basen, aldrig en fråga per användare;
  `@@unique([userId, key, tier])` + `skipDuplicates` gör omkörning gratis. ⛔ Märken TAS ALDRIG BORT — de är
  historiska fakta, och en utmärkelse som kan försvinna är ingen utmärkelse. ⛔ Ingen daglig svit: det finns
  ingen inloggningshistorik (`AnalyticsEvent` bär medvetet ingen `userId`) och en skulle kosta en skrivning per
  session. ⛔ Profilsidan visar INGA utmärkelser sedan 2026-09-03 (ägarbeslut) — kommer de tillbaka gäller
  vitlistan i sidans filhuvud: försäljnings-, graderings- och skannermärken är privata.
- ⛔ **restock-watch ÄR PAUSAD (ägarbeslut 2026-08-23)** — `gh workflow disable restock-watch.yml`,
  status `disabled_manually`. **Den externa pingern (cron-job.org) fyrar fortfarande och får nu fel;
  stäng av den där också.** Slå på igen med `gh workflow enable restock-watch.yml`.
  **VARFÖR**: jobbet hade vuxit från 11 till 43 butiker och mediankörtiden från 88 s (08-15) till
  **503 s** (08-22, n=122) medan pingern stod kvar på 600 s. Glappet mellan körningar blev ~30–100 s,
  ALLTID under Neons autosuspend på 300 s ⇒ computen kunde matematiskt inte somna. Mätt: 18,8 h vaken
  tid/dygn och 8,5 CU-h/dygn ≈ **$27/mån** mot ~$14 i baslinjen 2026-08-05. En körning gjorde ~420 s
  DB-arbete och hittade **0 restocks, 0 larm**; ändringsgrinden hoppade bara 26 av 91 körningar.
  ⛔ **ATT STÄNGA AV JOBBET RÄCKTE INTE — larmen skapas på TVÅ vägar** (upptäckt 2026-08-25: 8 mejl
  kl 05:30 medan pause-mejlet påstod motsatsen). `runRestockScan` var bara snabbfilen; nattens
  `scrape-all` → `runScrapeJob` diffar lagerstatus per butik och anropar SAMMA `checkRestockAlerts`.
  Båda larmskaparna grindas nu av `restockAlertsPaused()` (`src/lib/restock-alerts-pause.ts`, default
  PAUSAT). ⛔ Grinden ligger vid SKAPANDET: `dispatchPendingAlerts` läser inte `Alert.channel` utan
  skickar varje PENDING-rad till användarens påslagna kanaler — en grind vid utskicket hade lämnat
  raderna liggande och tömt hela högen i ett svep den dag larmen slås på igen.
  **VAD SOM SLUTADE FUNGERA** — allt detta ligger nere tills jobbet slås på igen:
  restock-larm via mejl/push/in-app (Pro-funktionen, `proUserWhere()` i `src/services/alerts.ts`),
  inklusive NEW_LISTING/PREORDER ur feed-först-vägen, `Offer.stockStatus` (lagerbadgen på ALLA
  produktsidor fryser), `RestockEvent` + `/api/market/restocks`, och ~~auto-importen av nya
  butiks-SKU:er~~ (LAGAD 2026-09-04, se nedan). ⛔ Veckobrevets "X av dina bevakade är i lager igen"
  är en EGEN funktion och är INTE pausad; nattkedjan skriver fortfarande `RestockEvent`.
  ✅ **AUTO-IMPORTEN ÄR TILLBAKA SEDAN 2026-09-04** — `scripts/feed-import-run.ts` som STEG i
  `scrape-all.yml` (aldrig egen cron; Neon är redan vaken i det fönstret). Feed-först-grenen i
  `runRestockScan` är den ENDA kodväg som SKAPAR katalogprodukter ur en butiksfeed — `runScrapeJob`
  matchar bara mot BEFINTLIGA produkter och hoppar tyst över resten — så pausen tog med sig
  nykatalogiseringen utan att det stod någonstans. MÄTT 2026-09-03, elva dygn senare: nyaste
  `StoreListing`-raden hos VARJE av de 41 butikerna var ≤ 2026-08-22, och backloggen 3 137 offer-lösa
  sealed feed-URL:er (1 231 i lager) varav 705 överlevde de billiga vakterna. ⛔ Steget har en
  TIDSBUDGET (`FEED_IMPORT_BUDGET_MINUTES`, default 25) — varje offer-lös URL kostar en artigt
  fördröjd hämtning av butikens produktsida, och en timeout i scrape-all tar HELA nattkedjan med sig.
  Kvarvarande kö skrivs som `::warning::` på körningen; krymper talet inte mellan nätterna, höj
  budgeten. Larmen påverkas INTE (grinden ligger vid skapandet). Mät med
  `scripts/audit-feed-first-gap.ts`.
- ✅ **BEVAKADE LÄNKAR sedan 2026-09-04** (`WatchedListing`, admin → *Bevakade länkar*): butiks-URL:er
  vi frågar DIREKT för att ingen feed nämner dem. ⛔ Feedarna är inte kompletta — Goblinen publicerade
  30th Celebration-ETB:n 2026-09-03 utan att URL:en någonsin dök upp i kollektions-JSON:en,
  `/products.json`, sökindexet, `sitemap_products_1.xml` (1,1 MB URL:er, noll träffar) eller
  Atom-feeden; produktsidan svarar 200. En konkurrents Discord larmade ändå — de KÄNDE URL:en.
  ⛔ Svaret formas som en FEED-POST (`src/scrapers/watched-listing.ts`) och splitsas in i butikens
  lista, så offer-diff, köpbarhetskoll, auto-import, larmvakter och Discord-routing är oförändrade —
  en egen "bevakningslane" hade gett två sanningar om samma lagerstatus, och två sanningar är hur
  flappen uppstår. ⛔ FEEDEN VINNER vid krock. ⛔ `null` = "vet inte", aldrig "slut".
  Discord-lanen får listan via ruttabellen (aldrig DB — den ska inte väcka Neon), DB-lanerna ur Prisma.
  ⛔ URL:en måste ligga på butikens egen domän (`sameHost`, `src/lib/watched-listing-url.ts`) — utan
  den grinden är adminformuläret en SSRF-yta. Kandidater hittas med
  `scripts/find-unfeeded-products.ts` (sitemap + butikens sökindex, rapport only).
  ⚠️ Kör den rapporten INTE två gånger i rad mot samma butiker: andra sveppet får 429 och
  ofullständiga butiker ser annars ut som "0 träffar" (den varnar numera själv).
  Gissar man URL:er i stället för att läsa index: `scripts/probe-store-handles.ts` (lär butikens
  prefix/suffix ur dess EGNA kända länkar; köpgränser som `-max-1-kund` går ALDRIG att lära sig —
  de sitter på produkten — och är fasta kandidater; redan bevakade URL:er markeras i stället för
  att filtreras bort, så varje körning självkontrollerar).
- ✅ **NOLLPRIS-FIXEN ÄR LIVE SEDAN 2026-09-05** — koden (skriven 09-04, `price: null` släpps igenom,
  `tests/unit/shopify-zero-price.test.ts`) råkade följa med i commit 8efc1cb under QA-rond 2 utan att ägaren
  hunnit ge sitt "go"; ägaren är informerad. Återställning = `git revert 8efc1cb -- src/scrapers tests/unit/shopify-zero-price.test.ts`
  (+ scripts/run-scrapers.ts). Bakgrunden nedan är kvar som historik:
  ⛔ **NOLLPRIS SLÄNGDE HELA PRODUKTEN (upptäckt 2026-09-04).**
  `ShopifyAdapter.toRaws` gjorde `if (priceOre <= 0) return []` — butikerna prissätter OSLÄPPTA
  produkter till 0 kr som platshållare, och då tappar vi inte priset utan HELA annonsen: den når
  aldrig feeden, får aldrig en `StoreListing`, importeras aldrig och kan aldrig larma. Det biter
  alltså exakt på ett osläppt set, dvs precis det folk bevakar. MÄTT över 8 Shopify-butiker: 26 av
  2 268 (1,1 %) — Beam Cardshop 20/217, RGB Kingz 6/105, övriga sex 0 — och **alla 26 är 30th
  Celebration**. Beams adapterfeed ger 2 av deras 21 `30th-celebration`-produkter trots att alla 21
  ligger i deras kollektioner sedan 2026-07-28. ⛔ Motsäger regeln "Direkt länk UTAN pris visas ändå
  ('–')" längre upp. Fix: släpp igenom med `price: null` (rör `RawProductData.price`,
  `validateResult` och offer-skrivningen — het väg). ⛔ Patcha INTE med bevakade länkar: URL:erna
  ligger i feeden, det är prisgrinden som fäller dem.
  ⛔ **Discord-lanen är OPÅVERKAD** — `scripts/discord-restock-run.ts` importerar bara en TYP ur
  `@prisma/client` och rör aldrig databasen. Ruttabellen (`export-restock-routes.ts`) skrevs av BÅDE
  restock-watch och `scrape-all`; nattkedjan uppdaterar den alltså fortfarande, så lanen tappar bara
  förfining för SKU:er som dyker upp mitt på dagen och läker till natten.
  ⛔ **COPYN ÄR EN DEL AV PAUSEN SEDAN 2026-08-26.** Att stänga av larmen utan att röra texten sålde
  dem vidare: `/priser` (som i appen ÄR hela paywallen — Capacitor-WebView över den rutten) listade
  "alla restock-larm" i tre av åtta Pro-punkter, reglagen i inställningarna och bevakningslistan gick
  att slå på, och set-klockan sålde en ren restock-funktion. **Två kunder betalade 49 kr/mån under
  pausen** (2026-08-22 kl 12:23 och 2026-08-24 kl 20:12, båda RevenueCat INITIAL_PURCHASE); den senare
  hann aldrig få pausbeskedet — engångsutskicket gick 2026-08-22 kl 23:57 till de 61 konton som fanns
  DÅ. Restock-punkterna är nu FLYTTADE, inte raderade, till `premiumRestockFeatures` /
  `freeExcludedRestock` och konkateneras tillbaka av `withRestockFeatures()` när flaggan är av.
  Vaktat av `tests/unit/restock-pause-copy.test.ts` (tvåsidigt: punkterna måste både försvinna OCH
  komma tillbaka).
  ✅ **LARM-HITS SEDAN 2026-09-06 — MEJL/PUSH GÅR VIA DISCORD-LANEN, restock-watch BEHÖVS INTE MER**
  (`src/lib/restock-hits.ts`, `services/restock-hits.ts`, `/api/cron/restock-hit`): Discord-lanen POST:ar
  varje påfyllning den postar om en KÄND produkt (rutt i ruttabellen) till appen med `x-cron-secret`; appen
  väcker Neon, kör SAMMA `checkRestockAlerts` + `dispatchPendingAlerts` och skriver `RestockEvent` +
  `Offer.stockStatus` (larma först, flippa sist — som nattkedjan). Neon vaknar alltså bara när något
  faktiskt fyllts på: MÄTT 09-05 ur lanens loggar 28 inlägg i **12 distinkta 5-minutersfönster/dygn ≈ 1 h
  vaken tid som TAK** (mot 18,8 h för restock-watch), och de flesta fönstren är redan vakna av Googlebot.
  Latens ≈ lanens ~20 s + väckningen. ⛔ Lanens `DATABASE_URL` är FORTFARANDE död — hitsen går över HTTP,
  och `restockAlertsPaused()` svarar "paused" FÖRE `ensureDbAwake()` så pausat läge kostar noll. Misslyckade
  leveranser (Railway mitt i en självomstart) köas i `.discord-restock-cache/hits.json` (TTL 2 h). ⛔ Bara
  produkter med rutt larmar den här vägen; en helt ny SKU:s första påfyllning når Discord, och nattkedjans
  auto-import ger den rutt till nästa. ⛔ Prissänkningar är aldrig hits. Vaktat av `tests/unit/restock-hits.test.ts`.
  **NÄR LARMEN SLÅS PÅ IGEN — ETT STÄLLE**: `RESTOCK_ALERTS_PAUSED=0` i **Railway** (ny deploy — den styr
  BÅDE rutten och copyn via `next.config.mjs`-speglingen till `NEXT_PUBLIC_RESTOCK_ALERTS_PAUSED`, bakad
  vid BYGGET). ✅ **PÅSLAGET 2026-09-06 (variabeln satt + deploy).** ⛔ Variabeln når byggsteget BARA via
  `ARG`+`ENV` i Dockerfile (tillagt 09-06 — första bygget efter påslaget bakade in "pausat" i den statiska
  /priser och klientbunten medan rutten skapade larm; samma fälla som STRIPE_ENABLED/GOOGLE_CLIENT_ID). ⛔ `scrape-all.yml` BEHÅLLER `RESTOCK_ALERTS_PAUSED: "1"` — nattens offer-diff ser annars
  samma OUT→IN som lanen redan larmat om (Offer.stockStatus skrivs av hiten, men en butik utan rutt-offer
  eller en flipp lanen missade skulle dubbleras). ⛔ `restock-watch.yml` FÖRBLIR AVSTÄNGD; slås den på igen
  gäller det gamla räknestycket: höj pingern FÖRE — vid 600 s är golvet ~102 väckningar × 300 s = 8,5 h/dygn
  även med en oändligt snabb DB-fas. Kodhastighet är en KLIPPKANT, inte en skala: inget händer förrän
  DB-fasen kommer under 300 s. Användarna är meddelade via
  `.github/workflows/restock-paused-notice.yml` (engångsutskick, Discord som gratis alternativ).
- ✅ **PRISLARMEN LAGADE 2026-09-06 (pausade 2026-08-26 för sex defekter)** — egen flagga
  `PRICE_ALERTS_PAUSED` (`src/lib/price-alerts-pause.ts`, default PAUSAT, grind vid SKAPANDET), skild
  från restock-flaggan: restock pausades för KOSTNAD, prislarmen för en LAGNING. Domen bor i
  `src/lib/price-alert-rule.ts` (ren, testad): larmet tas på produktens **LÄGSTA KÖPBARA pris** (i lager
  + direktlänk + > 0 kr, `lowestBuyableOffer` = produktsidans rubrikpris), aldrig på offern som råkade
  röra sig. **Målpris** = ETT larm per gång målet nås — SPÄRR `WatchlistItem.priceAlertFiredOre`,
  släpps av `rearmPriceAlerts()` när priset åter ligger över målet. **Prisfall utan målpris** = fall
  ≥ 5 % OCH ≥ 10 kr från priset användaren senast såg (`Product.lowestPriceOre`), tak 60 % (fel data),
  nytt larm först vid nytt fall, spärren släpps +10 % över larmnivån (env `PRICE_ALERT_*`). Larmraden
  bär `Alert.priceOre` + `retailerId` ⇒ rad, mejl och push visar SAMMA tal och butik; aldrig 0 kr.
  ⛔ **VÄGARNA IN ÄR SVEP, INTE PER OFFER**: `snapshotWatchedPrices()` FÖRE + `sweepWatchedPriceAlerts()`
  EFTER `recomputeProductPriceCache` i nattkedjan (`scheduler.ts`), `cardmarket-refresh` (01:00 UTC) och
  `hot-card-refresh` (21:00) — så CM-prisfall på singlar larmar (defekt 5). Kostnad: två frågor + en per
  produkt som blev billigare; pausat läge kostar noll. Dagtid: Discord-lanens "Nytt lägre pris" blir en
  `PRICE_DROP`-hit till `/api/cron/restock-hit` (egen grind per hit-sort). `runScrapeJob` dömer inte
  längre per offer. Torrkörning mot prod: `scripts/price-alert-dry-run.ts` (mätt 09-06: 21 aktiva
  bevakningar, 2 hade larmat — ägarens egna, målen redan nådda — 18 prisfall-bevakningar väntar på ett
  äkta fall). ⛔ **FLAGGAN MÅSTE STÅ LIKA PÅ FYRA STÄLLEN**: `scrape-all.yml`, `cardmarket-refresh.yml`,
  `hot-card-refresh.yml` (alla "0" sedan 09-06) OCH Railway (copyn + hit-rutten; bakas in vid bygget).
  Copyn är grindad som restockens (`premiumPriceFeatures` / `alertCopyKey`), vaktat av
  `tests/unit/price-alert-pause.test.ts`; domen av `price-alert-rule.test.ts` + `alerts.test.ts`.
- **restock-watch** = `runRestockScan()` i `src/scrapers/runner.ts`: butikskatalogerna hämtas PARALLELLT
  (fas 1 = ren HTTP → Neon sover), offers läses EN gång och lagerstatus diffas i minnet. Källistan ligger i
  diskcache (TTL 24 h) → **en ändrad restockWatch-flagga slår igenom först inom ett dygn.**

## Öppna ärenden / Nästa steg
- **KATALOGPASSET 2026-11-24/25 (ägarens mål: träffsäker katalog, butikslänkar och Tradera-länkar)**:
  (1) ⛔ **Setimporten döper bara om den ETIKETTLÖSA produkten** (`variantLabel: null` i `import-tcg-data.ts` och
  `import-en-set-from-provider.ts`) — utan det fick 59 Delta Reign Reverse Holo-produkter det vanliga kortets titel
  (rättat med `scripts/fix-variant-titles.ts`). ⛔ Döm en länk på produktens POST (variantLabel, id), aldrig på titeln.
  (2) **Promoserier som växer**: `import-en-set-from-provider.ts --episode <id> --add-only` jämför på kortets SIFFRA
  (källorna skriver "001" / "MEP 099" / "MEP 117"; nummer + namn hade dubblerat hela setet), lägsta cardmarket_id =
  vanliga tryckningen, stämplade/Oversized läggs inte till. Veckosteg för episod 412 (MEP) + manuellt jobb
  `import-en-episode.yml` (torrkörning som standard). Kyogre MEP 117 m.fl. (9 kort) tillagda 11-25.
  ⛔ "Kortet finns inte på engelska" kräver att PROMOSERIEN är kollad, inte bara huvudsetet.
  (3) **Halvboxar** ("Half Booster Box"/"Half Display") = 18-produkten (`boosterBoxCount`); 15 felkopplade flyttade
  (`scripts/fix-half-box-links.ts`). (4) **Admin → Länkfel** visar butikens egen titel, vår lagerstatus och en
  domrad (`lib/link-report-hint.ts`); länkanmälningar har Åtgärdad/Avfärda (stänger bara anmälan).
  (5) ⛔ `repair-marketplace-offers.ts` är BARA Pokémon och raderar historik först med `VETO_HISTORY=1` — dess
  domare känner varken One Piece eller setaliasen (torrkörning: ~2 000 korrekta One Piece-rader + 9 560 punkter).
  **De 101 japanska luckorna (23 set) är utredda 11-25**: 60 var äkta och är SKAPADE (ägarens ja; VSTAR Universe
  58 ⇒ 262/262, Storm Emeralda 89, Blue Sky Stream 88 — `import-cm-only-singles.ts --jp-numbers-only --apply`;
  flaggan står inte i veckosteget, nästa lista visas ägaren först). 20 har INGEN KÄLLA: leverantörens total är ett
  högre än både dess egen kortlista och Cardmarkets expansion i 11 gamla set m.fl. — ⛔ det är inte bevis för att
  kortet saknas i verkligheten (PCG-seten hade hemliga kort på N+1), bara för att ingen av våra källor har det.
  21 går inte att numrera (energier/promos utan nummerkälla). ⛔ `jp-singles-refresh` TAR ÖVER ett Cardmarket-only-
  kort (samma set + nummersiffror + namn, `jpAdoptKey`) i stället för att skapa det en gång till den dag
  leverantören listar det — utan det hade varje `cm:`-kort i ett leverantörsset (174 i VSTAR Universe) dubblerats. ⛔ CardTrader skriver sällsyntheten i versionsfältet och bär italienska tränarnamn — se flaggans
  filhuvud. **Cardmarket-only-priserna har utropsvakten sedan 11-25** (`cmOnlyGuidePrice`: 23 priser var utrop,
  t.ex. 22 480 kr mot försäljningar ~740 kr); ⏭ ägarfråga: 70 ENSAMMA annonser ≥ 25 € utan försäljningssnitt
  visas fortfarande som pris (Galarian Sirfetch'd League Promo 112 400 kr).
  **KVAR**: äldre promo-/specialset okollade; stämplade MEP 117 (STAFF 111–114 tas av veckoimporten); JP S-P-promos
  ligger kvar i "Shield (S1H)" (veckoimporten lägger 31 till där); anmälningstexter baklänges (orsak ej hittad).
- ⛔ **SKANNERMOTORNS VOLYM ÄR FULL SEDAN 2026-11-21 (hittat 11-24)**: 5 GB-taket (Railway Hobby) nått — varje
  kort kostar ~86 kB (600 nyckelpunkter × 128 B), och `_persist` skriver om hela indexet (230 MB) som tmp + replace.
  MÄTT 11-24: 231 MB ledigt, 254 krävs ⇒ `engine-sync` svarar **507 `engine-disk-full`** (var ett naket 500 fyra
  nätter bakom `continue-on-error`) och INGA nya kort blir skannbara. Nödlagning 00d9387c: utrymmeskoll före
  `add_cards`, obokförda rader kapas vid start, `volym: N MB ledigt` i startloggen + `diskFreeMb` i `/health`.
  ✅ **Riktig lagning 3e3c582e (ägarens go 11-24, villkor: träffsäkerheten får inte röras)**: referensdatat ligger som
  FÖRLUSTFRIA zlib-block (`refkp/blocks.bin`, ~69 % av rå storlek), flytten sker i bakgrunden vid start
  (`migrate_step`), nya kort skrivs som block. Bevis `scanner-engine/test_blocks.py`: 36 509 kort byte för byte lika,
  0 av 120 facit-foton får annat svar, två hårda avbrott mitt i. ⛔ Förlustbringande krympning är PRÖVAD OCH FÖRKASTAD
  (64 dim = 6 av 255 foton sämre, `scripts/scanner-proto/storage_eval.py`). ⛔ En ny `DATA_VERSION` i gammalt format
  skriver över blockindexet — se scanner-engine/README.md.
- **PRISJOBBEN TÅL ETT AVKLIPPT SVAR (2026-11-24)**: nattkörningen dog på ett avklippt 200-svar från leverantören
  och Pokémon stod utan dagens pris. `jsonOrNull`/`fetchOrNull` (`lib/json-or-null.ts`) = misslyckat FÖRSÖK som frågas
  om (cardmarket-/hot-card-/jp-singles-refresh). ⛔ Reservens spärr (`gate`) läser om STEGET "Priser + historik
  (RapidAPI)" gick grönt — byt aldrig stegnamnet utan att byta det i spärren (`json-or-null.test.ts` vaktar).
- **Skannern: on-device-nummerläsning i SKUGGLÄGE sedan 2026-09-01** (`.claude/rules/scanner.md`): iOS via
  egen Apple Vision-plugin (`plugins/foilio-text-recognition`, ren SPM — ML Kit är CocoaPods-only), Android
  via ML Kit. Kräver NYTT Codemagic-bygge (Swift-filen kompileras första gången där) för att ge rader. Läs
  `scanner-number-ocr-eval.ts --mlkit` ~2 veckor efter bygget; fas 2 (numret avgör) först vid ≥ ~90 % i
  vision-stratumet. Skärpegrinden mätt DÖD (skarpast missar mest — höj aldrig `SHARP_AUTO_MIN`);
  trust-grinden vidgas INTE (94 % vs 98 %), svep om ~09-15 på `recall.gm`.
- **Mät ISR-effekten (~2026-09-05)**: `scripts/neon-wake-attribution.ts` mot baslinjen 19 h/dygn (08-26).
  Nästa kandidat om set-sidorna dominerar: samma skal-behandling för `/sets/[id]` (bär pris i HTML, 1 h).
- **Community v2 (forum + meddelanden + Tradera på profilen + köpförfrågningar) BYGGT, TESTFLIGHT-TESTAT OCH
  POLERAT 2026-09-03 — GRINDAT TILLS LANSERING** (`.claude/rules/community-v2.md`). ✅ Codemagic-bygge 1.2
  byggt; alla poleringar efter testet är webb-serverade (inget nytt bygge). Kvar hos ägaren: (a) "go" på
  förslaget för BLOCKERADE profiler (avskalad sida + Avblockera för blockeraren, neutralt "inte tillgänglig"
  för den blockerade — avslöja aldrig blockering), (b) en regel för `reputationScore` (skrivs ALDRIG i dag,
  raden är dold), (c) apptest av flik-svep/kant-svep och köpförfrågan med två konton, (d) Discord-kanal för
  Köp/Sälj/Byt + `DISCORD_MARKET_CHANNEL_ID` i Railway, (e) släpp 1.2 i App Store OCH sätt
  `COMMUNITY_V2_PUBLIC=1` i Railway (webben). Bucketen `foilio-uploads` (ams) finns och är kopplad via
  `S3_*`-referenser. ⛔ Ingen live-chatt-POLLNING — chatten är SSE-baserad; 2026-08-29-kalkylen ~$45/mån
  gällde pollning mot Neon, inte chatt som sådan.
- **JP-singlar, kvar**: 281 utan direkt CM-länk (se jp-sets.md), Mega Series Promos saknar CM-expansion,
  ~20 SM-era-set utan logotyp, 24 JP-set utan kort hos leverantören (läker av sig själva).
- **Gratis "sålt"-snitt**: CM:s prisguide `avg1/avg7/avg30` = snitt av FAKTISKA försäljningar — kan visas
  som "Sålt senast" utan kostnad (konkurrenternas "recently sold" är sannolikt just det). Ej byggt.
- ⛔ **Integritetspolicyn är inte juristgranskad** — enda kvarvarande punkten i legalpaketet.
  `DISCORD_ENABLED=true` kör skarpt trots att granskningen var villkoret. Utöver Discord behandlar Stripe,
  Google/Gemini och Tradera personuppgifter i prod UTAN att stå i policyn
  (`../PokeFinds-private/docs/PRIVACY-DISCORD-DRAFT.md`). ⛔ Discord/Tradera får ALDRIG in i
  `Privacy.s7Items` — den listan påstår biträdesavtal, och båda är självständigt personuppgiftsansvariga.
  Övrig legalstatus: `../PokeFinds-private/docs/TERMS-GAP.md`.
- **Kvar i legalpaketet**: F2 (datalicenser, egen utredning) + community-klausulen (publiceras med
  community). ⛔ ODR-hänvisningen är borttagen med flit (EU-plattformen nedlagd 2025-07-20) — aldrig åter.
- ✅ **WAVE 8 (2026-09-08): Cardshop Sweden — första SPONSRADE butiken.** Shopify, robots tillåter,
  sv-SE + SEK på apex. `wholeCatalog` för att ingen av butikens 14 kollektioner bär "pokemon" i
  handle/titel ⇒ kollektionsvägen ger NOLL; /products.json ger alla 15 på en hämtning och summan av
  butikens egna "alla-produkter"-hyllor (13+2) är exakt 15, alltså bevisligen komplett (jfr Rogerz:
  kravet är TVÅ tal, och det som försvinner är 0). Probat: 13 sealed + 2 tillbehör, 10 i lager.
- ⛔ **SPONSRAD PLACERING = ETT EGET MÄRKT ARK, ALDRIG EN PLATS I LISTAN (2026-09-08)**:
  `Retailer.sponsoredUntil` (DATUMGRÄNS, aldrig en bock — en glömd bock är gratis toppplacering för
  evigt) ger butiken en egen rad märkt "Annons" OVANFÖR butikslistan på varje produkt den har
  **i lager**; listan under sorteras precis som förut och butiken ligger kvar på sin naturliga
  prisplats där också. ⛔ Det är inte en designsmak utan LÖFTET i **villkor §8** och **"Så rankar vi"
  på /om**, ordagrant på båda språken: sponsrade placeringar är märkta, "hålls åtskilda från den
  ordinarie rangordningen och aldrig påverkar den". Sorterar man in raden i listan måste BÅDA
  legaltexterna skrivas om i BÅDA språken FÖRST. ⛔ Rör ALDRIG priset: "Lägst"-taggen, rubrikpriset,
  prisstatistiken och prislarmen räknas oförändrat — sponsringen är en PLACERING, inte ett pris.
  ⛔ Bara KÖPBART annonseras (IN_STOCK); pris får saknas ("–"). Domen: `src/lib/sponsored-offer.ts`
  (ren, testad), spak: /admin/butiker → Redigera → "Sponsrad placering t.o.m.".
- **Wave 9 (2026-09-17): SF-Bok + World of Board Games** på ägarbeslut — SF-Boks Pokémon TCG är BUTIKSVARA (IN_STOCK = finns i fysisk butik, reservera), WOBG:s kategori var TOM (allt "Utgått"); detaljer i `scraping-restock.md`. **56 butiker, 44 bevakade** → **Aquitaz RETIRERAD 2026-09-21** (ägarbeslut, `retire-store.ts`: 604 offers bort, källa+retailer av, 5 exklusiva dolda) ⇒ **43 bevakade**. `AquitazAdapter` kvar som gravsten.
- **DISCORD-INLÄGGET BÄR MARKNADSVÄRDE + TRADERA SÅLT SEDAN 2026-10-10 (ägarbeslut; "Rek. pris" BORTTAGET — ingen produkt hade något, och ingen publik svensk källa finns)**: `Marknadsvärde` = nattens frysta CM-värde (`Product.settledValueOre`, BARA när `settledValueFromCm` — reserven är ingen marknad), `Tradera sålt` = median + antal senaste 30 d, bara från 3 affärer. Båda löses vid ruttexporten (`RouteEntry.marketValueOre/soldMedianOre/soldCount`, lanen är DB-fri ⇒ ny form kräver `restock-routes-export`). Domen `marketDelta`/`formatMarketValue`/`formatTraderaSold` (`src/lib/market-compare.ts`, ren, testad): ≤ marknadsvärdet = grön kant, över = röd kant, ingen emoji i texten (ägarbeslut). Butiksrapporternas Discord-inlägg visar samma rad. ⛔ Jämförelsen rör ALDRIG rubrikpris/"Lägst"/statistik/larm. `Product.msrpOre` ligger OANVÄND kvar tills en separat migration droppar den. `Köp`-fältet ("🌐 Online" / "🏬 Endast i butik") är BORTTAGET 2026-09-22 (ägarbeslut) — butikskanalen säger det redan; `RawProductData.storeOnly` (SF-Bok `buttonState` 3/4, Webhallen `web: 0` + butikssaldo) styr bara routing + butikscopyn, lagerdomen är oförändrad.
- **DISCORDS BUTIKSLARM: PRO DIREKT, PUBLIKT 15 MIN SENARE + ORTSROLLER (ägarbeslut 2026-11-23)**: bara butiksvaror (`storeOnly`) — onlinekanalerna och communityts butiksrapporter fördröjs INTE. Butiksvaran postas i Pro-butikskanalen (`"pro":{"stores"}`) och kopieras till den publika 15 min senare med raden "Pro-medlemmar fick larmet 15 min tidigare" (`FREE_STORE_ALERT_DELAY_MINUTES`, `src/lib/discord-pro-upsell.ts`). ⛔ Pro-kanalen ÄR kön (ingen state), dubblettskydd = publika kanalens historik. Ortsroller (`"cityRoles"`, Stockholm/Göteborg/Malmö/Uppsala/Linköping, självvalda i Discord — vi lagrar ingen ort) pingas bara i Pro-kanalen. Publika setkanaler: 30th Celebration + Delta Reign; Ascended Heroes/Prismatic är Pro-only. "Skaffa Pro"-knappen sitter BARA under den fördröjda butikskopian (`"proButton":"stores"`, ägarbeslut 2026-11-24). ⛔ Ingen "sålde slut"-variant av kopian (ägarbeslut: inget larm om att något är slut). ⛔ **Sedan 2026-11-24 fördröjs BARA SF-Bok** (`DELAYED_STORE_NAMES`; ägarbeslut: Webhallen har för många butiker för att ta slut på en kvart, och en konkurrent postar samma saldon) — Webhallens butiksvaror går till Pro-kanalen (med ortspingar) och den publika samtidigt, utan Pro-rad. Regler: `discord-restock.md` överst.
- **ONE PIECE-INLÄGG UTAN PRODUKTLÄNK (lagat 2026-11-24)**: larm-hitsens bindning (`ensureListingProduct`) fällde VARJE One Piece-sida som "annan franchise" ⇒ nya sidors inlägg stod utan produktlänk/marknadsvärde tills nattkedjan band dem. Nu en egen One Piece-gren FÖRE Pokémon-vakterna (`matchOnePieceInIndex`: setkod + form, exakt en kandidat). + `op-sealed-import` hämtar saknade `cardmarket_id` ur CM:s egen One Piece-katalog (spel 18, exakt namn, `backfillOnePieceIds`) — startdäcken ST-34/35/36 och Double Pack Vol.13 fanns hos CM men inte hos oss. Loggraden `[op-import] väntar på id:` namnger det som fortfarande saknas.
- **BUTIKSVAROR HAR EGEN DISCORD-KANAL SEDAN 2026-09-22 (ägarbeslut)**: `"stores":"<id>"` i `DISCORD_RESTOCK_CHANNELS` tar ALLT med `storeOnly` — de övriga kanalerna är därmed rent ONLINE. Domen: `resolveRestockChannelId` (ren, testad); butikskanalen vinner över set/serie/språk OCH `"prices"`. ⛔ Utan `"stores"` är routingen oförändrad (fail closed hade tystat larm på en okonfigurerad server). Inlägget har egen copy: rubrik "Finns bara i butik: …", fält "Pris i butik" + **"I lager"** ("36 ex i 6 butiker", `StoreStock`/`formatStoreStock`), fot "ring butiken innan du åker" (källraden BORTTAGEN 2026-09-23, ägarbeslut). ⛔ Webhallens live-koll (`/api/product/{id}`, hittar påfyllningen ~50 min före sökindexet) MÅSTE skriva om `storeOnly`/`storeStock` ur live-svaret — annars postas en butikspåfyllning som online-restock (hände 30th Celebration 09-23). Webhallens butiker NAMNGES ur `/api/store/se` (`webhallen-stores.ts`, runtime-hämtad + 24 h cache, fail soft), SF-Boks ur `/sv/butiker` (`sfbok-stores.ts`, lagerkod → ort, sedan 2026-10-02 — ⛔ `stockQuantity` inkluderar CENTRALLAGRET, butikslagret är de icke-primära lagren): "Fridhemsplan, Stockholm · 14 ex", störst först, max 4 rader + "+N butiker till"; EN butik ⇒ namnet står i löptexten. ⛔ Okänt saldo ⇒ ingen rad (aldrig "0 ex"); `displayCap` är ett VISNINGSTAK ⇒ "minst N ex"; ett okänt butiks-id får ingen rad men räknas i summan; ALDRIG ett gissat filialnamn. ⛔ **Läs butikens frontend-bundle innan du kallar något omöjligt** — endpointen stod i klartext i `js/app.*.js` efter att gissade URL:er gett 404. ⛔ Bara SF-Bok + Webhallen sätter `storeOnly` — ingen annan feed skiljer webblager från hyllsaldo. ⛔ Ingen uppdateringstakt utlovas (butikerna pollas i olika takt) och ALDRIG ett filialnamn som inte kommer ur butikens egen uppslagning. ⛔ Pro-spegeln hoppar över butiksvaror: ingen korg att lägga i. **ONLINE OCH BUTIK ÄR TVÅ SPÅR sedan 2026-09-23 (ägarbeslut)**: en källa med `storeStatus` (Webhallen; SF-Bok sedan 2026-10-06 för butiksvaror — Göteborg postades, Stockholm/Linköping som fick varan senare teg) diffas i lanen som huvudnyckeln = WEBBLAGRET (butiksvara ⇒ slut där) + `<url>#butik` = butikerna ⇒ påfyllning på båda ställena = ett inlägg i VARJE kanal ("Finns i butik: …" / "Går även att beställa i webbutiken" när webben också har den; den posten ger ingen hit). Nya `#butik`-nycklar seedas tyst per källa. DB-vägens `stockStatus` är orörd. Regler: `discord-restock.md`.
- **Butikssvansen (wave 7, 2026-09-06 — 54 butiker, 42 bevakade; Blindbox ur bevakningen 2026-09-15 på ägarbeslut, `scripts/retire-store.ts`; Rogerz + Pokexclusive UR LARMEN 2026-09-17 på ägarbeslut men kvar som pris-/lagerkällor — `scripts/set-restock-watch.ts --off`, ruttexport efteråt)**: ✅ Sweet Nerds (Nyehandel),
  Toyspace (Magento 2) och Card Haven (Next.js) är BYGGDA och importerade. Efter wave 4–6 finns ingen
  hävstång kvar — varje återstående butik är sin EGEN plattform, så listan betas en i taget MED
  verifiering (`scripts/probe-new-adapters.ts` mot butikens riktiga feed före påslag).
  ⛔ **Kvar går INTE att bygga bort**: playoteket + arcadedreams är robots-blockerade (`Disallow: /` sist
  i filen — öppna aldrig frågan igen), PokéBooster/CS Megastore/EvoKort är bot-vägg, Cloudflare resp. ett
  JS-skal utan data. **Väntar på ÄGARBESLUT**: cgpremium (riktigt JSON-API men `stock` är en förvrängd
  sträng ⇒ lagerstatus alltid UNKNOWN), Cees Cards/Poromagia (EUR), Kelz0r (DKK) — pipelinen antar SEK.
  Kvar som ren byggnation: samlargrottan (Wix), gimmick. ✅ **Spel & Sånt BYGGD 2026-10-15 (wave 10,
  ägarbeslut)**: `POST /products/json` kategori 192, knappen dömer, `Accept-Language: sv-SE` (annars
  felöversatta namn); 41 offers på befintliga produkter, **43 bevakade**. Detaljer i `spelochsant-adapter.ts`.
  Detaljer per butik: `.claude/rules/scraping-restock.md`.
- **Stripe (webbens Pro)**: LIVE och verifierad med ett riktigt köp 2026-08-07; APNs-nyckeln roterad 2026-10-22 efter Railway-intrånget (4Z9FD42DDR, samma nyckel för Sign in with Apple; Railway + GH-secret + `APNS_KEY_ID` i fem workflows). Stripe- och RevenueCat-webhookarna pekar på scoutr.se sedan 2026-10-18 (samma endpoint/hemlighet, RevenueCats testevent gav 200).
- **Mobilapp via Capacitor** (`android/` finns): iOS-bygge kräver Mac/cloud-build (ägaren på Windows).
- **Sealed CM-trendrad** i pristabellen kan vara fel pga felmappad `idProduct` (headline-lägsta är ändå
  rätt — butik vinner); kräver bättre sealed→idProduct-mappning.
- **Deal-verifieraren** kan gå på Gemini (`DEALS_VERIFY_PROVIDER=gemini`) men står på **claude** med flit:
  Geminis omdöme på just den bedömningen är OMÄTT och falska positiva blir fejkade "fynd" i en betalfunktion.
  ~$1–2/mån är inget skäl i sig. Byt först efter mätning av samma annonspar under båda leverantörerna
  (delad prompt/schema i `src/services/deal-verify/contract.ts` just därför).
- **Leverantörsfrågor** (utredda, ingen åtgärd): prisbasen vilar på en ANONYM leverantör (TCGGO — inget
  bolagsnamn, ingen jurisdiktion, inga villkor); pokemontcg.io ägs numera av Scrydex; TCGdex (gratis, MIT)
  kan ge tryckningstaxonomi + fixa 132 döda bild-URL:er.
- **SEO-passet 2026-08-17 — kvar hos ÄGAREN, inte i koden**: (1) fyll Discord-serverns `guild.description` +
  svenskt servernamn, (2) lista servern på DISBOARD/Discadia/top.gg med rätt TAGGAR (⛔ inte `pokemon-sv` —
  "SV" läses som Scarlet/Violet), (3) väx mot ~150 medlemmar (Kortjakt 97, PokeJakt 141 — Discord Discoverys
  1000-gräns är irrelevant här). Kodsidan: ett riktigt 1200×630 OG-kort saknas (`OG_IMAGE` är märket i
  kvadrat, därför `twitter: summary`), och `/en/`-vägarna saknas i robots-disallowen (prefixmatchning).
- **Launch-readiness + kostnad vid skala**: `docs/LAUNCH-CHECKLIST.md` (Section 0 = hetspunkter vid
  samtidig trafik; öppet: offers-refetch per produktvisning, `force-dynamic` på `/api/*`, ingen rate
  limiting, collection-värde live-compute). Övrigt: `docs/TODO.md`.

## Kostnadsdoktrin (styr VARJE designbeslut)
- **NEONS NOTA ÄR VAKEN TID — RÄKNA VÄCKNINGAR, ALDRIG RADER.** Compute ≈95 % av notan, egress gratis vid
  vår volym, och **varje väckning köper minst 300 s debiterad tid** (autosuspend ligger redan i golvet —
  90/120/150/180/240 s ger alla `412`). Därav nattkedjan, och **personaliserade svar cachas 60 s**
  (`PERSONAL_TTL_SECONDS`, `services/products.ts`) i stället för att gå förbi cachen — med EGEN cache-nyckel
  ("…Personal"), aldrig delad med den utloggade.
  ⛔ `loadPersonalIdsRaw` returnerar ARRAYER, inte Set: `unstable_cache` JSON-serialiserar och ett `Set` blir
  `{}` — `.has()` kastar, men bara vid cache-TRÄFF, bara i produktion, bara för inloggade.
- **EN LÄSNING PER JOBB, ALDRIG PER VARV**: uppslag i loopar med tusentals varv (denylist, källista) hämtas
  en gång per körning och hålls synkrona. Ett DB-uppslag per varv i restock-lanen räckte för att hålla
  computen vaken dygnet runt.
- **CRAWLER-UA-LISTAN ÄR FÄRSKVARA — nya bot-namn dyker upp oanmält.** Symptomet är "Neon vaken dygnet runt
  utan att jobben kör" → **kolla UA-fördelningen FÖRST** (Railways httpLogs), blockera i `blocked-bots.ts`
  + robots.ts. ⛔ Googlebot (inkl. mobil-UA:n med Chrome-prefix) får ALDRIG in i blocklistan — testet vaktar.
  Railway-minnet är följdsymptom, inte läcka (heap capad till 384 MB (512→384 2026-08-31, heapUsed mätt 166 MB), `MALLOC_ARENA_MAX=2` i Dockerfile).
  ⛔ **MEN UA-LISTAN ÄR INTE LÄNGRE HUVUDSPAKEN** (mätt 2026-08-26, `scripts/neon-wake-attribution.ts`):
  **RÄKNA TOMMA 5-MINUTERSLUCKOR, INTE REQUESTS** — Neon kan bara somna i en lucka helt utan DB-arbete,
  så en kategori som bara DELAR luckor med en annan kostar noll att ta bort. Mätt över 24 h: 191 av 210
  luckor hade DB-trafik (91 %, stämmer mot Neons 92 % vaken tid). Att blockera ALLA namnlösa/namngivna
  botar frigör bara **35 luckor ≈ 2,9 h/dygn**; att få bort ALLA publika sidrenders från Postgres frigör
  **147 luckor ≈ 12,3 h/dygn** (19 h → ~5 h). Restock-pausen ändrade INGENTING — det var aldrig jobben.
  ⛔ **LÄNGRE `revalidate` HJÄLPER INTE MOT ETT SVEP**: ~63 600 produktvägar (31 807 × 2 locale) +
  ~350 setvägar, `generateStaticParams()` returnerar `[]` (NOLL prerenderas), och ett svep hinner runt
  ytan på **14–23 dygn** — när crawlern kommer tillbaka till samma URL är posten 14–23 dygn gammal mot
  en TTL på 1 h, dvs träffkvot ≈ 0. 88 % av 1 546 dygnsträffar på `/produkter/[slug]` var kalla renders.
  Dessutom nollar `/api/revalidate`-släggan hela lagret 3 ggr/dygn och VARJE deploy kastar det.
  ⛔ **PRERENDERING VID BYGGET ÄR INTE FIXEN** (utrett 2026-08-26): ISR-revalidering är LAT men
  RENDERAR ändå efter TTL:en, så en prerenderad sida blir kall igen — vinsten är latens, inte vaken tid,
  och bygget betalar N × 25–50 Neon-frågor per deploy. **Den strukturella fixen är att ta PRISET ur den
  ISR-cachade HTML:en** — ✅ GJORD 2026-08-29, se "Caching/ISR". Mät effekten med
  `scripts/neon-wake-attribution.ts` efter en vecka.
  ⛔ **SVEPEN HAR SLUTAT HA NAMN**: största enskilda källan var 416 hämtningar från **321 olika IP:n**
  (1,3 per IP ⇒ IP-blockering är meningslös) med en FÖRFALSKAD webbläsar-UA. Den fälls av
  `isForgedBrowserUa()` — `AppleWebKit/6xx` (Safaris motor) tillsammans med `Chrome/` är fysiskt omöjligt.
  Ett ANDRA svep samma dygn (107 hämtningar, 49 IP:n, 100 % katalog) använde redan en helt giltig
  Chrome-sträng och går inte att skilja från en besökare — nästa steg är alltså inte en fjärde regex.
  ⛔ **GOLVET ÄR HÖGT OCH TVÅ DELAR AV DET GÅR INTE ATT RÖRA.** Mätt 2026-08-26: schemalagda jobb =
  **3,4 h/dygn** (3 oberoende väckningar: nattkedjan 02:59→03:50, cardmarket 13:00, hot-card 21:00 —
  varje fönster + 300 s svans), och **Googlebot ensam håller 57 % av 5-minutersfönstren vakna** och får
  aldrig blockeras. Blockering av BÅDA svepen tar 93 % → ~71 %, inte till noll. `/sitemap.xml` (1
  hämtning/dygn) och `/api/health` (DB-fri, ~279/dygn) kostar INGENTING — jaga dem aldrig.
  ✅ `ANALYTICS_FLUSH_MS` och `CLICK_FLUSH_MS` är **30 min sedan 2026-08-29** (var 300 000 = exakt
  autosuspend-tröskeln ⇒ fönstren kedjades ände-mot-ände vid jämn trafik). Klick-tömningen tömmer
  även analytics-bufferten i samma fönster. ⛔ Sänk aldrig till 300 000 igen.
  ⛔ **NEON AUTOSKALAR UPP UTAN ATT BEHÖVA DET** (mätt 2026-08-29): endpointen står på min 0,25 /
  **max 2 CU**, och månadens `compute_time/active_time` = **0,42 CU i snitt** (230 CU-h på 28 dygn ≈
  $26/mån) medan CPU-grafen ligger på ~0,05 vCPU nästan hela tiden — uppskalningen drivs av
  cache-minne (LFC), inte av last. Att pinna max = 0,25 gör kostnaden = vaken tid × 0,25 (≈ $15/mån
  vid samma vakna tid). Görs i Neon-konsolen (Edit endpoint) eller PATCH via API — ägaren gör det.
  ⛔ Awake-rapporten räknar "≈ CU-h vid 0,25" — det är ett GOLV, inte fakturan.
  **Railway är den lilla notan**: est. $5,92/mån (minne $5,34) mot Neons ~$26. Minnesgrafen är en
  sågtand som nollas vid deploy och växer till ~1 GB på tre dygn TROTS heap-taket ⇒ tillväxten är
  utanför V8. Hypotes (overifierad): kernelns sidcache för ISR-filerna Next skriver vid kalla renders.
  `/api/health` visar `mem.rss` + `mem.cgroup` (det Railway fakturerar).
  ✅ **Självåtervinning sedan 2026-08-29** (`src/lib/memory-recycle.ts`, startas i `instrumentation.ts`
  bara på Railway): läser cgroup-minnet var 10:e min; > 450 MB kl 04 UTC eller > nödtaket när som helst
  (≥ 3 h mellan — skurdagarna 08-22/08-28 kostade mer än en vecka av lugna) ⇒ töm buffertar, `exit(1)` ⇒ Railway startar om (policy ON_FAILURE). Målet är att
  hålla notan under Hobby-krediten $5. ⛔ Kräver ON_FAILURE/ALWAYS med HÖGT omstartstal — vid 10
  och ett tal som inte nollställs står sajten nere efter tio nätter. `MEMORY_RECYCLE_MB=0` stänger av.
  **Nödtaket är 550 MB via Railway-env `MEMORY_RECYCLE_EMERGENCY_MB` sedan 2026-09-01** (koddefault 1000;
  historik: 1500→1000 08-31, →550 09-01 som dygnet-runt-kap eftersom nattlig-enbart parkerade snittet
  på ~0,55 GB > $5/mån). Sågtanden bounds nu vid ~550 ⇒ ~3–5 korta självomstarter/dygn (à ~10–30 s).
  Rollback = sätt env till 1000 (ingen kodändring). Snittminnet som krävs för < $5 TOTALT: ≤ ~0,42 GB.
- **INGA INFRAKOSTNADER FÖRDELAS PER ANVÄNDARE** — den som är först på morgonen "orsakar" hela väckningen.
  Larm redovisas som ANTAL, aldrig kronor.
- **Kostnadsbriefing FÖRE funktioner**: kostar något pengar/app/tjänst — lägg fram siffran och invänta OK.

## Caching/ISR (kvot-kritiskt)
- ✅ **PRODUKTSIDAN ÄR ETT DB-FRITT SKAL MED 30-DYGNS ISR PÅ EN VOLYM (2026-08-29)** — den strukturella fixen
  ovan är GJORD. `/produkter/[slug]` renderas ur `loadProductShell` (namn/bild/set/varianter, egen smal
  Prisma-fråga, `cachedRead` 30 d + `STATIC_CACHE_TAG`); priser/offers/graf/skena/liknande hämtar
  `ProductDetailView` själv vid montering (`/api/products/[slug]/detail`, samma payload som overlayn), och
  crawlers som kör JS hoppar över hämtningen (`lib/crawler-ua.ts` — Googlebot får skalet och "–").
  ISR-posterna ligger i `server/cache-handler.cjs` (Next 14.2-kontraktet, gzip på `$RAILWAY_VOLUME_MOUNT_PATH/isr`,
  aktiveras av att volymen finns) och överlever deployer; `server/isr-cache-boot.cjs` ackumulerar
  `/_next/static`-chunks på volymen så gamla sidor hydrerar. ⛔ Importera ALDRIG `getProductBySlug`/
  `loadProductDetail` (1 h) i sidan — ruttens TTL blir MIN av alla cachade läsningar. ⛔ `/api/revalidate`
  får inte `revalidatePath`:a produktsidorna igen (slaggan som nollade vinsten). ⛔ FETCH-poster nycklas
  på BUILD_ID, PRODUKTSKALEN på `PAGE_EPOCH` — bumpa epoken när produktsidans UI/API-kontrakt ändras så att
  det måste nå besökare inom 30 d. ⛔ **ALLA ANDRA SIDOR ÄR PER BYGGE (2026-09-06)**: Nexts klient jämför
  `buildId` i varje RSC-svar och gör en HEL omladdning vid skillnad, så en flik cachad av förra bygget gav
  en dokumentladdning per flikbyte i appen (Discord-knappen/flikraden "glitchade", sex laddningar på fyra
  sekunder i loggarna). `pages-by-build/<BUILD_ID>/`, rensas av prune. Ingen Product-nod i JSON-LD längre (kräver `offers`). Vaktat av
  `tests/unit/product-page-isr-ttl.test.ts` + `isr-cache-handler.test.ts`. Verifierat lokalt:
  `s-maxage=2592000`, HIT efter processomstart. Volymkostnad ~$0,15/GB-mån.
  ⛔ **VOLYMEN HAR ETT TAK OCH ÅLDER ENSAM HÅLLER DEN INTE (2026-09-10)** — 5 GB-volymen låg på 80 % efter
  tolv dygn. Två orsaker: (1) epoken satt bara i filnamnets HASH, så en bump lämnade hela förra
  generationen oigenkännlig på disk tills den blev `PAGE_MAX_AGE` gammal — tre bumpar på fem dygn (09-04,
  09-06, 09-08) = tre döda generationer samtidigt; epoken är nu en KATALOG (`pages/<PAGE_EPOCH>/`) som
  prune raderar i ett svep, precis som `pages-by-build/`. (2) Den durabla cachen hade inget tak alls:
  ~63 600 produktvägar × ~90 KB gzippad post (HTML ~197 KB + RSC) ≈ 5,7 GB ⇒ den ryms inte i volymen ens
  vid EN epok, och 30-dygns-TTL:en hinner aldrig ikapp en crawler som varvar ytan var 14–23:e dygn.
  Storleksbudget `ISR_PAGES_MAX_MB` (default 2500), äldst SKRIVEN ryker först. ⛔ En FULL volym är värre än
  en tom cache — varje `set()` får ENOSPC och sidan renderas kallt igen (~25–50 Neon-frågor styck), alltså
  exakt det volymen köptes för att slippa. `PAGE_MAX_AGE` 45 → 35 d. Storleken loggas vid varje prune
  (`[isr-cache] … durabla sidor: X MB / Y MB`) och `static/` vid start — det finns ingen shell in i containern.
Publika läs-sidor är ISR-cachade (`revalidate=3600`), INTE `force-dynamic`: startsidan, `/sets`,
`/sets/[id]` (och `/produkter/[slug]` med 30 d, se ovan). ⛔ **Sätt aldrig tillbaka `force-dynamic`** — det var orsaken till hög
Active CPU + Neon-CU. Förutsättning: ingen server-`auth()`/`cookies()` i den delade chrome:n — rot-layouten,
marketing-layouten och `SiteHeader` får INTE kalla `auth()` (då blir HELA appen dynamisk). Session läses
klient-sida i `header-auth-actions.tsx`, `bottom-tabs.tsx` (self-gate + klarerings-spacer) och
`live-product-pricing.tsx`. `/produkter` är dynamisk med flit (searchParams).
⚠️ Offer-tabellens lagerstatus kan släpa ≤1 h (LivePricingProvider hämtar ALDRIG själv; `refresh` är bara
adminens knapp). Att stänga glappet är ett KOSTNADSBESLUT (en fetch per produktvisning) — fråga ägaren.
Prishistorik: servern hämtar HELA serien en gång (`MAX_DAYS`), `product-price-card.tsx` filtrerar perioden i
klienten (ingen URL-param → ISR-bar, ingen extra hämtning per periodbyte).

## SEO & indexering
- **PRISER I PRODUKTSIDANS HTML IGEN, UTAN DB (2026-10-07)**: varje natt (steg i `cardmarket-refresh`, manuellt
  `catalog-snapshot.yml`) skriver `/api/cron/catalog-snapshot` skal + offers + statistik för varje synlig produkt till
  volymen (`catalog-snapshot/<gen>/<md5[0..2]>.json.gz`, ~12 MB). Sidan läser snapshoten FÖRST (`lib/catalog-snapshot.ts`,
  ⛔ ingen prisma där) och faller tillbaka på det prislösa skalet. Därför: HTML-TTL **1 dygn** (`PRODUCT_PAGE_HTML_REVALIDATE_SECONDS`;
  skal-cachen kvar 30 d), Product-nod med `AggregateOffer` när ett pris finns, butikslistan synlig för crawlers.
  ⛔ Priserna räknas av SAMMA `summarizeDirectOffers`/`serializeDirectOffers` som detalj-payloaden. ⛔ Ny form på
  snapshoten ⇒ bumpa PAGE_EPOCH + kör `catalog-snapshot.yml` direkt efter deployen.
- **/en/-kopiorna av produkt- och setsidor är KANONISKA PÅ SVENSKA (2026-10-07, `swedishCanonical`)**: 39 % av
  Googlebots produkthämtningar gick till dubbletterna. Sitemapen listar bara svenska URL:er.
- **SITEMAPEN ÄR ETT INDEX (2026-10-07)**: `/sitemap.xml` → `/sitemaps/{sidor,set,forseglat,kort,kort-japanska}.xml`
  (`services/sitemap.ts`) — Search Console redovisar indexering PER delkarta. Den gamla filen var kapad vid 40 000 och
  tappade ~11 800 synliga produkter. Varje delkarta < 50 000; växer `kort` förbi det ⇒ dela den.
- **LÄSBARA SET-ADRESSER (2026-10-07)**: `/sets/30th-celebration` (`CardSet.slug`, `-jp` för japanska; `lib/set-slug.ts`).
  ⛔ Slugen sätts EN gång (`scripts/backfill-set-slugs.ts` fyller bara NULL, steg i cardmarket-refresh + import-new-sets)
  och ändras aldrig. Logiken (completion, bevakning, katalogfiltret `?set=`) går fortfarande på `id`. Gamla id-adresser:
  äkta 308 i middleware ur den INCHECKADE kartan `src/data/set-slug-redirects.json` (de 394 set som fanns); nyare set
  omdirigeras av sidan själv (blir meta-refresh, sidan strömmar).
- **BING + INDEXNOW (2026-10-07)**: ChatGPT:s webbsök vilar på Bing. foilio.se är verifierad i Bing Webmaster Tools
  (ägaren); nya produkter/set/guider anmäls nattligen (`scripts/indexnow-submit.ts`, nyckelfilen i `public/`).
- **AI-ASSISTENTERNA SLÄPPTES IN 2026-09-28 (ägarbeslut: "synas i ChatGPT")** — `src/lib/ai-crawlers.ts`. Sök-
  INDEXERARNA (OAI-SearchBot, Claude-SearchBot, PerplexityBot) får startsidan, `/produkter` EXAKT och navsidorna
  (`/sets`, `/guider`, `/om`, `/priser`, `/discord`, `/kontakt`) — ⛔ ALDRIG `/produkter/<slug>` (~63 000 sidor, svepet
  som höll Neon vaken 08-09); spärren står i robots.txt OCH som 403 i middleware. ANVÄNDARHÄMTARNA (ChatGPT-User,
  Claude-User, Perplexity-User) följer besökarreglerna. ⛔ TRÄNINGSCRAWLARNA (GPTBot, ClaudeBot, CCBot …) och Applebot är
  KVAR i blocklistan. `/llms.txt` (public/) + FAQ med FAQPage på `/om` + `description` i Organization-noden bär samma
  påstående ("över 40 svenska butiker") — ändra dem tillsammans. Vaktat av `tests/unit/ai-crawlers.test.ts`.
- **`/discord` är Discord-serverns landningssida** (ägarbeslut 2026-08-17). Målet "ligg överst på *pokemon
  tcg sverige discord*" går INTE att nå med metadata: en `discord.gg`-inbjudan är en tunn sida vi varken äger
  eller kan optimera, och en UTGÅENDE länk hjälper aldrig mottagarens rankning — frågan vinns av en sida vars
  TEXT handlar om servern. ⛔ **Den tyngsta spaken är ändå OFF-SITE och kodlös**: serverns `guild.description`
  och namn (tomma ⇒ Googles snippet blir Discords boilerplate "hang out with N other members"), samt DISBOARD,
  vars sök matchar TAGGAR — inte namn, inte beskrivning. Egen inbjudningskod per yta (`discord-invites.ts`) är
  enda mätpunkten; `/api/go/…`-loggning hade kostat en Neon-väckning per klick.
- ⛔ **Bingbot har en EGEN robots-grupp och ÄRVER INGENTING** (RFC 9309: en crawler följer exakt EN grupp).
  `DISALLOW`-arrayen i `src/app/robots.ts` måste därför upprepas i båda grupperna — den låg bara i `*`, så
  Bingbot var fri att sveppa `/produkter?` (dynamisk render per träff). ⛔ Googlebot aldrig i blocklistan.
- ⛔ **Sitemapen har INGEN `lastmod`, med flit**: `Product.updatedAt` bumpas av viewCount-nollningen,
  omrankningen och `traderaCheckedAt`, medan den enda RIKTIGA innehållsändringen (`recomputeProductPriceCache`)
  går via `$executeRawUnsafe` och förbigår `@updatedAt` — signalen var alltså OMVÄND. `lastmod` är det enda
  sitemap-fält Google läser, och ett falskt värde är sämre än inget. ⛔ `priority`/`changefreq` ignoreras av
  Google sedan år tillbaka — tuna dem aldrig, det är ren ceremoni.
- ⛔ **Nexts metadata-merge är GRUND per TOPPFÄLT**: en sida som sätter `openGraph` ersätter rotens HELA objekt
  och tappar `og:site_name`/`og:type`/`og:locale`. Spreada `baseOpenGraph(locale)` (`src/lib/canonical.ts`).
  Samma fälla gör att ett barns `title` aldrig når `og:title` — en delad länk visar då startsidans rubrik.
- **Katalogens länkgraf var en SLUTEN CIRKEL** (2026-08-17): `/produkter` är dynamisk och `/produkter?…`
  robots-blockerad, så pagineringen är ocrawlbar och Googlebot ser bara sida 1. Sidfotens `/sets`-länk är den
  ENDA interna vägen in i ~20k produktsidor — ta inte bort den. JSON-LD-brödsmulor ger UPPTÄCKT, inte länkkraft.
- ⚠️ **MJUK 404 PÅ ISR-RUTTERNA, UTREDD OCH MEDVETET OLAGAD**: `/produkter/<död slug>` och
  `/sets/<dött id>` svarar **HTTP 200** (rätt innehåll + `noindex`, fel status, cachat 1 h). Mätt
  2026-08-17: varken `notFound()` i `generateMetadata` eller borttagen `loading.tsx` ändrar det —
  orsaken är ISR självt (prerenderad post bär ingen statuskod), och `force-dynamic`/`dynamicParams:
  false` kostar mer än felet. Skadan är crawl-budget + en GSC-varning, aldrig indexerat skräp.
  ⏭️ Testa om vid Next-uppgraderingen. Gräv inte upp frågan igen utan att läsa kommentaren i
  `produkter/[slug]/page.tsx`.
- **Ingen fabricerad strukturerad data**: `Product` renderas INTE alls utan `offers` (en tom nod underkänns),
  `brand: "Pokémon"` utelämnas för `ACCESSORY`/`OTHER` (tredjepartstillverkare), och `aggregateRating`/`review`
  hittas aldrig på. `alternatesFor()` sätts från SIDAN, aldrig layouten; `BASE_URL` faller tillbaka på
  `https://foilio.se` med `||` (inte `??` — tom sträng är felläget, och localhost i drift = tyst avindexering).

## Tvärgående invarianter
- **Priser lagras i öre** (integer) + `currency`-fält. Visa via `formatPrice()` (`src/lib/format.ts`).
  Aldrig float.
- ⛔ **0 KR ÄR INGET PRIS**: `priceOreFromEur()` (`src/lib/exchange-rate.ts`) är enda vägen EUR→öre och
  returnerar `null` när resultatet inte är positivt. Nollor uppstår på TVÅ vägar: källan (RapidAPI publicerar
  `"30d_average": 0` för kort utan engelska annonser) och AVRUNDNINGEN (äkta belopp < ~0,005 € blir 0 öre —
  ingen `pos()`-vakt uppströms ser det, där VAR talet positivt). Konvertera aldrig med bar
  `Math.round(eur * rates.eurToOre)`. "–" läses som "vi vet inte", "0 kr" som "gratis".
- **Växelkurs** live via `getRatesOre()` (Frankfurter, dygnscache, fallback 1150/1050 öre); anropa i början
  av en ingest-körning, synkrona pris-funktioner läser `getCachedRatesOre()`. ⛔ I en webbrequest MÅSTE du
  använda `getRatesOre()` — den synkrona ger FALLBACK-kursen i en process som inte redan hämtat kursen.
  Hårdkoda aldrig 11.50. `EUR_SEK` pinnar kursen.
- **Dygnsnyckel = UTC, aldrig lokal midnatt**: `PriceSnapshot.date` är `@db.Date`; använd
  `utcToday()`/`utcDaysAgo()` (`src/lib/utils.ts`). `d.setHours(0,0,0,0)` ger LOKAL midnatt och på svensk tid
  skriver en manuell jobbkörning då tyst på GÅRDAGENS rad (osynligt i drift — Actions kör UTC). Samma för
  `startOfMonthUtc()`: kvotfönstret måste ha samma gräns i kvoten och i kostnadsvyn.
- ⛔ **SAMLINGSVÄRDE ≠ RUBRIKPRIS: VÄRDET TAS PÅ CARDMARKET FÖRST (ägarbeslut 2026-09-22)**. Produktsidans
  rubrik svarar "billigast just nu" och får vara en Tradera-annons; `computeCollectionValue` och skannerns
  `estimateCardValue` svarar "vad är min samling värd" och tar CM-offern när den finns, lägsta direkta offer
  bara som reserv. Domen är ren och testad: `src/lib/market-value.ts` (`productMarketValue` + `pickCardValue`),
  anropad ur `getCardValues`/`getProductValues`. ⛔ Förut var värdet `computeLowestPrice` över ALLA källor —
  397 singlar värderades av CardTrader, 243 av Tradera, och 380 produkter låg under sin egen CM-offer
  (Brock's Rhydon 67 kr mot CM 327 kr). Det gjorde också att värdet rörde sig vid varje butiksskrapning i
  stället för vid prisjobben. ⛔ CM-produkter jämförs BARA med varandra — annars vinner ett syskons utrop.
  ⛔ Värdet FRYSES EN GÅNG PER NATT efter CM-jobbet (2026-10-05, `Product.settledValue*`, steg i
  cardmarket-refresh.yml) — läs via `settledMarketValue`, aldrig `productMarketValue` direkt i en läsväg.
  Detaljer + mätning: `.claude/rules/collection-portfolio.md`.
- ⛔ **ETT GRADERAT KORT ÄR EN ANNAN VARA ÄN DET OGRADERADE** (2026-09-04): en PSA 10 och det lösa kortet
  delar namn men inte pris, och de får aldrig dela kurva, offer eller skena. Domen tas på ANNONSEN
  (`isGradedListing`, `src/lib/graded-listing.ts`), aldrig på Tradera-kategorin — säljaren väljer kategori
  och ~1 % av "Löskort" är slabbar. Graderade affärer bor i `GradedSale`, nyckelade på (produkt, bolag,
  betyg), och visas med sitt `n` utsatt. Detaljer + vad som var trasigt: `.claude/rules/marketplace-tradera.md`.
- **Offers = endast direkta länkar** — visa aldrig sök-/bläddringslänkar. `isDirectOfferUrl()` vaktar både UI
  och prisstatistik. Butiksfilter kräver IN_STOCK + direkt länk. Direkt länk UTAN pris visas ändå ("–").
- **CM-länkar = exakt slug med `?language=1`** (+ `&minCondition=2` på singlar via `withNearMint()`,
  idempotent). ⛔ Visa aldrig en bar `prices.pokemontcg.io/cardmarket/{id}`-redirect (302:n strippar
  language=1) — lös via `resolve-cm-urls.ts`; `runner.ts` bevarar lösta slug-länkar framför inkommande
  redirects. Sealed: INGET minCondition (inget skick).
- ⛔ **TCGdex anropas ALDRIG med bart `fetch()`** — `tcgdexJson()` (`src/lib/tcgdex.ts`). api.tcgdex.net
  ligger bakom GeoDNS och GitHub-runnern (US-East) fick 2026-08-30 en DÖD nordamerikansk spegel medan Europa
  fick fungerande; hjälparen har timeout, backoff, DoH-fallback (pinnar en spegel som svarar) och kretsbrytare.
  `null` = "finns inte" (404), `TcgdexUnavailable` = "kunde inte fråga" — behåll då det du visste, nolla aldrig.
- ⛔ **Aldrig `orderBy=number` i `fetchTcgCardsForSet`** — pokemontcg.io:s string-sort tappar kort mellan
  sidor. Set kan ha >250 kort (totalCount); paginera stabilt utan orderBy.
- **`Card.numberSortKey` är en GENERERAD kolumn** (`GENERATED ALWAYS ... STORED`) — Postgres äger den, för en
  kolumn varje import måste minnas att fylla i är en vakt som failar öppet.
- **Scrapers**: adapter-mönster i `src/scrapers/`; respektera robots.txt, rate limits, tydlig user-agent;
  ingen captcha/login-bypass; rådata i `PriceObservation.rawData`. ⛔ Läs HELA robots.txt — Playotekets ser ut
  som standard-PrestaShop i toppen och avslutar med ett andra `User-agent: *` + `Disallow: /` (lurade två
  granskningar). `mapPool` (`src/lib/concurrency.ts`) i batch-jobb; runner-loopen är sekventiell med flit
  (billigast-vinner + restock-dedup).
  ⛔ **`politeFetch` FÖLJER OMDIRIGERINGAR SJÄLV (2026-09-05)**: Nodes fetch stryker `cookie` när origin byts —
  även apex → www. goblinen.com 301:ar `/products/<handle>.js` till www, vår `localization=SE`-pinne försvann och
  US-runnern fick Shopify Markets EX-MOMS-pris (639,20 = 799/1,25) på alla bevakade Goblinen-länkar; products.json
  (200 direkt på apex) var opåverkad. Inom samma sajt behålls våra headers (`isSameSiteRedirect`), till annan domän
  följs hoppet utan dem. En butiks-URL i `WatchedListing` bör ändå vara butikens KANONISKA värd.

## Plattform & stack
- **DB**: PROD = Neon serverless Postgres (Frankfurt), `NEON_DATABASE_URL` i `.env`. DEV = lokal PostgreSQL 18
  (tjänst `postgresql-x64-18`, db `pokefinds`, user `postgres`, lösen `pokefinds-local`) — Docker behövs INTE.
  `DB_POOL` sätter `connection_limit` för batch-jobb.
- **Prod-DB från CLI — ANVÄND ALLTID `node scripts/with-prod-db.mjs <cmd>`** (t.ex.
  `node scripts/with-prod-db.mjs npx tsx scripts/x.ts`). ⛔ Gräv aldrig fram hemligheten i skalet
  (`DATABASE_URL="$(grep NEON_DATABASE_URL .env …)"`) — det materialiserar lösenordet i kommandoraden →
  terminalhistorik, loggar, agent-transkript. Wrappern skickar värdet som miljövariabel till barnprocessen.
  `.claude/settings.json` nekar dessutom läsning av `.env`, men det riktiga skyddet är att ingen BEHÖVER
  hemligheten.
- ⛔ **MIGRATIONEN MÅSTE LIGGA FÖRE KODEN** — ny kod som `select`:ar nya kolumner mot en omigrerad databas ger
  500 för ALLA, och Dockerfilens `migrate deploy || true` är avsiktligt icke-blockerande och kan tiga ihjäl
  felet. Kör `node scripts/with-prod-db.mjs npx prisma migrate deploy` MANUELLT före push vid schemaändring.
  ⚠️ Timeout på advisory-låset (pooler-URL via PgBouncer): kör om med
  `PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK=1` när ingen deploy pågår — våra migrationer är idempotenta.
- **Auth**: NextAuth v4, Credentials provider + JWT-sessioner. RBAC via `role` på User
  (USER/MODERATOR/ADMIN/SUPERADMIN).
- **VILKEN LEVERANTÖR GÖR VAD**: `*_PROVIDER`-variablerna styr BARA de två BILD-funktionerna. **Gemini** =
  graderingen (`GRADING_PROVIDER=gemini`); skannern är motorn utan AI. ⛔ **INGEN CLAUDE I NÅGOT JOBB SEDAN
  2026-10-16 (ägaren: "varför används API-nycklarna fortfarande?")**: Tradera-kontrollen (`verifyTraderaMatches`)
  är en REGELDOM (`traderaRuleVerdict`; facit: fångar ~84 % av de dåliga, fäller 0,7 % av de goda — Haiku fällde
  13 %), stub-dedupen och JP→CM är regelbaserade (10-14), auto-importens domare är av (`STORE_MATCH_AI`, 09-30).
  `ANTHROPIC_API_KEY` är BORTTAGEN ur alla workflows — en ny AI-väg kräver ägarens OK + kostnadsbriefing.
  Den egna textmodellen (`src/lib/tradera-listing-model.ts`, oincheckad) skeppades INTE: tränad på Haikus domar,
  +3,9 pp fångade mot +2,1 pp fällda goda jämfört med reglerna ensamma. ⛔ Aldrig `gemini-2.5-*` (spärrad för nya nycklar). ✅ `SCANNER_MODEL_PRECISE` bytte
  3.5 → `gemini-3.6-flash` 2026-08-29 (3.5 är strikt dominerad). ⚠️ Det var en DEFAULTÄNDRING, inte en
  besparing: den precisa vägen har **aldrig kört i produktion** (0 rader i hela ScannerJob-tabellen) —
  den kräver `isIntroScan` (default av) eller `precise: true`, som klienten aldrig skickar.
- **Skanning**: `src/services/scanner/` — OCR-adapterinterface med mock + `ClaudeVisionOcrAdapter` +
  `GeminiVisionOcrAdapter`. `OCR_PROVIDER=claude` är rollback.
- **PWA/app**: `public/manifest.json` + `public/sw.js` (registreras i prod av `pwa-register.tsx`). Native =
  Capacitor-wrapper runt samma Next-app. ⚠️ Native-ändringar (plugins, orientering, usage strings) kräver
  `npx cap sync` + nytt bygge — `git push` räcker INTE.
- **Övrigt**: Redis valfri (in-memory fallback i `src/lib/queue.ts`); recharts lazy via `PriceChartLazy`;
  e-post via nodemailer-API (console/JSON i dev via `EMAIL_MODE=console`, Resend HTTP API i prod); Zod på
  alla API-gränser.
- **Designtokens**: SVART yta + turkos signaturaccent (`holo.cyan` = `#2dd4bf`), allt via tokens i
  `tailwind.config.ts` — undvik hårdkodade hex/`*-blue-*`. ⛔ `surface-overlay` är en interaktiv FYLLNING,
  inte en bakgrund, och ska INTE sänkas till svart. Sidans vågräta luft = 10px på mobil (`px-2.5 sm:px-6`)
  och delas av ALLT som möter kanten. Detaljer: `.claude/rules/ui-shell.md`.

## Regelverk per delsystem (`.claude/rules/`, laddas automatiskt via `paths:`)
| Fil | Hårdaste regeln |
|---|---|
| `scraping-restock.md` | Shopifys `available` ≠ köpbar; `discontinued` är INGEN lagersignal; frånvaro ur feeden kollas, tolkas inte |
| `discord-restock.md` | Lanen är GRATIS på villkor — når aldrig DB:n; egen cache-nyckel; domen tas på ANNONSEN, men en känd rutt övertrumfar vakterna. Feedpriset är en AVLÄSNING, inte en prislista ⇒ "nytt lägre pris", aldrig "lägstapris" |
| `matching-import.md` | `OTHER` var det enda som höll skräpet ute — härda vakterna FÖRE en vidgning; mät mot två facit |
| `catalog-curation.md` | Herrelösa URL:er räknas över HELA gruppen; denylist FÖRE apply; identiteten måste överleva normaliseringen |
| `cm-pricing.md` | Singlar = CM engelska NM-"From" RAKT AV; guiden är INTE CM:s From |
| `base-printings.md` | Tryckningen är identitet, inte en prisnivå; `variantLabel` obligatoriskt i vakterna |
| `jp-sets.md` | JP-set kommer från CM:s expansioner; namnuppslag MÅSTE filtrera på `language` |
| `scanner.md` | Numret är identiteten; LÄS `docs/SCANNER-STATUS.md` före ändringar |
| `grading.md` | `maxOutputTokens` är taket för TÄNKANDE + SVAR på Gemini 3; prompt bor i contract.ts |
| `auth-accounts.md` | En cookie som JS skriver har inte den livslängd du anger (WebKit kapar till 7 dygn) |
| `billing-entitlements.md` | Stripe skriver ALDRIG `planTier`; glöms grenen i `proUserWhere()` får kunden Pro i UI:t men INGA larm |
| `alerts-setwatch.md` | Regeln utvärderas vid LARMTILLFÄLLET, i BÅDA vägarna |
| `marketplace-tradera.md` | Sålt är en EGEN serie, ersätter aldrig annonskurvan; ingen `fillForward`; graderat är en EGEN vara — domen tas på annonsen, aldrig på kategorin |
| `catalog-browse.md` | Ofiltrerad katalog personaliseras ALDRIG; bygg ingen inlärd rankning |
| `collection-portfolio.md` | Poster (lots), aldrig ett snitt i databasen; TRE set-tal och de blandas aldrig |
| `ui-shell.md` | Porträttlås; bredd ensam ≠ desktop; min-height måste dra av spacer + safe-area |
| `admin-ops.md` | Tre utfall, aldrig två: kostnadsförd / gratis / OMÄTT |
| `legal-copy.md` | Ångerrätten är den PROPORTIONELLA modellen — villkor och checkout-samtycke är EN mekanism |
| `news-events.md` | Flödet är en fil på volymen, aldrig en tabell; en lane per producent; artikeltext återges aldrig |
| `community-v2.md` | Grindat tills ägaren testat (admin / `FoilioApp/`-UA / `COMMUNITY_V2_PUBLIC`); chatten pollar ALDRIG Neon; Foilio är aldrig part i en affär |

## Kommandon & lokala konton
```bash
npm install                     # --legacy-peer-deps vid peer-konflikt
```
Postgres kör redan som Windows-tjänst (`postgresql-x64-18`) — ingen Docker. Seed-konton:
admin@pokefinds.se (SUPERADMIN) och demo@pokefinds.se (USER), lösenord från
`SEED_ADMIN_PASSWORD`/`SEED_DEMO_PASSWORD` — utelämnas de slumpar seeden fram dem och skriver ut dem
(E2E:s inloggningstest läser samma variabel och hoppas över om den saknas). Prod-lösenorden är ROTERADE.

## Regler
- All copy på svenska, premium men lekfull ton; mörkt tema som standard
- Inga hårdkodade hemligheter; inga fabricerade priser/data — bara verifierade källor
- GDPR: dataminimering, export och radering måste alltid fungera
