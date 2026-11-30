---
paths:
  - "src/services/scanner/**"
  - "src/app/**/skanna/**"
  - "src/lib/art-fingerprint*"
  - "src/lib/camera-controls*"
  - "src/hooks/use-camera-controls*"
  - "src/lib/scan-alternatives*"
  - "scripts/art-audit/**"
  - "scripts/scanner-*"
  - "scripts/build-art-fingerprints*"
---

# Skannern — bildmatchning, kandidater, kamera, lägen, kvot (flyttad verbatim från CLAUDE.md 2026-08-12)

- **GÄSTSKANNING (2026-08-29)**: `/skanna` ligger i `(scan)`, INTE `(app)` — flytta den aldrig tillbaka,
  (app)-layouten redirectar utloggade på servern. Vem som skannar avgörs av `resolveScanActor()`
  (`lib/scan-actor.ts`): inloggad (färsk via requireEntitledUser) ELLER gäst på enhets-id. Gäst = 10
  livstid (`GUEST_SCAN_LIMIT`), aldrig `precise`, aldrig intro, inget ScannerJob (jobId null ⇒ ingen
  återkoppling/bekräftelse — samlingen kräver konto och skickar gästen till /registrera). Kontokvoten
  = max(konto, enhet) per månad (`mergedMonthUsed`). ⛔ Alla skanner-anrop i sidan går via `scanFetch`
  (bär `x-foilio-device`); ett bart `fetch("/api/scanner/…")` bryter gästvägen tyst — testet vaktar.

- **OMTRYCKEN UTANFÖR INDEXET ÄR VAL, INTE TRÄFFAR (ägarbeslut 2026-10-23)**: Cardmarket-only-kort och Prize Pack
  hålls utanför bildindexet (de hade stulit träffar från originalet), men de ska gå att VÄLJA. I `matchCards`:
  namnsyskonen sorteras tvilling → SAMMA SIFFROR i numret som vinnaren → konstlikhet (kopiorna saknar avtryck och
  hamnade annars sist, under taket), och ett kort UTAN avtryck (`artPairSimilarity` null) med samma namn + siffror
  får `sameArt` — annars försvann det ur raden så snart en språktvilling fanns (`pickSameArtRail`).
  ⛔ Unika cm-kort (Ancient Mew) indexeras via `Card.scannerInclude` (veckosteg, `--apply`)
  (`scripts/build-scanner-unique-cards.ts`: normaliserat namn utan vanligt syskon, aldrig WCD, konst < 0,9 mot
  indexet — namnet ensamt släppte igenom 485 omtryck med annan stavning, "Pokegear"/"Pokégear").

- **ONE PIECE I SKANNERN = EN SPAK, `SCANNER_ONE_PIECE=1` (byggt 2026-11-13, AV tills ägaren slår på)**:
  `SCANNER_GAMES` (`lib/scanner-exclusion.ts`) styr engine-sync (vilka kort motorn lär sig), appens konstindex
  och vilka kort en skanning får svara med — av = Pokémon igen direkt, även om motorn redan har korten.
  One Piece hittas på BILDEN; text-källorna (OCR-namn/nummer) och telefonens nummerregel
  (`applyLocalNumber`) är Pokémon-only, för "OP08-007" har setets siffror först. Syskonen hämtas i VINNARENS
  spel — samma nummer i flera tryckningar är regel där (6 718 kort, 3 018 nummer), så valraden är hur man
  väljer rätt kopia. MÄTT offline före påslag (motorns recept, 220 frågor = officiella JP-bilden förvanskad,
  527 referenser inkl. alternativ konst): rätt kort 100 % mild / 99,1 % hård; referensernas "SAMPLE"-stämpel
  kostar ingenting (samma tal med bandet maskat ⇒ maska inte). RIKTIGA FOTON (2026-11-13, 260 Tradera-säljarfoton
  från 89 säljare mot 2 200 referenser, motorns steg A + B): rätt kort 97,3 %; säkra svar (≥ 25 inliers) 90,8 % av
  fotona och 99,6 % rätt — resten går till valsteget. ⛔ Mät ALDRIG med kvotprov per kort: One Piece-korten delar
  ram och textruta, och utan motorns "distinkt mot ett ANNAT kort" gav fel kort 300+ inliers. ~1 av 4 foton var
  JAPANSKA kort (samma konst) — skannern svarar då det engelska kortet; katalogen har inga japanska. Läs
  rättelsefrekvensen per spel efter påslag. Kostnad: +6 718 kort ≈ +13 % av motorns index (~35 MB RAM,
  ~0,55 GB volym) ≈ 5 kr/mån. Första påfyllningen tar 3 nätter (engine-sync `MAX_PER_RUN` 3 000).

- **SKANNERNS NYA UTSEENDE BYGGS STEGVIS BAKOM `SCANNER_V2` (ägarbeslut 2026-11-28, "ok lets build it")**: designen
  är vald på canvasen (memory `project_app_redesign_flow_2026_11_26`) och byggs i tre steg, synlig BARA för admin
  tills `FEATURE_SCANNER_V2_PUBLIC=1` (`lib/feature-preview.ts`; flaggan följer med kvotsvaret som `quota.v2`, ingen
  egen hämtning). **Steg 1 (LIVE för admin)** — `src/components/features/scanner-v2.tsx`: `ScanHitMoments` (den
  fångade bilden läggs över ramen, tonas ned under en turkos bock med värde + namn, flyger till högen; "Träff" med
  glans från 100 kr; osäker träff = grå, ingen bock) och `ScanSessionPanel` (högen av de tre senaste, senaste radens
  text, "N kort · summa · Granska") i stället för `ScanStrip`. Samma i Auto och vid manuellt tryck.
  ⛔ Ett kort syns i panelen först när det LANDAT (`landedIds`, `scanVisibleInPanel`) — bokföringen ägs av
  `ScanHitMoments`, som låter allt utan animation (återställd bricka, bulk utan ram, reducerad rörelse) landa direkt.
  ⛔ Ingen räknarbricka på högen (ägaren). ⛔ Nya panelen bär ÄNNU INTE gratiskontots rad/räknare (`ScanStrip` gör
  det) — den måste in före ett publikt påslag; admin saknar kvot. Pris i nya delarna = hela kronor från 100 kr
  (`scanPrice`). **Kvar**: steg 2 Flera kort (prislappar, dyrast kort lyfts, högen, "Hittade N kort"), steg 3 Granska
  i rutnät + sveprad för osäkra kort ("tryck på kortet", nästa direkt), sedan toppraden/ordlägena.
  **Steg 1b (samma dag, ägaren: "I still don't see the new design" — han öppnade skannern utan att skanna, och före
  första skanningen syntes inget nytt)**: HELA kameravyn ritas i nya layouten bakom flaggan — statusrad
  (`ScanStatusLine`; live-chippet under ramen flyttar dit), panelen alltid synlig ("Inga skanningar ännu"), lägena som
  ord (`ScanModeWords`: Auto · Ett kort · Flera kort; Auto/Ett kort = samma kameraläge med autoskannern på/av,
  `pickMode`), avtryckarrad galleri · slutare · inställningar; ficklampan i toppraden; lägen går att byta även med
  skanningar i brickan. Ramen får ytan MELLAN toppraden och bottendelen (höjden styr, bredden följer av 5:7) —
  captureFrame mäter den, så måtten är fria. Den gamla bottenstapeln ritas oförändrad bakom `!props.v2`.
  ⛔ Läxa: ett steg ska SYNAS direkt när ytan öppnas — annars ser ägaren "ingenting".
  **Steg 1c (samma dag, ägaren: "it looks like you have morphed the old design with the new design… doesn't look or
  work the same as the prototypes")**: kameravyn ritas HELT av `ScannerV2Chrome`
  (`src/components/features/scanner-v2-chrome.tsx`) — toppraden ✕ · "Till <pärm> ▾" · ficklampa, kvotraden, ram med
  BARA hörn (grå i Auto tills hela kortet syns, blinkar när bilden tas), zoompill, status, panel, ordlägen, galleri ·
  slutare (ring som fylls när Auto trycker av) · inställningar; arken Standardval (skick som ordflikar + Bildtips) och
  pärmväljaren i appens `BottomSheet`. ⛔ Gamla och nya layoutens delar ritas ALDRIG tillsammans: skannersidan skickar
  in ytan som `chrome` och gamla delar (titelraden, mjuka ramen, chippet, zoomraden, helskärmsblixten, bottenstapeln)
  står bakom `!props.v2` — vaktat i `scanner-v2.test.ts`. `autoCaptureStep` returnerar `covered`/`fresh`/`still` för
  ytan (hörnfärg, ring, statusrad), sidan sätter `autoView` bara vid ändring. Guidens puls-bubbla finns inte i nya
  layouten (Bildtips ligger i Standardval) — avgör före publikt påslag.
  **Steg 1d (samma dag, ägarens fem punkter)**: (1) arken i nya skannern är `V2Sheet` — prototypens ark och TAKT
  (0,4 s, cubic-bezier(.22,1,.36,1), alltid monterat så det också glider NED), inte appens `BottomSheet` (0,28 s);
  (2) prototypens färger står som exakta värden i v2-komponenterna (panelens glas rgba(20,20,23,.72), text #d4d4d8,
  bockens #04201c) + egna mjukare skuggor över kamerabilden (de gamla ritas bara utan flaggan); (3) `ScanModeWords` =
  LIKA BREDA spalter så mittordet står rakt över slutaren (Pro-märket hänger utanför ordet); (4) ⛔ **AUTO ÄR ALDRIG
  FÖRVALT** — skannern öppnas alltid i "Ett kort", valet minns inte (lagringsnyckeln `foilio:scan-auto:v1` är borta,
  gäller båda layouterna); (5) **kameran öppnas om när appen kommer tillbaka från bakgrunden**
  (`visibilitychange`, bara i kameravyn): iOS avbryter kameran när telefonen låses, strömmen ser levande ut men videon
  får fel mått ⇒ svarta fält över ~90 % av skärmen. `resumeCamera` räcker inte där (spåret är inte "ended").
  Lokalt prov utan kamera: en tillfällig sida som matar komponenterna med låtsasskanningar (`work/autoscan/v2-shots.mjs`
  tar bilderna) — checka aldrig in provsidan.

- **AUTO-FÅNGSTENS AVTRYCKARE = "KORTET LIGGER STILLA", INTE "POLLEN ÄR SÄKER" (2026-11-28, ägaren: auto-skanningen
  hittar inte korten, varken i kortmataren eller i handen)**: avtryckaren krävde att live-pollen (`/identify-art`)
  var "säker" tre pollar i rad. MÄTT (600 riktiga fångster uppspelade genom `identifyCardArt`): säker på **13 %** av
  rutorna, pollens etta = slutsvaret i 51 % — och farten var inte felet (drift samma dag: 48 ms server, en poll per
  ~210 ms). Nu avgör `src/lib/auto-capture.ts` (ren, testad) LOKALT, utan nätanrop: (1) stilla = rutornas
  konstavtryck korrelerar ≥ `AUTO_STILL_MIN` 0,92 tre rutor i rad (`AUTO_TICK_MS` 120), (2) skarp
  (`SHARP_AUTO_MIN`), (3) ny scen = korrelation < `AUTO_REARM_MAX` 0,80 mot senast fångade ruta, en enda ruta räcker.
  Trösklarna är satta på ScannerJob-data: rutor ur samma fångst p05 0,942 / median 0,994; två olika kort i rad
  median 0,416 / p95 0,797 / p99 0,885. Nätpollen finns kvar BARA för chippet (kortets namn).
  ⛔ Träffsäkerheten är densamma som ett manuellt tryck: kortet avgörs av `/identify` (motorn), aldrig av pollen.
  ⛔ Ingen närvarogrind finns att få: pollens poäng och hörndetektorn skiljer inte "kort" från "inget kort" (mätt:
  poäng ≥ 0,55 för 96 % / 76 %, hörn 66 % / 37 %). En stadig vy utan kort ger en "ingen träff"-rad; bromsen
  (`AUTO_MISS_BACKOFF_MS`: andra auto-missen i rad 1,5 s, sedan 3 s, 6 s; en träff nollar) håller det nere.
  ⛔ Högst `AUTO_MAX_PENDING` (2) skanningar får vänta på svar — motorn tar ett kort i taget och den snabba vägen ger
  upp efter 4 s (då svarar konstavtrycket ensamt, sämre). ⛔ Ett manuellt tryck bokför också scenen som fångad
  (`autoCaptureFired` i `capture`), och slutarknappen anropar `manualCapture` — `onClick={capture}` hade skickat
  klickhändelsen som auto-markör. ⚠️ KÄND AVVÄGNING: samma kort kan fångas två gånger om kameran flyttas märkbart och
  blir stilla igen över det (två LIKA kort i rad i en kortmatare måste gå igenom, och avtrycken kan inte skilja
  "samma kort, ny vinkel" från "annat kort" — mätt: max över varianterna 0,897 median för samma, p90 0,860 för olika).
  ⏭ MÄT: `[scan-timing] … trig=auto(<stillhet>)|man hit=` i deploy-loggen + `recall.auto` på raden — andel auto,
  miss-andel auto mot manuellt, och fördelningen av stillhetsvärdet (rutorna i mätningen låg 16 ms isär, avtryckaren
  jämför med 120 ms: en ostadig hand kan ligga lägre ⇒ sänk då `AUTO_STILL_MIN`, aldrig under ~0,89 = p99 för ett byte).
  **+ SAMMA DAG, EFTER ÄGARENS TEST ("funkar väldigt bra, men tar ibland bilden för tidigt — bara en bit av kortet
  syns — och vill ha en Auto-knapp som bulk-lägets")**: (a) **AUTOSKANNERN ÄR ETT VAL, AV SOM STANDARD** — knappen
  "Autoskanner" (`ModeChip`, blixt) i lägesraden, minns per enhet (`foilio:scan-auto:v1`), syns även med skanningar i
  brickan (så den går att slå av mitt i ett pass; bulk/streckkod byts som förut bara med tom bricka). ⛔ Slå aldrig på
  den för alla igen utan mätning: under de 75 min den var på för alla fick en vanlig användare 13 auto-fångster på
  46 s varav 9 utan kort. (b) **HELA KORTET I RAMEN** (`frameCoverage`/`cardFillsFrame`): medelskillnaden mellan
  grannceller i avtrycket, över hela rutnätet (`AUTO_ROUGH_MIN` 16) och i den tommaste kantremsan (`AUTO_EDGE_MIN` 10).
  Fotona (`.spike/auto-1128/`, kortmataren = vit låda, kortet skjuts in nedifrån): kort halvvägs in, en hand framför
  linsen, tom låda — alla tre faller, testets tio hela kort går; av 6 866 fångster där motorn var säker faller 1,2 %
  (tas med knappen). Riktiga rutor som fixtur: `tests/unit/fixtures/auto-capture-frames.json`.
  ⚠️ Regeln är satt på TRE halva kort — den andra användarens nio "inget kort"-fångster (handhållet, inga foton:
  ingen admin, inget samtycke) hade passerat den. Skannerfoton hämtas med `railway run npx tsx
  work/autoscan/pull-auto-photos.ts` (globala `railway` 5.75 i PowerShell är inloggad och länkad).

- **AUTO-FÅNGSTENS FART (2026-11-28, ägaren: snabb nog för en kortmatare, utan att tappa träffsäkerhet)**:
  MÄTT FÖRE: `/identify-art` p50 ~360 ms (p90 ofta 1,8 s — den köade bakom skanningens sökning på samma tråd),
  `/identify` total ~3 s varav `match` ~1,9 s; klientens klocka (350 ms) hoppade över varannan tick medan svaret
  var ute ⇒ verklig takt 700 ms ⇒ ~3 s till auto-fångst. Tre ändringar, ingen rör beviskravet:
  (1) **SIMD-kärnan** (`art-kernel.wat` → `art-kernel.generated.ts`, `searchKernel` i art-index.ts): samma
  heltalsskalärprodukter 16 byte i taget, poäng + topplista i samma JS-aritmetik. Mätt mot prod-indexet
  (43 070 kort, `scripts/art-kernel-verify.ts`): 0 av 80 svar avviker, poll 281 → 18 ms, skanning 1 108 → 72 ms.
  ⛔ Indexet LIGGER i kärnans minne (vyer) — väx aldrig minnet efter laddning. ⛔ Ändrad .wat ⇒
  `node scripts/build-art-kernel.mjs` (testet `art-index-kernel.test.ts` fäller annars). `ART_INDEX_KERNEL=0`
  eller ett fel i kärnan ⇒ JS-loopen (`searchOne`), samma svar. (2) **Pollen går en i taget** och nästa startar
  när svaret kommit, golv `LIVE_POLL_MS` 150. (3) Pollen läser inte längre planen ur databasen
  (`resolveScanActorKey`), taket 600/min; `/identify` 120/min (ett 429 läses av klienten som "kvoten slut").
  De extra rutorna kodar ingen JPEG. ⛔ Beviskravet "5 pollar i rad + trust-regeln" är ERSATT samma dag av
  stillhetsavtryckaren ovan (pollen var säker på 13 % av rutorna). MÄTT i drift efter ägarens test: pollens
  server-p50 48 ms, takt ~210 ms. ⏭ Motorn (~0,7 s/kort, ett kort i taget) är nästa spak för TAKTEN i en kortmatare.

Innehållet nedan är flyttat oförändrat. Ändra reglerna HÄR — CLAUDE.md pekar hit.

- **SKANNERN IDENTIFIERAR PÅ UTSEENDE, INTE PÅ TEXT (2026-07-29)**: samlarnumret trycks ~2 mm högt. På en fysisk
  kortbild går det att läsa; i en skärmfotografering eller ett suddigt foto FINNS informationen inte i bilden, och då
  kan ingen modell och ingen upplösning laga det — mätt i produktion svarade Haiku med kortets HP ("110", tryckt stort
  uppe till höger) och sedan med ett påhittat "172/167". `Card.artFingerprint` (264 byte = 8×11 celler × RGB, int8,
  `src/lib/art-fingerprint.ts`) matchar kortets FÄRGLAYOUT mot hela katalogen i stället.
  **MÄTT** (`scripts/art-audit/`, hela katalogen som referens = 20 431 bilder, 300 frågor försämrade som
  skärmfotograferingar): topp-15 **99,7 % mild / 96,0 % hård** försämring, topp-1 93,3 % / 86,0 %.
  ⛔ **FINARE RUTNÄT ÄR SÄMRE** — 24×33 (2 376 dim) ger 98,3 % mot 8×11:s 99,7 %, för självlikheten efter försämring
  faller 0,918 → 0,764: fin detalj överlever inte en dålig bild och bidrar med brus. Det är också skälet att INGET
  neuralt nät valdes (CLIP/DINOv2): deras styrka är finkorniga särdrag, och vi har MÄTT att finkorniga särdrag inte
  hjälper här. Höj inte rutnätet utan att köra om revisionen.
  **KOSTNADSFORMEN (ägarkrav: ingen stor Neon/Railway-träff)**: klienten räknar avtrycket i canvas och skickar **264
  byte UPP** — den laddar aldrig ner indexet (5,4 MB per besökare hade varit Railway-egress). Sökningen är en linjär
  genomgång i processminnet (`src/services/scanner/art-index.ts`), indexet hålls som **int8 (5,4 MB), inte float32
  (21,6 MB)** eftersom minne är ~92 % av Railway-notan, och det laddas **LATT vid första skanningen** — aldrig på
  toppnivå eller på timer, så Neons scale-to-zero bevaras. En delad in-flight-promise hindrar att två samtidiga
  skanningar läser 5,4 MB var vid kallstart. Per skanning går Neon-arbetet NER: bilden ger kort-id, så vi hämtar ~15
  rader på PRIMÄRNYCKEL i stället för ännu en genomsökning. Ingen pgvector — ett ANN-index sparar CPU vi inte saknar
  och kostar minne vi betalar för.
  ⛔ **EN ENDA implementation av avtrycket.** Servern läser 3 kanaler (sharp `.raw()`), klienten 4 (`getImageData`), och
  BÅDA anropar `fingerprintFromRgb`. All aritmetik inklusive nedskalningen (rent boxmedelvärde) ligger där: ett
  mellansteg med `resize()` hade smugit in bibliotekets omsamplingsfilter i nyckeln, och sharps lanczos är inte
  canvasens utjämning. Testet `art-fingerprint.test.ts` jämför 3- och 4-kanalsvägarna byte för byte — samma sorts vakt
  som `Card.numberSortKey` mot `cardNumberSortKey()`.
  **EN SÄKER BILDTRÄFF SLÅR MODELLENS NAMN — OCH MARGINALEN, INTE POÄNGEN, AVGÖR VAD "SÄKER" ÄR (2026-07-30)**:
  modellens NAMN är opålitligt på skärmfotograferingar. Samma kort, samma ram, fyra skanningar: "Pelipper", "Pawmot",
  "Falinks", "Palafin ex" — det sista med konfidens 0,85. Ett hallucinerat namn får full namnlikhet (1,0) mot SINA kort
  medan rätt kort får ~0 på namn, så texten vann alltid. MÄTT över 250 kort (hård försämring + 3 % marginal) för träff 1:
  RÄTT (210 st) poäng median 0,873 / min 0,570 · marginal median 0,111 / p90 0,297 — FEL (40 st) poäng median 0,758 /
  **MAX 0,922** · marginal median 0,012 / **MAX 0,066**.
  ⛔ **POÄNGEN SKILJER INTE RÄTT FRÅN FEL** (fördelningarna överlappar: en felträff kan ha 0,92, en rätt träff 0,57).
  MARGINALEN till tvåan gör det. Regeln `poäng ≥ 0,70 OCH marginal ≥ 0,10` (`ART_TRUST_*`) gav **100 % precision** — 0 av
  40 felträffar slapp igenom — och täckte 117 av 210 rätta. Tröskeln har ~1,5× marginal till sämsta observerade felträff
  och är satt på FÖRDELNINGEN, inte på det produktionsfall som väckte frågan (Falinks TG07: 0,857, marginal 0,379).
  Bonusen (1,15) ligger ÖVER en ren namnträff (max 1,0) men UNDER namn+nummer (1,4–1,5): ett hallucinerat namn utan
  nummerstöd förlorar, men namn OCH nummer som pekar på samma kort vinner — där är texten bevisad, inte gissad.
  Verifierat i tre riktningar: hallucinerat namn + säker bild → bilden vinner; hallucinerat namn + OSÄKER bild → namnet
  står kvar; namn+nummer på ett annat kort → texten vinner.
  **KORSVALIDERING — NAMNET DÄMPAS NÄR BILDEN INTE HÅLLER MED (2026-07-30)**: marginalregeln räddar bara de 56 % av
  rätta bildträffar som är BEVISAT säkra; de övriga 44 % har en äkta men smalare marginal och förlorade fortfarande mot
  ett hallucinerat namn. Håller modellens namn inte med om NÅGOT av bildens 15 bästa kort (Dice < `NAME_AGREE_MIN` 0,5)
  OCH bilden själv är stark (≥ `ART_STRONG`), skruvas namnvikten ner till `NAME_DISTRUST` (0,25). Två oberoende signaler
  som pekar isär betyder att en av dem är fel, och bilden är den mätta av de två. Namnet NOLLAS inte — namnträffar
  ligger kvar över orelaterade kort, för i ~7 % av fallen är det BILDEN som har fel.
  ⛔ **DÄMPNINGEN MÅSTE GÄLLA NUMRET OCKSÅ.** Namn och nummer kommer ur SAMMA modellsvar — är det ena påhittat är det
  andra lika misstänkt. MÄTT när bara namnet dämpades: det hallucinerade numret "041/193" matchade Paldean Tauros 41 i
  Paldea Evolved EXAKT (setet har 193 kort), fick full nummerbonus och vann över rätt kort. Ett påhittat tal träffar en
  riktig rad förr eller senare — katalogen har 20 563 kort.
  **FLERA VIDEORUTOR PER SLUTARTRYCK (`CAPTURE_FRAMES` 3)**: moiré, rörelseoskärpa och autofokus-sökning varierar PER
  RUTA, och avtrycket är gratis att räkna (ingen API-kostnad). Servern väljer den ruta som var mest AVGÖRANDE — störst
  marginal, `searchByFrames`. ⛔ Slå INTE ihop rutor med max-poäng per kort: det plockar den lyckligaste observationen
  per kort, trycker ihop fältet och förstör marginalen, som är hela vårt mått på tillförlitlighet. Bilden och närbilden
  till modellen tas från FÖRSTA rutan (den användaren såg); extra rutor skulle bara kosta uppladdning.
  **DIAGNOSTIK SPARAS FÖR ADMIN** (`ScannerJob.result`, ingen migration, inga extra rader): modellens svar, bildens
  topp-3 och det valda kortet — plus konstavtrycket (264 byte), ALDRIG bilden. Det är vad som gör det möjligt att mäta
  VERKLIG träffsäkerhet; alla siffror ovan är tak, byggda på frågor härledda ur samma filer som referenserna. Bara
  admin, av dataminimeringsskäl.
  ⛔ **BILDTRÄFFARNA MÅSTE LIGGA ÖVER NAMN-SYSKONEN i kandidatlistan** (skikt 2 mot 3): med ett hallucinerat namn är dess
  syskon en lista över FEL kort, och låg bildträffarna i "övrigt" försvann rätt kort ur listan helt.
  **BILDEN FÖRESLÅR, NUMRET AVGÖR**: `ART_WEIGHT` (0,3) är medvetet LÄGRE än nummerbonusen (0,4–0,5). Ett läst
  samlarnummer är ett exakt bevis, bildlikhet en gradering — väger bilden tyngre börjar den välja fel TRYCKNING (Base
  Unlimited/Shadowless/1st Edition har identisk konst och skiljs BARA av numret). Kandidaterna läggs dessutom TILL
  text-matchningen, de ersätter den aldrig: bildmatchningens verkliga träffsäkerhet är omätt (alla siffror kommer från
  frågor härledda ur samma filer som referenserna, dvs ett tak), så värsta fallet ska vara att bilden inte hjälper.
  ⛔ **AVTRYCKET ÄR EN VAKT SOM FAILAR TYST.** `numberSortKey` räknas av Postgres (GENERATED) just för att ingen import
  ska kunna glömma den; ett avtryck kräver bildavkodning och kan inte genereras i databasen. Det byggs av
  `scripts/build-art-fingerprints.ts`, som körs i `import-new-sets.yml` EFTER set-importen. Tas det steget bort blir
  nya kort osynliga för bildmatchningen utan att något felar. Ändras rutnätet krävs `FORCE=1` för hela katalogen —
  avtryck med fel längd hoppas över (aldrig jämförda), så följden är tysta bortfall, inte fel träffar.
  ⛔ **MARGINALEN RUNT KORTET ÄR DEN ENSKILT STÖRSTA FELKÄLLAN (fix 2026-07-30)**: avtrycket räknades först på det
  MARGINALFÖRSEDDA utsnittet (`CROP_PAD` 6 %), medan indexet är byggt på katalogbilder som är EXAKT kortet. Vid ett
  8×11-rutnät smittar ytterringen **34 av 88 celler**. MÄTT på Falinks TG07 (hård försämring): utan marginal plats 1
  och likhet 0,989 — med 6 % marginal UTANFÖR topp-15, bästa träff 0,547. Över hela katalogen föll topp-15 från 96 %
  till **15 %**. Revisionen rapporterade ändå 96 %, för dess simulerade felbeskärning skär IN i kortet i stället för
  att lägga bakgrund runt om; profilen `padded` + `PAD=`-övrestyrningen finns nu så samma miss inte kan upprepas.
  Avtrycket räknas därför på ramen UTAN marginal (`fx/fy/fw/fh` i `captureFrame`) — bilden till modellen behåller
  marginalen, så ett snett kort inte tappar numret.
  **OCH DET RÄCKER INTE ATT TA BORT DEN FASTA MARGINALEN**: känsligheten är brutal (topp-15 mot marginal: 0 % → 96 %,
  1 % → 94 %, 2 % → 84 %, 4 % → 49 %, 6 % → 15 %) och en handhållen fångst sitter inte inom 1–2 %. Klienten skickar
  därför ett **INSET-SVEP** (`FINGERPRINT_INSETS` = 0 / 3 / 6 / 9 %): samma fångst beskuren fyra gånger, och servern
  tar varje korts BÄSTA likhet (`searchByFingerprints`). MÄTT: topp-15 blir **93 % oavsett marginal** (mot 87/51/18 %
  vid 2/4/6 % med ett enda avtryck). ⛔ Slå ihop varianterna med MAX, aldrig medelvärde — bara EN beskärning är den
  rätta, så ett medelvärde drar ner rätt kort med brus från de felbeskurna. Kostnaden är ~1 kB upp och fyra sökningar
  à ~10 ms; `getImageData` körs EN gång och insetet appliceras i `fingerprintFromRgb` (delad kod, samma aritmetik som
  indexet).
  **132 kort har döda bild-URL:er** uppströms (mcd17/mcd18 + en promo, 404 på både hires och liten variant) → de får
  inget avtryck och matchas som förut på namn/nummer.
- **SKANNERN: NUMRET ÄR IDENTITETEN, OCH KANDIDATURVALET VAR ETT SLUMPURVAL (2026-07-29)**: "skannern gissar fel kort"
  lästes som ett modellproblem (Haiku), men modellen var bara halva kedjan. `matchCards` hämtade kandidater med ett `OR`
  över namn-tokens och `take: 50` UTAN `orderBy` — Postgres returnerar då de 50 rader planen råkar ge. MÄTT mot prod:
  18 938 av 20 563 kort (92 %) delar namn med minst ett annat kort, "charizard" ger 111 kandidatrader och "pikachu" 178
  → rätt kort låg utanför urvalet ungefär varannan gång, och VILKA 50 varierade mellan körningar. Dessutom jämfördes
  numret som `parseInt(card.number, 10)`, vilket ger `NaN` för VARJE bokstavsnumrerat kort ("TG10", "GG08", "SWSH034",
  "SV075") och tappar suffixet på "130a" — alltså exakt de tryckningar någon bryr sig om att skanna (Trainer Gallery,
  Shiny Vault, promos); vanliga commons skannar man inte. Numret jämförs nu som STRÄNG mot `Card.numberSortKey`
  (indexerad GENERATED-kolumn) via `parseGuessedNumber().sortKey`, och kandidater hämtas ur TRE unionade källor:
  nummer+namn, bara nummer (räddar felstavat namn), bara namn (räddar oläst nummer). Namn-tokens matchas AND-först med
  OR som reserv — "Iron Valiant ex" som OR drog in varenda Iron Hands i katalogen. Bokstavsnummer UTAN siffror hanteras
  också ("H", "ONE"): 31 kort är Unowns eget alfabet, och "O/115" lästes förut som kort 115 (totalen).
  **FACIT** = `scripts/scanner-match-audit.ts` (matar matchCards med kortets EGET namn+nummer, dvs en felfri simulerad
  OCR; läser bara, n=400/profil): topp-1 86,5 % → **100 %** (uniformt urval) och 91,0 % → **99,8 %** (kort vars namn
  delas av ≥5 andra). Utan läsbart nummer: 21 % / 8,5 % topp-1 — strukturellt otillgängligt, det finns ingen annan
  särskiljare när 92 % delar namn. ⛔ Följden: HELA skannerns träffsäkerhet hänger nu på att modellen läser
  SAMLARNUMRET rätt. En modelluppgradering ska mätas mot det, inte mot "känns bättre".
- **SKANNERBILDEN BESKÄRS TILL KORTRAMEN (2026-07-29)**: `captureFrame` skickade hela videorutan trots att overlayen ber
  användaren lägga kortet i en ram som täcker ~1/3 av ytan — två tredjedelar av de vision-tokens vi betalade för var
  skrivbord och hand, och kortet fick ~0,4 MP av bildbudgeten. Utsnittet MÄTS nu med `getBoundingClientRect()` på både
  video- och ram-elementet och räknas om genom `object-cover`-matten till källpixlar (+6 % marginal). ⛔ Räkna ALDRIG på
  overlayens `w-[68%]`/`mb-[14vh]` i stället — hårdkodade tal börjar tyst beskära fel dagen någon rör ramen, och ett fel
  utsnitt kapar numret, vilket är värre än ingen beskärning alls. Kortet får ~2,7× fler pixlar till SAMMA token-kostnad
  (utsnittet skalas till samma längsta sida, `CAPTURE_MAX`). ⛔ Haiku 4.5 tar emot max 1568 px längsta sida (~1,15 MP)
  och skalar ner allt däröver SERVER-SIDE — att höja `CAPTURE_MAX` ger alltså ingenting på Haiku. Vägen till fler pixlar
  på numret är beskärning eller en modell med högupplöst vision (Sonnet 5 / Opus 5: 2576 px, ~4784 bildtokens).
- **SKANNERKOSTNADEN ÄR VERIFIERAD MOT FAKTURA (2026-08-02)**: sedan Gemini slogs på (01:14 UTC) har **177 kort
  identifierats** — **68 gratis** (bilden avgjorde, noll API-anrop), **97 vision-anrop**, 12 utan diagnostik
  (icke-admin). De 97 anropen förbrukade 362 353 in- och 5 565 ut-tokens, och Googles konsol visade **0,82 kr**.
  Alltså **~0,0085 kr per vision-anrop** och **~0,0046 kr per identifierat kort** (bildvägen späder ut notan).
  Sätt det mot Pro: 49 kr/mån, och skäligt-bruk-taket 1 000 skanningar ⇒ värsta fallet ~8,5 kr om VARENDA
  skanning krävde vision. Marginalen är alltså bekväm, och ~40-50 % avgörs gratis av bilden i praktiken.
  ⛔ `scripts/scanner-telemetry.ts` PRICES-tabell är en uppskattning för att följa kostnaden MELLAN fakturor —
  **fakturan är facit.**
  ⛔ **UPPDATERAT 2026-08-29 — SKRIPTET HAR INGEN EGEN PRISLISTA LÄNGRE, OCH 0,20/0,80 VAR FEL.** Två
  tabeller (skriptets `gemini: 0,20/0,80` per LEVERANTÖR mot `ai-pricing.ts` `gemini-3.1-flash-lite:
  0,25/1,50` per MODELL) gav samma anrop två priser — 28,6 % isär mätt över hela ScannerJob-historiken.
  Skriptet läser nu `costMicroUsd` som alla andra. ⛔ Och den gamla "kalibreringen" reproducerade bara
  fakturan vid ~10,6 SEK/USD, vilket i praktiken är FALLBACK-kursen (`exchange-rate.ts`) — exakt fällan
  `.claude/rules/admin-ops.md` varnar för. ECB närmaste bankdag före fakturan (2026-07-31) var **9,5651**
  ⇒ fakturan är $0,0857, och 0,20/0,80 UNDERskattar den med 10,3 % medan listpriset ÖVERskattar med 15,4 %.
  ⛔ **Fakturan pinnar bara INPRISET** — utdelen är ~9,7 % av notan, så $0,80 och $1,50 går inte att skilja
  åt ur den. Med ut pinnat på listpris 1,50 är det fakturakonsistenta inpriset **$0,2136**, och det är
  talet i koden (residual ≈ 0). ⛔ **INTE 0,22** — det parade den övre änden av avvägningsbandet
  (0,2135 vid ut=1,50 · 0,2243 vid ut=0,80) med det HÖGRE utpriset, dvs dubbelräknade, och gav en
  konstlad residual på +2,7 %. ⚠️ **NÄMNAREN ÄR OFULLSTÄNDIG**: fakturadagen 2026-08-02 hade 247
  ScannerJob-rader varav 19 saknade diagnostik (icke-admin, inget `costModel` fanns före 08-14) — deras
  tokental är okänt men Google fakturerade dem. Det ärliga bandet är därför **~0,159–0,2136**, och
  0,2136 är den ÖVRE änden, vald enligt "hellre överskatta än underskatta". Stämmer en NY faktura inte:
  rätta tabellen, aldrig tvärtom — och dividera med den kurs `getRatesOre()` gav DEN dagen.
- **BULK-TAKET = 15, SATT PÅ MÄTNING (2026-08-02)**: bor på TRE ställen — `BULK_MAX_CARDS` i skanna/page.tsx
  (vad klienten skickar), `cells.max(N)` i `/api/scanner/identify-bulk` (vad servern accepterar) och
  `BULK_DETECTOR_MAX_CARDS` i lib/camera-controls.ts (vad zoom-rekommendationen klampas mot).
  12 → 20 → **15**. Måttet är andelen celler som BILDEN avgjorde utan att kosta ett vision-anrop, ur
  `ScannerJob`-telemetrin: **12 kort → 42/42/50 % · 15 kort → 47 % · 18 kort → 28 %** (och notan dubblas,
  $0,008 → $0,013). 15 ligger i samma band som 12; vid 18 kollapsar det. ⛔ Glider de tre talen isär blir felet
  TYST: ett för lågt Zod-tak avvisar HELA fångsten med 400 (inte bara överskottet), ett för lågt klient-tak kapar
  korten utan förklaring. `tests/unit/bulk-cap-sync.test.ts` vaktar att de är samma tal.
- **⛔ MODELLEN LÄSER ÄGARPREFIX FEL — OCH TEXTEN SLÅR DÅ BILDEN (MÄTT 2026-08-02)**: de nya seten (Ascended
  Heroes, Destined Rivals) är fulla av kort som heter "Larry's Komala", "Steven's Beldum", "Erika's Gloom",
  "Team Rocket's Murkrow". Modellen läser bara Pokémon-namnet, och det TRUNKERADE namnet matchar ett HELT ANNAT
  kort EXAKT — som då vinner över bildens träff:
  `"Komala" → Komala 185 (Unified Minds)` medan bilden sa Larry's Komala 175 · `"Beldum" → Beldum 59` mot
  Steven's Beldum 143 · `"Gloom" → Gloom 44` mot Erika's Gloom 2. **Bilden hade rätt i alla tre.** Värre: vinnaren
  delar då varken namn eller konst med rätt kort, så det föll ur alternativlistan och gick INTE att rätta.
  Lindring: `ScanCandidate.artRank` märker bildens `ART_ALWAYS_SHOWN`(3) bästa, och detaljvyn visar dem ALLTID.
  Det fabricerar ingen säkerhet — poäng och ordning är orörda, kortet går bara alltid att välja.
  ⏭️ KVAR (den egentliga fixen): låt namnmatchningen förstå ägarprefix, så "Komala" också krediterar
  "Larry's Komala". Det ändrar poängsättningen för HELA katalogen och måste mätas med
  `scripts/scanner-match-audit.ts` före ship — inte gissas.
- **NAMNSYSKON HAR GARANTERADE PLATSER I KANDIDATLISTAN (2026-08-02)**: `SIBLING_RESERVED`=4 i
  `matchCards`. Syskonen ligger i skikt 3, UNDER bildkandidaterna (skikt 2), och en bulk-cell kan ha upp till
  `ART_CANDIDATES` kort över `ART_STRONG` — då fyller skikt 2 hela taket och syskonen faller ur listan. Det är
  exakt det fall användaren måste kunna rätta: **samma konst, olika samlarnummer**. MÄTT I FÄLT: en bulk-fångst
  gav Raboot #27 där kortet var #37, omärkt som osäker och utan #37 bland alternativen. Reservationen ändrar inte
  ORDNINGEN, bara vilka som får plats. I detaljvyn visas dessutom **kort med SAMMA KONST alltid**, oavsett
  poängfönstret — förtroendebonusen (ART_TRUST 1,15) skjuter annars omtrycket långt utanför `ALT_SCORE_WINDOW`,
  vilket var precis vad som gjorde felmatchningen omöjlig att rätta. Flaggan `ScanCandidate.sameArt` sätts
  server-sida med `artPairSimilarity` mot **samma `SAME_ART_MIN` (0,9)** som omtryckssyskonens tie-break redan
  använder — kalibrerat mot verkliga fall: äkta omtryck **0,954–0,976**, olika konst **≤ 0,638**. Två tal på var
  sin sida om det gapet är samma beslut och får inte glida isär. ⛔ Beräknas BARA när bildmatchningen kördes
  (`artScores?.size`), annars hade en ren textskanning tvingat fram en lat inläsning av hela 5,4 MB-indexet.
  ⛔ **KONST, inte NAMN** (ägarbeslut 2026-08-02): namnregeln drog in varenda annan Raboot i katalogen och gjorde
  listan onödigt lång fast de flesta inte ser likadana ut. Regeln bor i `src/lib/scan-alternatives.ts` — ren och
  testad, för den avgör om en felmatchning går att RÄTTA och har felat i fält en gång. `MAX_ALTERNATIVES` 3 → 6.
  ⚠️ Server-reservationen går på NAMN medan visningen går på KONST: **var generös med vad som HÄMTAS, strikt med
  vad som VISAS.** Ett namnsyskon med annan konst är fortfarande en trolig rättelse (mätt: Falinks ur Astral
  Radiance TG matchad som Falinks ur Stellar Crown) och kostar inget att ha i listan när UI:t ändå filtrerar.
- **BULK VID 0,5× ÄR FÄLTVERIFIERAT PÅ 12 KORT (ägaren 2026-08-02)**: tolv kort i EN fångst, alla tolv rätt
  identifierade. Farhågan i `ZOOM_PRESET_MAX_CARDS` — att pixelbudgeten (~1/12 av bilden per kort) skulle fälla
  det — besannades INTE, och det är väntat efter bildmatchningen: avtrycket läser FÄRGLAYOUT, inte det ~2 mm höga
  samlarnumret. Det är numret som behöver pixlar, och bulkvägen avgörs av bilden. 1× och 2× är fortfarande omätta
  (copyn säger "ca"). Om 12 är ett tak eller bara det högsta någon provat går inte att veta utan att höja
  `BULK_MAX_CARDS` först — detektorns eget tak är 12.
- **⛔ KAMERANS LIVSCYKEL FÅR ALDRIG BERO PÅ ETT HOOK-OBJEKTS IDENTITET (2026-08-02)**: `useCameraControls`
  returnerade ett bart objektliteral → ny identitet varje rendering. `stopCamera` fick `[camera]` som beroende,
  och eftersom den anropas av `useEffect(() => () => stopCamera(), [stopCamera])` kördes den effekten om vid varje
  rendering — och dess CLEANUP river strömmen. `startCamera` startade om, anropade `attach()` → setState → ny
  rendering → loop. Kameran revs ner i samma andetag som den startades och gick aldrig live. Fixat i TVÅ lager:
  hooken memoiserar sitt returvärde, OCH skanner-sidan når `attach` via en REF så livscykeln inte kan bero på
  objektet alls. Memoiseringen ensam räcker INTE — identiteten byts ändå när `zoomPresets` fylls i efter första
  spåret, vilket hade rivit strömmen en gång till. Regeln generellt: en callback som en avmonterings-effekt
  beror på måste ha stabila beroenden, annars är dess cleanup en tyst rivning vid varje rendering.
- **SKANNING = OBEGRÄNSAD FÖR PRO, MED 3 000/MÅNAD SOM PUBLICERAT SKÄLIGT BRUK (ägarbeslut 2026-08-02, 1 000 → 2 000 2026-10-14 när motorn utan AI tog över, → 3 000 2026-10-24)**:
  fyra ytor måste säga SAMMA sak och de gör det nu: prissidan ("Obegränsad kortskanning (skäligt bruk)"),
  skannerns Pro-badge (`∞`), villkoren `Terms.s6FairUse` ("upp till 3 000 skanningar per kalendermånad, nollställs
  den 1:a") och koden `PREMIUM_FAIR_USE = 3000` i `src/services/scanner/index.ts`. Gratis = 30/månad, oförändrat.
  Kvoten räknar IDENTIFIERADE KORT och nollställs på UTC-månadsskiftet (`startOfMonthUtc`), inte på
  prenumerationens årsdag. ⛔ **Taket är nu ett AVTALSVILLKOR, inte bara en skyddsspärr.** Sänks det — i koden
  eller via `SCANNER_PREMIUM_MONTHLY_LIMIT` — blir villkorstexten falsk, och ett dolt tak under det publicerade är
  ett villkor kunden aldrig fått se. Ändra konstanten och villkorstexten tillsammans, eller ingen av dem.
  Env-variabeln finns kvar för nödlägen, inte för produktbeslut.
  Sidofix samma dag: `Grading.limitPremium` sa "Tillbaka i morgon" fast graderingskvoten är MÅNADSVIS
  (`startOfMonthUtc` i `src/services/grading/index.ts`) — en Pro-kund som slog i taket fick veta att det löste sig
  i morgon, och blockerades igen dagen därpå.
- ⛔ **EN MISSLYCKAD SKANNING RÄKNAS INTE (ägarbeslut 2026-10-21)**: bara en LEVERERAD träff tar kvot —
  `scanCountsAgainstQuota` i `src/lib/scan-outcome.ts`, samma `scanOutcome` som skannersidan ritar raden med.
  "Ingen träff" (konfidens < `MIN_MATCH_CONF`) och valsteget (oavgjort mellan olika kort) är gratis; förut
  räknade servern varje svar med minst en kandidat. Gäller konto + enhetens räknare (gäst). Vaktat av
  `tests/unit/scan-outcome.test.ts`. ⛔ En träff som användaren sedan RADERAR återbetalas INTE (ägarbeslut
  samma dag) — radering betyder inte alltid fel kort.
- **SKANNERN HAR TRE LÄGEN, OCH DE ÄR ETT `mode`-FÄLT (2026-08-02)**: `"single" | "bulk" | "barcode"` i
  `skanna/page.tsx`. ⛔ Inte tre booleaner: två flaggor har fyra tillstånd varav ett ("båda på") är meningslöst men
  fullt möjligt, och lägena tävlar om SAMMA videoruta, slutare och poll-loop. Live-pollen/låset körs BARA i
  `single` (låset är ett enkortsbegrepp), bulk pollar inte alls, och streckkodsläget kör sin egen detektor.
  **BULK ÄR PRO**: grinden sitter i `/api/scanner/identify-bulk` (`isPro`, aldrig `planTier` — RevenueCat nollar
  planTier vid EXPIRATION och har tystat ägarens egna funktioner förr). Knappen VISAS ändå för gratisanvändare, med
  hänglås + PRO-märke → `/priser`; en funktion man inte kan se säljer ingenting. Låset sätts först när kvoten
  laddats (`quota != null && !isPremium`) — att gissa låst medan den är okänd blinkade ett Pro-lås för betalande
  kunder vid varje öppning. Ett 403 städar cellerna och skickar till prissidan i stället för att visa nio fel.
  Kvoten var redan rätt: `identifyCellsArt` bokför en scan per SÄKER cell och osäkra celler bokförs av `/identify`,
  dvs 9 identifierade kort = 9 kvot.
- **SEALED SKANNAS PÅ STRECKKOD, INTE PÅ UTSEENDE (2026-08-02)**: en ask har ingen konstbild att matcha mot, men
  den bär tillverkarens GTIN — och vi har redan hela GTIN-infrastrukturen (~73 % täckning på riktiga offers,
  `src/lib/gtin.ts`). Koden ÄR identiteten: `/api/scanner/identify-gtin` slår upp på normaliserad GTIN-14, så en
  träff är exakt och kostar noll vision-anrop. `src/services/scanner/barcode.ts` avkodar via webbläsarens
  `BarcodeDetector` och normaliserar ALLTID genom `gtin.ts` (fel checksiffra → INGEN träff, aldrig en gissning).
  ⛔ **iOS/WebKit har ingen `BarcodeDetector`** → `barcodeSupported()` är false och läget döljs HELT. Skillnaden mot
  bulk är avsiktlig: bulk är låst av OSS och går att låsa upp, streckkod är omöjlig på enheten. Detektorn skapas EN
  gång per lägesbyte (Android initierar Play Services-modellen i konstruktorn), och en `seen`-mängd hindrar att
  samma ask läses om 2,5 ggr/s medan den ligger kvar framför linsen. Skicket sätts till SEALED — NEAR_MINT hade
  varit ett påstående om något vi inte kan se.
- **FICKLAMPA + ZOOM: RENDERA BARA DET ENHETEN FAKTISKT KAN (2026-08-02)**: `src/lib/camera-controls.ts` (ren
  logik, testbar) + `src/hooks/use-camera-controls.ts` (livscykel). Torch saknas på desktop, framkameror och HELA
  iOS; zoom-kapabilitetens intervall är enhetsspecifikt och står INTE i "x" (både faktor- och procentskala
  förekommer), och **0,5× är oftast ett ANNAT OBJEKTIV** — en egen enhet i `enumerateDevices()`, inte ett
  zoom-värde. Hooken returnerar därför bara NÅBARA förval; en 0,5×-knapp som inte gör något är sämre än ingen knapp.
  ⛔ Modulen rör ALDRIG strömmens livscykel: kräver ett förval en annan kamera svarar den `needs-stream-restart`
  med enhetens id och skanner-sidan öppnar om strömmen själv (`withDeviceId` släpper `facingMode` — exakt
  deviceId + facingMode kan motsäga varandra och ge OverconstrainedError). ⚠️ Korttalen per zoomnivå
  (`ZOOM_PRESET_MAX_CARDS`: 0,5× = 12, 1× = 6, 2× = 1) är HÄRLEDDA UR GEOMETRIN, inte mätta — copyn säger därför
  "ca". De är ett tak för vad som FÅR PLATS, inte ett löfte om vad som går att LÄSA.
- **SKANNERNS ALTERNATIVLISTA GALLRAS FÖR VISNING, ALDRIG FÖR MATCHNING (2026-08-02)**: `MAX_ALTERNATIVES`=3 och
  `ALT_SCORE_WINDOW`=0,2 mot TRÄFFENS poäng (inte listans topp — frågan är "kan skannern ha tagit fel på DET HÄR
  kortet?"). Listan var oavkortad, och eftersom 92 % av katalogen delar namn med minst ett annat kort radade en
  vanlig skanning upp tio kort och sköt ner prisutvecklingen under vikningen. Ett kort långt under träffen delade
  oftast bara ett namn-token och är ingen förväxlingsrisk — att visa det får användaren att tvivla på en träff som
  var rätt. Kandidaterna räknas fram precis som förut och `onChoose` kan fortfarande välja vilken som helst.
  Under alternativen ligger `ScanPriceHistory`: hämtar `/api/products/{slug}/detail` (samma CDN-cachade endpoint
  som produkt-overlayn) NÄR DETALJVYN ÖPPNAS, aldrig vid skanningen — en bulk-fångst hade annars dragit nio
  detaljhämtningar ingen tittar på. Grafen ritas bara med ≥2 punkter.

- **RECALL-MÄTNINGEN: ETT GRINDAT URVAL ÄR INGET MÅTT (2026-08-18)**: `result.recall = { art, shown }`
  skrivs för ALLA användare av `/api/scanner/identify` OCH (sedan 08-18) av `identifyCellsArt`. Bulk-raderna
  bär `src: "bulk"`, och taggen är inte bokföring utan en VAKT: en bulk-cell bokförs bara när
  `artConfidentFrom` redan sagt ja, så **bildens topp-1 är rätt svar per konstruktion**. Summeras de med
  enkelskanningarna går recall mot 100 % utan att skannern blivit bättre — urvalet är grindat på exakt det
  som mäts. `scripts/scanner-recall-live.ts` håller hinkarna isär; saknad `src` = enkelskanning (alla rader
  före 08-18). Bulkens KORRIGERINGAR är däremot ett eget, nytt mått: trust-regelns precision i FÄLT
  (offline 2026-07-30: 100 %, n=40).
  ⛔ **SKRIV ALDRIG `recall` FRÅN EN VÄG SOM INTE KÖRT BILDSÖKNINGEN** (streckkod, uppladdning). En tom
  `art`-lista räknas som "bilden missade" i stället för "bilden tillfrågades aldrig", dvs mätningen sjunker
  av rader som inte mäter något. Nyckeln ska då saknas HELT — vaktat i `scanner-quota.test.ts`.
  ⛔ **`jobId` MÅSTE TILLBAKA TILL KLIENTEN PÅ VARJE VÄG SOM BOKFÖR EN TRÄFF.** `reportScanFeedback` är
  gated på just `jobId`, så en väg som utelämnar det kastar användarens rättelse TYST. `/identify` öppnades
  08-15, `identify-gtin` glömdes och öppnades först 08-18 — mellan de datumen var varje vanlig användares
  streckkodsrättelse förlorad.
  ⚠️ **MÄT TÄCKNING PER DYGN EFTER DEPLOYEN, aldrig över ett fönster som spänner över den** — ett fönster
  som börjar på deploydagen blandar in rader från före koden och ser ut som ett pågående hål (hände
  2026-08-17: "103 av 400 saknar mätdata" var i själva verket rader från före 13:15 UTC; dygnet efter var
  täckningen 152/152).

- **BILD-FÖRST ÄR REDAN HALVVÄGS, OCH MÄTNINGEN VAR TRASIG (2026-08-29)**: `skipVision =
  artConfidentFrom(...) !== null` (`services/scanner/index.ts`) har hoppat över vision sedan
  2026-07-31 — MÄTT **31,6 % av alla enkelskanningar** (463 av 1 466). Frågan "kan vi kortsluta
  vision?" är alltså besvarad med JA i drift; det som återstår är hur mycket grinden kan VIDGAS.
  ⛔ **DE PUBLICERADE RECALL-TALEN BLANDADE TVÅ STRATA.** De art-avgjorda raderna körs med TOM OCR,
  så alla namn-/nummerpoäng blir 0 och ART_TRUST_BONUS gör bildens etta till svaret ⇒
  `shown[0] === art[0]` **per konstruktion** — samma fälla som `src: "bulk"`, men de bar ingen tagg.
  Rätt redovisning är två tal, ALDRIG ett:
  | | art-avgjord (n=142) | vision behövdes (n=507) |
  |---|---|---|
  | topp-1 | 100 % (per konstruktion) | **39,8 %** |
  | topp-3 | 100 % | **58,2 %** |
  | topp-15 | 100 % | **67,9 %** |
  ⚠️ **MEN "58 % är det ärliga talet" ÄR OCKSÅ FEL.** Domtäckningen skiljer sig systematiskt
  (art-avgjorda 30,7 %, vision 50,5 %), så art-stratumet är UNDERrepresenterat i facit.
  Populationsviktat: 58,9 / 71,3 / 77,9 %. 39,8/58,2 är stratumtalet för de SVÅRA fallen.
  Säg alltid vilket stratum ett tal gäller. Täckningstaket för ren bild-först med en N-korts meny =
  `andel_art + andel_vision × vision_toppN` ≈ **74,6 %** vid N=5 — var fjärde skanning skulle få ett
  ark utan rätt kort. `recall.src: "art"` skrivs sedan 2026-08-29; äldre rader skiljs på `costModel === null`.
- ⛔ **FACIT VAR ETT KNAPPTRYCK (2026-08-29)**: `addAll()` skickade en `confirmed` per kort i hela
  brickan efter ETT tryck. Mätt på `userChosen.at`: **533 av 649 domar (82,1 %)** låg i skurar om ≥5
  med ≤5 s mellanrum (median-glapp 161 ms). Över ALLA strata: **83,4 % av allt facit**.
  ⛔ **RÄTTELSE AV EN FÖRSTA SLUTSATS, OCH DEN ÄR SJÄLV EN STRATUM-BLANDNING.** Det första talet var
  "26 procentenheters gap i topp-1 mellan skur och icke-skur". Det var räknat över alla strata, och de
  art-avgjorda raderna (100 % per konstruktion) ligger tätare utanför skurarna — gapet var alltså till
  största delen stratumet, inte uppmärksamheten. INOM vision-stratumet: aktivt val (n=50) topp-1
  46,0 % / topp-3 60,0 % mot masstryck (n=454) 39,4 % / 57,9 % — **6,6 respektive 2,1 procentenheter**.
  Skälet att hålla dem isär är alltså inte att recallen skiljer sig mycket, utan att en masskonfirmation
  är ett UTEBLIVET klick: den kan aldrig bli en korrigering (0 av 454 mot 2 av 50).
  `via: "pick" | "bulk" | "auto"` skrivs nu vid varje anropsställe.
  ⛔ **KORRIGERINGAR MISLABELADES**: `chooseCandidate` jämför `cardId`, men rättningsraden expanderar
  VARIANTER som delar `cardId` ⇒ ett byte ordinarie → reverse holo skrevs som "confirmed". I 378 av
  649 domar (58,2 %) hade raden ett kort men flera varianter. ⛔ Ett variantbyte får ändå INTE bli en
  `corrected`: samma `cardId` ⇒ samma artRank som en bekräftelse, dvs en TREDJE kontaminering av
  korrigeringshinken. Det bokförs som `variantChanged`, en egen signal.
  ⛔ **NEGATIVA DOMAR SKA IN**: `kind` är nu fyra värden — `corrected` / `rejected` (raderad skanning)
  / `searched` (gick till manuell sökning) / `confirmed`. De två negativa kastades tyst, och de är
  anrikade med precis de svåra fall bekräftelserna saknar (54 % av mätraderna hade ingen dom alls).
  Styrkeordningen bor i `src/lib/scan-verdict.ts` och är testad: en svagare dom får aldrig skriva över
  en starkare, annars nollar nästa masstryck en rättelse.
- **VALSTEGET (`status: "choose"`, 2026-08-29) VÄNDER BESLUTET FRÅN 07-30**: låg flera OLIKA kort
  praktiskt taget lika (`isAmbiguous`) visades förut ändå TOPPEN med ett gult "?". Det var ett val
  mellan GISSNING och INGENTING — en LISTA var aldrig på bordet. Nu: ingen förvald träff, korten
  inline i granskningsraden (aldrig bakom miniatyrbilden), och "Lägg till alla" blockeras tills valet
  är gjort. ⛔ Att hoppa över de osäkra i masstillägget hade tappat precis de kort vi var minst säkra
  på, utan att användaren märkte det. ⚠️ Hur ofta läget fyrar är ÄNNU OMÄTT — `ambiguous` styrde "?"
  i en månad utan att bokföras; den skrivs nu som `recall.amb`. Läs frekvensen innan `MATCH_MARGIN_MIN` rörs.
- **FÅNGSTKVALITET ÄR DEN ENDA FELKÄLLAN I DATAN MED EN MEKANISM (2026-08-29)**: revisionen av 163
  missar hittade ingen KATALOGorsak — gamla WotC-ramar faller ut MINST (12,6 %, bäst av alla eror),
  fullart/IR minst av alla raritetsklasser (12,5–15,4 %), 0 saknade/felaktiga avtryck
  (20 563/20 563), ingen attraktor-bugg, och det är INTE "rätt konst fel tryckning" (likheten till
  det valda kortet låg på SLUMPBASLINJE, median 0,624 mot 0,610). Det som föll ut var TAKTEN:
  **< 1,5 s mellan skanningar → 34,1 % miss mot 15,3 % vid > 60 s**, monotont och inom BÅDA de tunga
  användarna; 2 av 24 användare bar 130 av 163 missar över 6 dygn och ALLA kortkategorier.
  ⛔ **ETT STÖRRE K RÄDDAR INGENTING** — rang 6–15 rymmer 3,9 % av raderna. Informationen fanns inte
  i fångsten. `src/lib/frame-sharpness.ts` mäter normaliserad medelgradient ur SAMMA pixelläsning som
  avtrycket (ingen ny `getImageData`) och grindar **bara auto-slutaren**.
  ⛔ **ALDRIG ETT MANUELLT SLUTARTRYCK** — en kamera som vägrar fotografera är trasig, inte försiktig.
  ⚠️ `SHARP_AUTO_MIN` är OKALIBRERAD; talet bokförs som `recall.sharp` just för att kunna sättas på en
  fördelning i stället för på dagens gissning.
- ⛔ **KOSTNADEN ÄR INTE SKÄLET ATT GÅ BILD-FÖRST** (mätt 2026-08-29, fönster 14,3 dygn):
  gemini-3.1-flash-lite, 1 130 anrop, ~20–25 kr/mån. Att ta bort vision HELT sparar hela den summan;
  en bredare trust-grind ~7 kr/mån. Motiven är LATENS (40 ms mot 1–2 s), oberoende av Google i den
  användarsynliga vägen och huvudrum vid skala (~209 kr/mån först vid 1 000 skanningar/dygn).
  ⚠️ `SCANNER_MODEL_PRECISE` hade ALDRIG kört (0 rader i hela tabellen) — defaulten är flyttad
  3.5 → 3.6 (strikt dominerad), men det är en defaultändring, inte en besparing.

## Status och modellval (flyttat ur CLAUDE.md 2026-08-15)
- **SKANNERN: LÄS `docs/SCANNER-STATUS.md` FÖRE NÄSTA ÄNDRING (2026-07-30)**: lägesbilden med alla mätvärden,
  vad som är BEVISAT och vad som är MOTBEVISAT (finare rutnät = sämre, viktat konstfönster = sämre, neuralt nät =
  onödigt), plus de 26 riktiga skanningarnas utfall. Kortversion: helbildskort fungerar (4/4), klassiskt ramade kort
  fungerar INTE på skärmfoto (0/6) eftersom samlarnumret är ~3 px i en produktbild på skärm och färglayouten mättas
  inom en färgfamilj. **Modellen HITTAR PÅ nummer** — 16 av 26 var syntaktiskt giltiga och nästan inget korrekt, så
  `numberLegible` (ja/nej-fråga i verktyget) infördes 07-30 och är ÄNNU OMÄTT: mät med `scripts/scanner-telemetry.ts`.
  ⛔ Nästa riktiga mätning kräver FYSISKA kort — `scripts/art-audit/` kan inte modellera "en annan rendering av samma
  kort", vilket är precis det som fäller färgbaserad matchning.
- **Skanner-modellen: MINDRE BRÅDSKANDE efter bildmatchningen (2026-07-29)**: Haiku 4.5 behövs nu bara för att läsa
  samlarnumret när det ÄR läsbart (för att välja tryckning), inte för att identifiera kortet. Kostnad/scan om det ändå
  ska bytas: Haiku 4.5 $0,0023 (+närbild ≈ $0,0029) · Sonnet 5 @1280px $0,0069 (intro $0,0046 t.o.m. 2026-08-31) ·
  Sonnet 5 @2576px högupplöst $0,016 · Opus 5 @2576px $0,027. Per Pro-användare vid kvottaket 100 scans/mån: $0,23 /
  $0,69 / $1,63 / $2,72 mot 49 kr (~$4,60) i intäkt. Gratis (30 scans, noll intäkt): $0,07 / $0,21 / $0,49 / $0,82.
  ⛔ Byter man modell: `max_tokens` är 256 i `claude-vision.ts`, och på Sonnet 5 är adaptivt tänkande PÅ som standard
  med `max_tokens` som tak för tänkande + svar — 256 trunkerar före verktygsanropet. Höj till ~2000 eller sätt
  `thinking: { type: "disabled" }`.
- **FÄLTAVTRYCK FÖR ALLA + GRATIS OCR-HARNESS (2026-08-30, ägarmål: skanner utan Gemini)**:
  `result.fp = { v:1, color[≤7], struct[≤7] }` (första rutans variantsvep) skrivs för ALLA användare
  via `recordScanUsage`:s sjätte argument, i BÅDA vägarna (identify + bulk), med SAMMA grind som
  `recall` (ingen art-lista ⇒ inget fp). ~11 kB/rad ≈ 54 MB/mån. Täcks av policyns "Skannerdiagnostik"
  (uppdaterad 30 aug 2026) — ⛔ visas aldrig, exporteras inte, raderas med kontot. Syftet är
  REFERENSER UR RIKTIGA FÅNGSTER (katalog + fält, ta max) — ⛔ men augmenterade referenser mätte
  NEGATIVT förr (docs/SCANNER-STATUS "Fas 2"): bygg aldrig in fältreferenser i indexet utan replay-
  mätning. `result.strip` (nummerremsan som JPEG, ≤200 kB) skrivs BARA för admin — det är en bild.
  Mät med `scripts/scanner-number-ocr-eval.ts --field` (tesseract.js, devDep); `--catalog N` är ett TAK
  (76 % exakt på renderingar, 68 % rå remsa, ~0,5 s/remsa). Beslut om lokal OCR tas på FÄLTTALET.
  **FÄLTTAL 2026-08-31 (43 JP-remsor, ägarens iPhone):** tesseract bästa enskilda variant **25,6 %**,
  bästa-av-7 **44,2 %** — mot **Gemini 94,9 %** på SAMMA remsor. ⛔ Iterera inte tesseract mer: siffrorna är
  ~20 px, vita med mörk kontur OVANPÅ konsten, plastficka + rörelseoskärpa. Kvar som gratis spår: ML Kit
  on-device i appen (skuggläge, nytt native-bygge) eller en egen liten sifferdetektor när ~1 000 admin-remsor
  finns. ⚠️ Samma batch visade att JP-skanningar landar på EN-kortet (08-29-regeln) — ett `language`-fält i
  vision-kontraktet kan bryta lika mot JP; ej byggt.
- **ON-DEVICE-NUMMERLÄSNING I APPEN, SKUGGLÄGE (2026-09-01)**: `@capacitor-mlkit/text-recognition` +
  `@capacitor/filesystem`. Klienten (`lib/on-device-number.ts`) läser samlarnumret LOKALT ur SAMMA remsa som
  skickas som `detail`, tolkar den (`lib/local-number-read.ts`, ren + testad) och skickar `localNumber`
  i identify-anropet; servern bokför `result.local = { v, ms, printed, num, total, candidates, gemini?,
  err?, raw? }` för ALLA användare (`raw` bara admin; `gemini` UTELÄMNAS när vision hoppades över,
  null när vision läste inget). ⛔ **PÅVERKAR INGET I SVARET — `matchCards` är orörd.** Fas 2 (numret
  avgör när bildens topp-N bär ett kort med samma nummer) byggs FÖRST när
  `scripts/scanner-number-ocr-eval.ts --mlkit` visar ≥ ~90 % exakt i VISION-stratumet.
  Läsningen väntas in FÖRE anropet (tidsgräns 2,5 s, modellen värms upp när kameran går live) så talet
  hamnar på samma rad som Geminis läsning och facit. ⛔ JS:et är hostat och laddas av ÄLDRE binärer utan
  pluginet: UNIMPLEMENTED ⇒ tyst av för sessionen, INGET skickas.
  **TVÅ MOTORER, ETT KONTRAKT**: iOS = EGEN plugin `plugins/foilio-text-recognition` (Apple Vision,
  `VNRecognizeTextRequest`, systemramverk, noll beroenden, ren SPM, tar base64 direkt) — ML Kit-pluginet är
  **CocoaPods-only på iOS** (Googles ML Kit saknar SPM) medan `ios/App` genereras som SPM-projekt av
  `cap add ios` i Codemagic; `cap sync ios` varnar och hoppar över ML Kit där. Android = ML Kit via
  Filesystem-fil (bundlar ALLA fem skriptmodeller, ~+30 MB APK). Pluginen ligger som `file:`-beroende ⇒
  `npm ci` symlänkar, `cap add/sync` hittar `Package.swift`, `@objc(FoilioTextRecognitionPlugin)` hamnar i
  `packageClassList`. ⚠️ Swift-filen kompileras FÖRST i Codemagic (ägaren är på Windows) — håll den minimal.
  Latin-modellen (Android) läser inte kana — `jp`-frågan kräver `script: Japanese`; Vision tar `languages`
  filtrerat mot enhetens stödda lista. ⛔ Inget lookbehind i klientregexar (iOS 15-WebView = SyntaxError vid
  modulladdning, hela sidan dör).
  **Grindens egna tal bokförs sedan samma dag**: `recall.gm` (tvillingjusterad marginal, `artGateMargin`)
  och `recall.agree` (agree-grenens villkor). ⛔ `recall.margin` är den RÅA topp-1−topp-2 och är alltid ≤ gm
  — ett tröskelsvep på den underskattar det fria utrymmet. `scanner-recall-live.ts` avsnitt 5c sveper på gm
  (rå margin som konservativ ersättare på äldre rader, räknas ut), 5b kalibrerar `SHARP_AUTO_MIN` på
  `recall.sharp` mot miss-rate per kvintil. Båda vägrar under `MIN_GRIND_N`.
- ⛔ **JP-KATALOGEN HÖJDE GEMINI-ANVÄNDNINGEN TYST — SPRÅKTVILLINGAR ÄR INTE RIVALER (2026-08-31)**:
  varje kort som finns på EN och JP har sedan 08-29 två referenser med identisk konst, och trust-regeln
  mäter marginalen till TVÅAN. Mätt på ägarens JP-batch 08-30 (n=44): fri andel **9 %** mot 19–57 %
  dagarna före; 30 av 40 betalda anrop hade EN/JP-tvillingen på plats 1–2 med marginal < 0,10.
  `artConfidentFrom(best, tops, isTwinOfTop)` mäter nu mot första rivalen som INTE är en språktvilling
  (`languageTwinsOfTop`: samma basnamn, olika `language`, konstlikhet ≥ SAME_ART_MIN ur indexet, meta ur
  `artMetaCache`); vinnaren i gruppen är EN när den finns (ägarregeln), JP ligger i raden. Replay på de
  43 fp-raderna: fri **1 → 15**, alla 15 samma kort som Geminis svar. ⛔ Bara SPRÅK-tvillingar — samma
  konst i två EN-set är ett tryckningsval och ska förbli osäkert. Vaktat i `art-confidence.test.ts`.
- **SPRÅKTVILLINGEN: SESSIONENS SPRÅK AVGÖR, OCH TVILLINGEN LIGGER ALLTID ETT TRYCK BORT (2026-09-22)**:
  MÄTT (30 dygn): EN ↔ JP-tvillingen var den STÖRSTA korrigeringshinken, ~70 av ~220 rättelser; i 30 hade
  bildens etta redan varit det japanska kortet men regeln "EN vid lika konst" vann, och i 23 låg tvillingen
  på plats 4+ (syskonen hämtades i id-ordning, och "Primarina (JP)" räknades inte som syskon till "Primarina").
  Språksignaler mot 508 domar med tvilling i bildens topp-5: **användarens förra val (< 30 min) 92,3 %** (n=455)
  · "EN vinner" 79,5 % · bildens ordning 75,0 %. Därför: klienten minns språket på användarens EGNA val
  (val ur listan / tillägg, aldrig skannerns gissning — annars förstärker EN sig själv) i sessionStorage
  (`lib/scan-language-hint.ts`, 30 min) och skickar `langHint`; `preferTwinLanguage` (ren, testad) byter
  vinnare till tvillingen bara när hinten är tvillingens språk. Utan hint gäller ägarregeln EN som förut.
  Namngruppen (EN + "(JP)", `SIBLING_POOL` 250) rangordnas på konstlikhet mot vinnaren i stället för id;
  tvillingen får skikt 1 och `languageTwin: true`, och ⛔ räknas INTE som rival i `isAmbiguous`/`isTied`
  (annars fyrar "?"/valsteget på varje tvillingskanning). ⛔ Konstlikheten räknas bara när bildsökningen körde
  (samma grind som `sameArt`). `recall.lh` bokför hinten — mät om: korrigeringar med relationen
  SPRÅKTVILLING ska falla. Vaktat av `tests/unit/scan-language-twin.test.ts`.
- **UNDERSERIENS NUMMER ("29/30") ÄR ETT ALIAS, INTE ETT FEL (2026-09-22)**: 30th Celebration-Pikachu #23–#52
  bär också "1/30"–"30/30", och Gemini läser ofta DET numret — "29/30" gav 30th Celebration #29 (också en
  Pikachu!) i stället för #51. MÄTT över alla domar där läsningen var "N/30": #N+22 i 51 (15 aktiva val),
  #N i 3 (alla masstryck). Tabellen `SUBSET_NUMBER_ALIASES` (`lib/subset-number-alias.ts`, ren + testad)
  lägger till kortet som egen kandidatkälla (unik `tcgExternalId`) med nummer+total-bonus (0,5 × nameWeight).
  ⛔ Bara VERIFIERADE underserier — en generell "offset när totalen inte stämmer"-regel hade gjort varje
  felläst total till bevis för ett tredje kort. ⛔ Utredd och FÖRKASTAD samma dag: "bildens etta slår ett
  nummer som pekar utanför bildens topp-15" (22 rättade mot 19 där texten stod kvar — de vintage omtrycken
  Base/Base Set 2 förlorade) och "lokala numret väljer bland bildens topp-15" (1 rättad, 4 förstörda).
- **FÄLTRAPPORT 2026-09-23 — TRE FIXAR**:
  (1) ⛔ **"SÖK MANUELLT" LÄMNAR ALDRIG SKANNERN**: den var en länk till `/produkter` ⇒ skannern avmonterades och
  alla skanningar i brickan (bara i minnet) försvann. Nu söker detaljarket självt (`ScannerCardSearch` →
  `GET /api/scanner/search` → `searchScannerCards`, samma kandidatform som skanningen: varianter + värde via
  `fillScanValues`). Frågan tolkas av `lib/scan-search-query.ts` (namnord i kort- ELLER setnamn, ETT nummer på
  `numberSortKey`; noll träffar med nummer ⇒ numret söks som ord). Gäster får söka, ingen kvot. Ett val går via
  `chooseCandidate` (rank 0 = fanns inte i listan) och läggs först i `candidates`.
  (2) ⛔ **UTAN TRÄFF GER `pickSameArtRail` ALLTID []**: serverns `sameArt` är räknad mot SERVERNS etta, som är
  `true` mot sig själv ⇒ vid "Ingen träff"/valsteget höll raden bara ettan och kastade elva kandidater (Dark
  Tyranitar: Classic Collection #19 + JP #144 låg i svaret men syntes inte). Fallbacken `pickAlternatives`
  använder då ettans namn som namnreferens.
  (3) **INGET KORT I BILDEN** (`NO_CARD_ART_MAX` 0,62): vision läste varken namn eller nummer OCH bildens etta under
  0,62 ⇒ tom lista + `noCard` ("Inget kort i bilden"), `recall.nc`. Mätt: alla 31 sådana enkelskanningar sedan 08-01
  låg 0,41–0,60 med marginal ≤ 0,02; enda riktiga kortet i hinken var en Mewtwo V-UNION-bit (0,463).
  ⛔ Gäller inte art-avgjorda skanningar (tomma textfält per konstruktion).
- **"DELA MINA SKANNINGSBILDER" — FRIVILLIGT SAMTYCKE (ägarbeslut 2026-10-04)**: utöver admins skannerfacit sparas
  skanningsbilden (`scanner-facit/<user>/<job>.jpg`, samma export) för den som slagit på reglaget i Inställningar → Konto.
  ⛔ AV som standard; samtycket är en SERVERTIDSSTÄMPEL `preferences.scanPhotoConsentAt` (`lib/scan-photo-consent.ts`),
  satt BARA av `PATCH /api/users/me { scanPhotoConsent }` — det fria preferences-objektet kan inte sätta den. Av ⇒
  `deleteUserScanPhotos` raderar prefixet (art. 7.3); admins rörs inte (reglaget visas inte för dem). Samtyckesläsningen
  i identify-rutten är fire-and-forget (fördröjer aldrig svaret). Policyn (s2Items + s3Items, art. 6.1 a) säger exakt
  detta — ⛔ använd ALDRIG bilderna till något annat än att mäta/förbättra bildmatchningen, och aldrig AI-träning.

- **SCANNER_V2 steg 2 + 3 (2026-11-28, bara admin)**: `scanner-v2-bulk.tsx` (`ScanBulkMoment`) = Flera kort som
  prototypens F-E: korten tänds DÄR DE LIGGER i bilden (`BulkCell.region` → skärmen med videons object-cover-matte),
  prislapp på varje, det dyraste lyfts, sedan landar de ett i taget på högen; panelen säger "Hittade N kort".
  ⛔ Omgångens kort ägs av `ScanBulkMoment` (`skipIds` till `ScanHitMoments`) tills `onDone` — annars landar de
  innan animationen börjat. `scanner-v2-review.tsx` (`ScanReviewV2`) = granskningen: rutnät, gråa kort för det som
  ska kollas, arket "Vilket kort är det?" med sveprad där man TRYCKER PÅ KORTET och får nästa osäkra direkt.
  Träffögonblicket visar KATALOGBILDEN, inte fotot (fotot bär bordet med sig).
- **Runda 3 samma kväll (ägarens test)**: bulkens prislappar kommer PER KORT när det är identifierat, på en FRYST
  stillbild (`BulkRun.still`) — första bygget väntade på alla och stod med bara kanter i ~6 s, för de flesta
  bulk-kort avgörs av ANDRA anropet. Det går nu tre i taget (`mapPool`, var sekventiellt för vision-kostnaden som
  inte finns längre; gäller alla). Raden över "Granska" öppnar granskningen (inte kortarket). Granskningen dras ned
  för att lämnas (egna touch-lyssnare, `data-drag-surface`; animationsklassen tas bort efter uppglidningen, annars
  vinner den över dragets transform). **Svarta fält efter Granska → tillbaka**: `backToCapture` = nytt `<video>`
  dolt tills strömmen spelar och har mått (som första starten), och nya layoutens kameraomslag byter aldrig
  lager-klasser mellan vyerna. ⚠️ Overifierat på telefon; `[scan-diag] r=review-back` loggas.
- **Runda 4 (11-28)**: bulk visade bara stillbilden — id:n skapades i `setScans`-UPPDATERAREN, som React kör
  senare, så animationens kortlista var tom. ⛔ Läs aldrig något ur en state-uppdaterare på raden efter. Sökningen i
  nya skannern = `scanner-v2-search.tsx` (`ScanSearchV2`, högt `V2Sheet`), aldrig det gamla detaljarkets sökläge.
  ⛔ **PROVA NYA SKANNERN MED `work/autoscan/e2e-bulk.mjs`** (riktiga sidan, Chromes låtsaskamera med ett riktigt
  bulk-foto, lokal testadmin via `local-test-user.ts`, mockade identifieringssvar) — fyra rundor gick åt till fel
  som en lös provsida inte kunde se, för felen satt i skannersidans egen kod.
- **Runda 5 (11-28)**: bulk-kanten följer kortets FYRA HÖRN (`BulkCell.quad` = kvadraten som redan rätar upp
  kortet, `fitCard` i scanner-v2-bulk.tsx: mitt, bredd, höjd, lutning; orimliga hörn ⇒ upptäcktens låda). Ett klart
  kort i rutnätet öppnar KORTARKET i nya utseendet (`CardSheetBody` i scanner-v2-review.tsx: din bild · din träff,
  skick som ord, antal, gradering, "Fel kort?" → sveprad/sök, "Visa produkt", "Ta bort skanning", "Klar").
- **Värdet följer skicket i nya skannern (11-28)**: `lib/scan-value.ts` (`scanValueOre`) = appens procenttabell
  (`condition-prices.ts`), märkt "Uppskattat" i kortarket; graderat räknas inte om. Sidan bygger `v2Scans` (värdet i
  kortets skick) och ALLA nya ytor läser den listan — `scans` själv bär alltid NM. Arken (`V2Sheet`) dras ned för att
  stängas.
- **Gratiskonto + gäst i nya skannern provade 11-28** (`work/autoscan/e2e-free.mjs`: kvotraden, låst "Flera kort" →
  paywall, kvoten slut → turkos slutare → paywall, gästens "Lägg till" → /registrera). Gästens kvotsvar bär nu `v2`
  (saknades ⇒ gäster hade aldrig fått nya vyn). **Släpp = `FEATURE_SCANNER_V2_PUBLIC=1` i Railway** (står i
  `.railway/railway.ts` som `preserve()`); ett enskilt konto släpps in via `FEATURE_PREVIEW_EMAILS`. Gäster kan bara
  se nya vyn när den är släppt för alla — ELLER på en enskild enhet med länken `/skanna?v2=1` (`scannerV2Local`,
  sparas lokalt, `?v2=0` slår av; styr bara utseendet).
- **Pro-arket och kontoarket i nya skannern (ägarens val 11-28: "P-B · Dina kort först")**:
  `scanner-v2-pro-sheet.tsx` — högen med skannade kort + kvotraden, rubrik per sammanhang (kvot / "Flera kort" /
  gästens "Lägg till"), planvalet som två ord, samma `UpgradeButton` + `useProPlans` + `usePlanCopy`, villkorsrad och
  länkar. Öppnas via `scannerPaywall(context)` i skannersidan (`PaywallPreview.kind === "scanner"`, värden väljer
  arket). ⛔ Raden vid högen säger vad gratisplanen GER och vad som är kvar, aldrig "du har skannat N" (kvoten räknar
  även enhetens skanningar). Kontoarket parkerar brickan (`onLeave`) innan registreringen. Gamla paywall-arket glider
  ned vid stängning och suddar inte kameran (BottomSheet `closing`).
- **`V2Sheet` RÖR SIG SOM GRANSKNINGENS PANEL (11-28, ägaren: Pro-arket gled inte lika mjukt som rutnätet)**:
  uppglidningen är CSS-animationen `scanv2-sheet` (kompositorn kör den även medan köpknappen/priserna monteras — en
  övergång som startas en bildruta senare hackar just då), nedglidningen en övergång på 0,3 s, skalet rullar inte
  självt (innehållet rullar i en inre yta), och ryms innehållet utan att rulla sätts `touch-action: pan-x` så fingret
  äger arket från första pixeln. Ett ark som öppnas av en värd monteras ÖPPET — aldrig "stängt, öppna nästa bildruta".
- ⛔ **LIVE-POLLEN PAUSAS ÄVEN FÖR PAYWALL-ARKET (11-28)**: arket ligger i rot-layouten, inte i skannern, så pollens
  pausvillkor såg det inte — skannern läste en bildruta ~8 ggr/s på huvudtråden medan ägaren drog i arket ("like
  30fps", rutnätet var mjukt för att pollen står still i granskningen). `lib/paywall.ts` bär läget
  (`setPaywallOpen`/`paywallIsOpen`), värden sätter det, pollens villkor läser `paywallUp`. Mätt i e2e-free: 20 anrop
  på 2,5 s utan ark, 0 med. ⛔ Hackar ett ark över kameran: räkna pollens anrop FÖRST, rörelsekoden sedan.
- **Osparade kort ligger kvar när nya skannern stängs (ägarbeslut 11-28)**: ingen "kasta dem?"-fråga i nya vyn;
  vid avmontering (✕, svep, bakåtknapp) parkeras brickan med `keep: true` (ingen tidsgräns) och plockas upp när
  skannern öppnas igen. Borta när korten lagts till, tagits bort eller appen stängts (modulminne). ⚠️ Provas bara med
  appens EGEN navigering (flikens länk) — en sidladdning tömmer minnet och ger ett falskt "försvann".
- **Svepet ut ur skannern (kantsvep åt höger) följer samma recept (11-28)**: medan fingret drar hoppar live-pollens
  tick över sin bildruta (`gestureRef`), glasytornas `backdrop-filter` är av (`data-swiping` på skannerns rot,
  regeln i globals.css) och roten har `will-change: transform`. Släpps 0,6 s efter att fingret lyfts; skyddsnät 4 s.
  Mätt i e2e-free: 0 pollanrop medan fingret håller, 16 på 2 s efter släpp.
- **Svepet ut, runda 2 (11-28, "still a bit laggy")**: (1) sidan under skannern (DOM-kopian) är färdigritad från
  att skannern öppnas — den låg `display:none` och lades ut i samma ögonblick som svepet började; (2) inget
  `will-change` slås på/av mitt i gesten; (3) en transform-skrivning per bildruta; (4) BARA NYA VYN: kamerabilden
  fryser (`video.pause()`) medan skannern dras och går igen vid släpp — pausvakten (`onPause`) hoppar över när
  `gestureRef` är satt. ⚠️ (4) är OVERIFIERAD på iOS: visar pausen svart i stället för sista rutan ska den bort.
  Mätt på dator (4× strypt): efter första rutan är svepet jämnt i alla varianter — det som återstår syns bara på
  telefonen. ⛔ En mätning i datorns webbläsare kan inte visa telefonens kostnad för att flytta en levande 4K-bild.
- **"Lägg till N kort" = BUNTEN (ägarens val 11-28, canvas L-A)**: i `ScanReviewV2` — korten flyger ihop till en bunt
  (`scanv2-gather`, lägen mäts ur rutnätet), turkos bock + summan som räknar upp + "till <pärm>", bunten faller
  (`scanv2-stackout`), klart-skärmen ("N kort tillagda", "X kr i <pärm>", "Skanna fler" / "Visa samlingen").
  ⛔ Följer det RIKTIGA sparandet: startar på `adding`, bocken väntar på svaret, summan bara när alla POSTER
  sparades (`items` ≠ `count`: en post kan vara 2 kort), inget sparat ⇒ ingen bock. Reducerad rörelse ⇒ ingen animation.
- **Vilken vy avgörs av `v2On`, aldrig direkt av kvotsvaret (11-28)**: gamla vyn blinkade förbi innan kvotsvaret
  kommit (`quota` är null i första rutan). `v2On` börjar i den vy som gällde SENAST på enheten
  (`foilio:scanner-v2-last:v1`; inget sparat ⇒ nya) och rättas av kvotsvaret. ⛔ Skriv aldrig `quota?.v2` i ett
  vyval igen — testet vaktar.
- **Bildtipsen i nya skannern = VISNINGEN (ägarens val 11-28, canvas B-D)**: `scanner-v2-tips.tsx` (`ScanTipsV2`) —
  en scen som spelar tre steg i tur och ordning (ett kort: in i ramen → stilla/skarpt → blänket bort; flera kort:
  ränderna bort → mellanrum → rakt uppifrån), stegets rubrik + rad, tre punkter, "Jag är redo". Korten är RIKTIGA
  Pokémon-kort ur katalogen, sparade som små filer (`public/scan-guide/demo-*.webp`; ägaren ville inte ha de påhittade). Reducerad rörelse ⇒ stilla bild + stegen
  som lista. Gamla `ScanPreparationSheet` bara i gamla vyn. ⛔ Samma råd som scanGuide*-texterna.
- **Svarta fält efter låst telefon (11-13, 11-28)**: `recoverCamera` = nytt `<video>` (`videoKey`) + kameran öppnas om
  350 ms efter att appen blivit synlig + vakt för tystnat spår; mätvärden loggas som `[scan-diag]`
  (`/api/scanner/diag`, DB-fri). ⛔ Aldrig på blur/focus — kamerafrågan tar fokus. Läs `[scan-diag]` innan nästa gissning.
- **SIKTET: KAMERABILDENS MITT LIGGER I RAMENS MITT (2026-11-29, ägaren: kortmataren — "our app isn't even aiming
  at the center")**: nya vyns ram står mitt i ytan mellan toppraden och den höga bottendelen, ~115–135 px ÖVER
  skärmens mitt, medan kamerabilden fyllde skärmen med objektivets mitt i skärmens mitt ⇒ kortet rakt under linsen
  hamnade under ramen. Bildens lager skjuts därför upp lika mycket (`V2_VIDEO_TOP` i `scanner-v2-chrome.tsx`, räknat
  ur SAMMA mått som ramytan), i oförändrad skala; remsan utan bild längst ned ligger bakom slutarraden och tonas ut.
  ⛔ Ändra ramytans mått bara via `V2_FRAME_TOP`/`V2_FRAME_BOTTOM` — bilden följer av dem. ⛔ Fyll inte remsan genom
  att förstora bilden (≈ +28 % zoom; kortmataren har fast avstånd och hela kortet måste få plats i ramen).
  Prov: `work/autoscan/e2e-aim.mjs` (måltavla i låtsaskameran: 0 px mellan videons och ramens mitt, pricken 50/50 i
  utsnittet till identifieringen). ⚠️ Kvar jämfört med telefonens kameraapp: vår bild är ~1,6× större (fyller
  skärmens höjd i stället för en 4:3-ruta) — ett eget designval, inte ändrat. Gamla vyn är orörd.

- **NYA SÄLJFLÖDET UR SKANNERN (förhandsvisning `SELL_FLOW`, byggt 2026-11-29 efter ägarens canvas M · M2 · M3 · M4 + F1–F3)**:
  `components/features/scanner-v2-sell.tsx` (`ScanSellFlow`). "Sälj på Tradera" i granskningen tar med ALLA korten →
  arket "Hur vill du sälja dem?" (Var för sig · Tillsammans · Blanda) → Blanda: "Vilka säljs ihop?", en rad per annons,
  korten DRAS mellan raderna → listan (bocka av, pris, Köp nu/Auktion PER annons, skick + AI, gradering, bilder, text,
  egen frakt per annons via prisarket, moms, kopia i Köp, sälj & byt) → "Lägg upp N annonser" lägger upp alla i tur och
  ordning → "N annonser uppe". Bakåt = pilen eller kant-svep, ETT steg i taget. Ett enda kort går direkt till listan.
  ✅ **SLÄPPT FÖR ALLA 2026-11-30 (ägarbeslut: "deploy the tradera new design to everyone")**: `FEATURE_SELL_FLOW_PUBLIC=1`
  i Railway (står i `.railway/railway.ts` som `preserve()`; ta bort variabeln = gamla `SellSheet` tillbaka, ingen kodändring).
  Läses via `quota.sellFlow`. ⚠️ Vid släppet var flödet bara provat mot MOCKAD Tradera (`e2e-sell.mjs`) — ingen riktig annons
  hade lagts upp med det; läs första riktiga annonserna (enkel + grupp) och sålt-synkens delning per kort.
  ⛔ Den rena delen bor i `lib/sell-flow.ts` (annonsens id följer av VILKA kort den har ⇒ pris/typ/text ligger kvar när
  man grupperar om), gruppannonsen i `lib/tradera-group.ts` + `/api/tradera/sell` (`group: true`), och sålt-synken delar
  beloppet per kort efter marknadsvärde (ägarbeslut). ⛔ Ingenting läggs i samlingen förrän annonsen skapas. ⛔ Ett fel
  på EN annons stoppar inte de andra: raden får felet, de uppe står kvar som "Uppe". Saknas Tradera-koppling stannar
  allt och arket "Koppla ditt Tradera-konto" visas. Stilarna är canvasens egna strängar (`sx`).
  Prov: `work/autoscan/e2e-sell.mjs` (riktiga sidan, Tradera mockat; skriver ut vad som skickades).
  ⏭ KVAR: korten som fått annons försvinner ur granskningen (designen: ligger kvar märkta "Till salu"), rutnätet under
  flyttas inte i parallax (bara nedtoning).
  **SAMMA FLÖDE FRÅN SAMLINGEN (2026-11-30, tavlorna S1–S4; ägaren: "why is it not added on the samling version too?")**:
  `mobile-collection-grid.tsx` öppnar `ScanSellFlow` med `source="collection"` (laddas först vid tryck, ligger i body via portal).
  "Sälj" på ett kort ⇒ direkt till listan (S4); väljläget ⇒ vit knapp "Sälj N på Tradera" ⇒ frågan (S1); samlingens kort har
  inget foto ⇒ "Ta bild", "N saknar bild", uppläggning nekas (S2); ett kort man äger flera av får ordet "1 av 3 ex" ⇒ arket
  "Vilka exemplar?" (köppris + datum per exemplar, utlagda gråa och låsta, flera bockade = EN annons "2 × Eevee", priset följer
  antalet; servern får `copies` UTAN `group`). Spaken är densamma (`previewAllowedFor("SELL_FLOW")` i samlingssidan).
  Bred skärm (lg) har gamla arket kvar (flödet är ritat för telefonen). ⛔ Det som ligger ute i ALLA sina exemplar går inte in i flödet.
  **FÖRSEGLADE PRODUKTER I FLÖDET (2026-11-30, ägaren: "yes i want one for the sealed products aswell"; inte ritat på canvas —
  byggt efter gamla arkets regler)**: en annons med en förseglad produkt i (`isSealed`) har EGNA skickord (Förseglad · Öppnad, som ny ·
  Öppnad, använd; `sfCondSealed_*`, samma nycklar som korten men annan betydelse), ingen AI-/graderingsdel, och en EGEN gemensam frakt:
  `sharedSealed` ur `/api/tradera/shipping-options?single=0`, förvald vikt 1 kg (`SEALED_DEFAULT_KG`, som gamla arket). Listan visar
  raden "Frakt" för korten och "Förseglat" för produkterna (bara de som behövs); fraktarket har tre lägen (kortens · `SEALED_SCOPE` ·
  en annons egen). ⛔ Kortens brevfrakt får aldrig gälla en ask — `baseShipOf(l)` är enda vägen till en annons standardfrakt.
  En grupp med en produkt i heter "N objekt" (inte "kort") i flödet OCH i Traderas rubrik (`groupListingTitle(…, "objekt")`).
  **SIDAN UNDER FLÖDET FLYTTAS (samma dag, ägaren: svepet tillbaka till Samlingen var inte "the swiping feature")**: från Samlingen tar
  flödet en kopia av sidan (`cloneSwipeShell`), lägger den i body på z-39 (under flikraden) och låter den ligga en fjärdedel åt vänster
  medan en sida ligger över; kant-svepet flyttar kopian tillbaka. ⛔ Aldrig den riktiga sidan. I skannern finns ingen kopia (bara
  nedtoning, som förut). Flödet öppnas en bildruta efter montering (`armed`) så att sidorna glider in även första gången.
  ⛔ **FLÖDETS ROT BÄR `data-no-swipe`** (2026-11-30, ägaren: "it swipes more than one page at a time"): flödet ligger INUTI skannern i DOM,
  så ett kant-svep på listan bubblade till skannerns eget svep — listan gled tillbaka OCH hela skannern stängdes. Provet saknade svep;
  `e2e-sell.mjs` sveper nu från listan och från "Vilka säljs ihop?" och kräver att skannern står still. ⛔ Varje ny helskärmsyta som
  ritas inuti skannern och har eget bakåtsvep måste bära märket.
  **ARKEN GLIDER UPP ÖVER TANGENTBORDET (2026-11-30, ägaren: annonstexten syntes inte medan man skrev)**: `V2Sheet keyboardLift`
  — ett hölje runt panelen flyttas tangentbordets höjd (`useKeyboardHeight`, appens brygga), arket kapas mot skärmens överkant,
  fältet rullas fram, och fokus släpps när arket stängs. ⛔ Lyftet sitter på HÖLJET: panelens transform ägs av uppglidningen och draget.
  Prov: `work/autoscan/e2e-sell-samling.mjs` (provsamling via `local-collection-seed.ts`, låtsat tangentbord 336 px).
