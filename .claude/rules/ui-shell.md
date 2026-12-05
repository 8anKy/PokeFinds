---
paths:
  - "src/components/**"
  - "src/app/**/layout.tsx"
  - "src/lib/haptics.ts"
  - "src/lib/product-overlay-open.ts"
  - "tailwind.config.ts"
  - "src/app/globals.css"
---
# UI-skal: haptik, bottenark, lager, layoutmått

- **PROFILHUVUD OCH STICKY-WRAPPERS (2026-10-03)**: mobilprofilen scrollar i SwipeBack:s fasta behållare, så namn/bakåt-raden måste ligga inuti den med top-0: behållaren har redan safe-area-padding, en andra sticky-inset gav 118 px vid 59 px inset (mätt med telefonemulering). Communitys rotsida äger också sin mobilrubrik och döljer logotyphuvudet så karta + butikskort ryms. `/profil/` döljer mobilens logotyphuvud. På desktop måste SiteHeaderGate:s wrapper vara sticky: en sticky header inuti en wrapper av samma höjd kan aldrig följa dokumentets scroll. Profilnamnet ligger under sidhuvudets 64 px. Kommentarkompositorn i ett bottenark stänger av useKeyboardInset; arket äger tangentbordslyftet, annars lyfts formuläret dubbelt.

- **HAPTIK BOR I `src/lib/haptics.ts`, MED TRE STYRKOR (2026-08-02)**: `hapticTick` (långtryck löste ut, val
  gjordes), `hapticGlide` (fingret gled till ett NYTT värde) och `hapticImpact` (något blev klart — skannern
  låste ett kort). ⛔ Hitta inte på millisekunder på anropsstället: spridda `vibrate(37)` ger en app som känns
  olika på olika ställen utan att någon bestämt det. ⛔ **Haptik per VÄRDE, aldrig per pixel** — `onMouseMove` på
  prisgrafen eldar hundratals gånger i sekunden, så `price-chart.tsx` jämför mot `lastHaptic` och vibrerar bara
  när datapunkten byts. Gesterna som har haptik är de som saknar visuell kvittens: långtryck på "+" (arket hinner
  inte upp förrän efter animationen), långtryck för att kopiera namnet (ticket kommer NÄR gesten löser ut, medan
  fingret ligger kvar — kopian sker fortfarande på pointerup) och grafens skrubb (fingret täcker sin egen
  träffpunkt). ⚠️ **`navigator.vibrate` finns INTE i iOS Safari/WKWebView** — på iPhone händer ingenting, tyst och
  utan fel. **Därför finns `@capacitor/haptics` sedan 2026-08-02**: modulen försöker plugin:et FÖRST (Taptic
  Engine på iOS, bättre känsla även på Android) och faller till `navigator.vibrate`. ⛔ Plugin:et nås via
  BRYGGAN (`Capacitor.Plugins.Haptics`), aldrig via `import` — samma mönster som Keyboard-plugin:et, av samma
  skäl: koden körs också på webben där paketet inte har någon native-sida, och en statisk import hade dragit in
  modulen i webbuntet i onödan. ⚠️ **iOS är tyst tills `npx cap sync` körts och appen byggts om (Codemagic) —
  en `git push` räcker INTE.**
- **⛔ `Haptics.selectionChanged()` ÄR EN TYST NO-OP PÅ iOS UTAN `selectionStart()` (2026-08-02)**: Capacitor
  skapar `UISelectionFeedbackGenerator` först i `selectionStart()`, så ett ensamt `selectionChanged()` returnerar
  utan fel och utan vibration. Det var därför långtrycken kändes på iPhone men graferna inte gjorde det —
  långtrycket använder `impact()`, som inte kräver någon förberedelse. `hapticGlide` använder därför **LIGHT
  impact**, inte selection: start/ändrad/slut-livscykeln vore "rättare" men kräver att varje anropsställe
  signalerar när en gest BÖRJAR och SLUTAR, dvs mer API-yta och fler sätt att glömma ett anrop, för en
  nyansskillnad i känsla. Glide har dessutom en spärr på `GLIDE_MIN_GAP_MS` (45 ms): Taptic Engine hinner inte
  återgå tätare än så och iOS SLÄPPER de överflödiga, så utan spärren blir resultatet FÄRRE kännbara tick.
- **⛔ RECHARTS SYNTETISERAR INTE MUS-EVENTS FRÅN TOUCH (2026-08-02)**: diagrammets `onMouseMove` fyras BARA av
  mus, och biblioteket typar inga touch-props på `AreaChart`. Grafens haptik satt först där och fungerade därför
  bara på desktop — mätt i fält: långtrycken vibrerade på iPhone, graferna gjorde det inte. TOOLTIPEN däremot
  renderas av recharts för båda inmatningssätten, så haptiken bor i `ChartTooltip` och triggas när `label` byts
  (dvs per DATAPUNKT, aldrig per pixel). `onMouseMove` driver fortfarande linjens uttoning, inget mer.
  Portföljgrafen och produktsidans prishistorik delar `PriceChart` — en fix, båda ytorna.
- **BOTTENARKET ÄR APPENS "VÄLJ OCH BEKRÄFTA"-FORM (ägarbeslut 2026-08-02)**: `src/components/ui/bottom-sheet.tsx`
  — mörk överlagring, rundad panel som glider upp, draghandtag, rubrikrad med valfri åtgärd, scrollande kropp,
  fast fot med huvudknappen. Katalogens filter-/sorteringsark var förlagan; snabbtillägget i samlingen (håll in
  "+") byggdes först som en popover ankrad vid knappen och gjordes om till samma ark. ⛔ **EN implementation.**
  Tangentbordslyftet är den kluriga delen och bär en dokumenterad Capacitor-fälla (native kör `Keyboard
  resize:none` → varken WKWebView eller `visualViewport` krymper, bryggan är enda pålitliga signalen) — den får
  inte kopieras. `explore-filter-bar.tsx`s `Sheet` är sedan dess ett tunt skal som bara fyller i filtrens egen copy.
  Vinsten med formbytet var att ankarmätning, portal förbi kortets `overflow-hidden`, flip över/under, klampning
  mot visualViewport, omräkning när felraden ändrar höjden och följ-ankaret-vid-scroll ALLA försvann: ett ark är
  fäst vid skärmen, inte vid ett kort.
- **BOTTENARKET PÅ BRED SKÄRM = PANELEN TILL HÖGER (ägaren 2026-12-05: "popuperna är inte gjorda för datorn")**:
  `ui/bottom-sheet.tsx` ritar sig på `lg` (1024 px) som Samlingens/kortvyns/Utforskas panel — 420 px, under sidhuvudet
  (`top-16`), glider in från höger, kryss uppe till vänster, ingen dragning. Anroparens `panelClassName` är TELEFONENS
  form och ignoreras där. ⛔ Lägg aldrig `sm:max-w-md sm:mx-auto`-varianter för att "fixa" desktop i en anropare.
  Prov: `work/autoscan/e2e-lagg-till-k2.mjs` (1280 px-steget).
- **PRODUKT-OVERLAYNS z-index ÄR INTE EN KONSTANT (2026-08-02)**: overlayn ligger på z-40 (över sidans header,
  UNDER bottenflikarna som målas senare i DOM). Skannern är `fixed inset-0 z-[60]` → "Visa produkt" därifrån
  öppnade overlayn UNDER kameravyn: den monterades och hämtade sitt data, men användaren såg ingenting hända.
  Buggen var aldrig länken, den var målningsordningen. En helskärmsvärd anmäler sig med `registerFullscreenHost()`
  (`src/lib/product-overlay-open.ts`, RÄKNARE inte boolean) och BARA då lyfts overlayn till z-[70]. ⛔ Höj den
  aldrig permanent — då försvinner bottenflikarna bakom den i vanlig bläddring, vilket är hela skälet till z-40.
- **BILDER VISAS I HELSKÄRM, ALDRIG I EN MODAL (ägarbeslut 2026-09-07)**: `src/components/ui/image-lightbox.tsx`
  är appens ENDA bildläsare — svart yta över hela skärmen (`z-[80]`, alltså över bottenflikarna och över
  bottenarkets `elevated`), svep i sidled mellan bilderna, svep NEDÅT för att lämna, räknare `1/N` uppe till
  höger och punkter nedtill när det finns fler än en. Forumets galleri öppnade förut en `Modal`: en ruta med
  rubrik och ✕ ovanpå en sida som fortfarande syntes runtomkring, dvs bilden blev MINDRE än den redan var.
  ⛔ Bygg ingen andra bildvisare — och skriv ingen egen gest: domarna är `resolveTabSwipe` (`lib/swipe-gesture.ts`)
  för sidledsbytet och `shouldCloseSheet` (`lib/sheet-drag.ts`) för nedåtdraget, precis som flikarna och
  bottenarket. Riktningen låses vid `DIRECTION_PX` (3 px), ALDRIG vid 8 — den läxan står i `sheet-drag.ts` och är
  betald två gånger. Ytan bär `touch-none` + `data-drag-surface` (studsvakten i `pwa-register.tsx` dödar annars
  nedåtdraget) och pushar en historik-markör, så Android-bakåt stänger BILDEN i stället för att lämna tråden.
- **SIDANS VÅGRÄTA LUFT = 10px PÅ MOBIL (2026-07-29)**: varje sidbehållare kör `px-2.5 sm:px-6` — samma tal som
  rutnätets gap (10px), så luften utanför korten är exakt luften mellan dem. Den var 16px (`px-4`) och läste som en
  bred ram runt en smal app. Talet delas av ALLT som möter kanten: sidbehållarna (marketing + app-shellens `<main>`),
  `SiteHeader` och `SiteFooter` — annars ligger inte logotypen i linje med korten, och sökfältet (som bor i sidans
  behållare) blir bredare än rutnätet. ⛔ **Ändrar du talet måste varje kant-till-kant-rad följa med**: de bleeder med
  `-mx-2.5` + `px-2.5`/`pl-2.5` (chip-raden i `explore-filter-bar`, "Nyss släppt"-rälsen på /produkter, liknande
  produkter i `product-detail-view`, samlingsgrafen). Ett kvarglömt `-mx-4` mot en `px-2.5`-behållare skjuter 4px
  utanför viewporten på VARJE sida → hela sidan går att dra i sidled. ÅTERSTÄLLNING: taggen `kortlayout-v2` = exakt
  utseendet före det här passet.
- **SIDANS LODRÄTA HÖJD: SKALET MÅSTE DRA AV ALLT SOM LIGGER UTANFÖR SKALET (2026-08-05)**: `/mer` och
  `/community` gick att svepa fast allt syntes. Tre poster adderar dokumenthöjd UTANFÖR sidskalet, och
  missas EN går sidan att scrolla precis så mycket: (1) `BottomTabs` klarerings-spacer (`h-16`) är ett
  SYSKON till skalet i rot-layouten, (2) `body { padding-top: env(safe-area-inset-top) }` i globals.css
  (~44–59 px på telefon med urklipp), (3) `100vh` är den STORA viewporten på mobilwebb — använd `100dvh`.
  Därav `min-h-[calc(100dvh_-_4rem_-_env(safe-area-inset-top))] lg:min-h-screen` i `app-shell.tsx` och
  `(marketing)/layout.tsx`. ⚠️ **Post 1 och 2 är NOLL på desktop** (spacern är `lg:hidden`, `env()` = 0) —
  uppmätt spill i datorwebbläsaren var 0 px medan telefonen scrollade. **Verifiera på telefon.**
  ⛔ `overscroll-behavior: none` MÅSTE stå på `html`: egenskapen propagerar till viewporten bara från
  ROT-elementet (till skillnad från `overflow`, som propagerar från body). Den låg på `body` med en
  kommentar som påstod att studsen var av — uppmätt värde på html var `auto`. På iOS känns rubber-band
  exakt som scroll och maskerar felsökningen.
  ⛔ **`LockScroll` är BORTTAGEN — återinför den inte.** Den satte `overflow:hidden` för att dölja den
  extra höjden: en gardin för en mätbar layoutbugg. Den gömde Adminpanel/Logga ut bakom e-postbannern,
  och två sidor som båda låser återställer varandras sparade `overflow` (därav "scrollar först efter en
  tur via /community"). Med rätt höjd sköter webbläsaren det: får innehållet plats scrollar det inte.
  ⛔ Tailwind arbiträra värden kräver UNDERSTRECK för mellanslag — `calc(100dvh-4rem)` är ogiltig CSS och
  tappas TYST. Verifiera i den kompilerade CSS:en, inte i källan.
- **APPEN ÄR LÅST TILL PORTRÄTT, OCH BREDD ENSAM BETYDER INTE DESKTOP (2026-07-29)**: native-appen är en WebView över
  den hostade webbappen, så en telefon i liggande läge (844–932px bred, ~430px hög) tog `md:`-grenen och webbens
  toppnavigering dök upp ovanför bottentabbarna — mitt i appen. Låset sitter på båda plattformarna:
  `android:screenOrientation="portrait"` (AndroidManifest, incheckad) och `UISupportedInterfaceOrientations` = bara
  porträtt för iPhone. ⛔ **iOS-låset bor i `codemagic.yaml`, inte i `ios/App/App/Info.plist`** — `ios/` är gitignorerad
  och genereras färskt av `cap add ios` vid varje bygge, så en ändring i plisten skrivs över (samma sak som
  kamera-usage-strings och entitlements redan gör där). iPad-nyckeln lämnas orörd — där ÄR desktop-layouten rätt.
  Båda kräver ett NYTT native-bygge; en `git push` räcker inte. Webben/PWA:n har samma regel på sitt eget sätt: `orientation: "portrait"` i
  `public/manifest.json` + skärmarna `sm-tall`/`md-tall` i `tailwind.config.ts`
  (`(min-width: …) and (min-height: 600px)`), som headerns navigering och "Översikt"-knappen använder i stället för
  `md:`/`sm:`. ⛔ Grinda desktop-chrome på HÖJD också när ytan bara kan vara en telefon på tvären — annars fixar låset
  bara appen och lämnar webben trasig (och skyddar inte om OS:et överstyr låset).
- **Designtokens**: SVART yta + turkos signaturaccent (`holo.cyan` = `#2dd4bf`). Allt färgsätts via tokens i `tailwind.config.ts` — undvik hårdkodade hex/`*-blue-*`-klasser i komponenter så att tema förblir centralt.
  **YTAN ÄR SVART SEDAN 2026-07-29** (var charcoal `#0a0a0c`/`#141417`): `surface` OCH `surface-raised` = `#000000`. Kortet ligger
  alltså på samma yta som sidan och separeras BARA av hårlinjen (`surface-border` `#2a2a30`) + inset-highlighten i `.card-surface`
  (`rgba(255,255,255,.03)` — `.02` räckte på charcoal men syns inte alls på svart). ⛔ **`surface-overlay` (`#1d1d21`) är INTE en
  bakgrund och ska INTE sänkas till svart**: den är en interaktiv FYLLNING — hover-rader (`hover:bg-surface-overlay/50`), aktiva
  flikar, progress-spår, skeletons, bild-platshållare. På svart försvinner alla de spåren. Följdregeln: en yta som ligger PÅ
  overlay (menypanelen i `dropdown.tsx`, träfflistan i `collection-client.tsx`) måste hovra till något LJUSARE än overlay
  (`surface-border/50`) — `surface-raised` är numera mörkare och gav en bakvänd hover. Samma sak för fyllda pillar utan kant:
  `bg-surface-raised` är osynlig på ett svart kort.
- **EN BAKÅTKNAPP (ägarbeslut 2026-09-05)**: `BackCircle` i `src/components/ui/back-circle.tsx` — 40 px cirkel,
  `surface-overlay` vid 85 % + oskärpa, hårlinje, chevron 20 px. Flytande över produktbilden (`left-4 top-1.5`), i
  `SubpageHeader` på undersidor, i samtalets huvud. ⛔ Rita aldrig en egen: "‹ Tillbaka"-raden, forumets "‹ Forum"-länk
  och chattens kantlösa chevron var fyra olika knappar i samma app. `CircleButton` = samma platta för sidans ENDA
  högeråtgärd. Bakåt = historiken när den finns, annars `fallback`; `href` gör den till en ren länk (samtalet →
  listan). ⛔ `SubpageHeader` kräver att rutten står i `lib/subpage-routes.ts` — `SiteHeaderGate` döljer logotyphuvudet
  där på mobil; saknas rutten får sidan två huvuden. Raden drar sig ut med `-mx-2.5 -mt-6` (sidans `px-2.5 py-6`).
  Produktvyns smala rad är samma form men bor i vyn (sticky med höjd 0: `top-0` i overlayn, safe-area på sidan).

- **SIDBYTET HAR PARALLAX (ägarbeslut 2026-11-29)**: en vy som öppnas från höger glider ÖVER den förra, som drar sig en
  fjärdedel åt vänster och tonas ned till 40 %; bakåtsvepet följer fingret och sidan under följer med tillbaka. Talen bor
  i `lib/page-motion.ts` (`PAGE_UNDERLAY_SHIFT`, `PAGE_UNDERLAY_DIM`, vaktade i `swipe-gesture.test.ts`), rörelsen i
  `ui/swipe-back.tsx` (`paintUnderlay`). ⛔ Flytta BARA SwipeBack-underlägget — en fixed, klippt, viewport-stor yta med
  en frånkopplad kopia — aldrig en hel sida: två tidigare försök flyttade långa ytor och gav en tung start i WebView
  (därför stod sidan under still fram till nu). Underlägget förbereds redan vid touchstart på helsidesvyer, fingret
  samplas en gång per bildruta och `will-change` sitter bara medan underlägget syns. Hackar det på telefon:
  `PAGE_UNDERLAY_SHIFT = 0` ger en stilla, nedtonad sida under. ⛔ Inglidningen syns INTE i `next dev` (Strict Mode kör
  effekten två gånger och förbrukar kopian) — prova med `reactStrictMode: false` lokalt eller i produktion.
  Prov: `work/autoscan/e2e-swipe-back.mjs` (svepet) + `e2e-swipe-enter.mjs` (inglidningen, ruta för ruta).
  Ägaren provade en lättad variant (9c7ca4e2: ingen oskärpa i rörelse, ingen rundad kant) och tyckte att den FÖRSTA
  kändes bättre ⇒ återställd (bde803eb). Finslipa inte svepet utan att han ber om det.
  **Ge en undersida sidbytet** — två lägen: (1) HELSIDA: `<SwipeBack fallback=… coverViewport restLayer={false}>` +
  sidans EGEN luft (`px-2.5 pb-[calc(var(--bottom-tabs-space)+1.5rem)] sm:px-6 lg:px-0 lg:pb-6` — ytan är `fixed` och
  lämnar skalets padding bakom sig). (2) I FLÖDET: `<SwipeBack fallback=… restLayer={false}>` utan `coverViewport` —
  för sidor som ritar en `position: fixed`-yta i sig själva (Gradera: guidens nedtoning ska täcka flikraden; Konto:
  `Modal`), för marknadssidor som behöver sin sidfot (Priser, Kontakt) och för skrivrutor med eget tangentbordslyft
  (Nytt inlägg). ⛔ En helsidesyta är ett eget lager (z-30): en inbäddad `fixed`-dialog hamnar UNDER flikraden.
  ⛔ `restLayer={false}` på alla nya sidor: ett vilande `will-change` gör sidan till behållare för `fixed`-barn.
  Alltid: rutten i `lib/swipe-back-routes.ts` (utan den sparas ingen kopia ⇒ ingen inglidning, svart under svepet) och
  en skärmbild före/efter (`work/autoscan/page-shots.mjs`). Alla undersidor har sidbytet sedan 2026-11-29 (bde803eb →).
  **Produktvyn och skannern har samma parallax sedan 2026-11-29**: de har egna gester men delar `paintUnderlay`/
  `showUnderlay`/`hideUnderlayLayers` ur `lib/page-motion.ts`. Produktvyn tar en kopia av skalet när den öppnas
  (`cloneSwipeShell` i `route-swipe-snapshot.tsx`; ⛔ inte ovanpå en helskärmsvärd) och flyttar KOPIAN — aldrig den
  riktiga listan under, som var det som hackade förr. Skannerns färdigritade underlägg ligger i viloläget (−25 %, nedtonat)
  under den svarta ytan och följer med när hela skannern dras. Prov utan lokala produkter:
  `NOLOGIN=1 INJECT=1 node work/autoscan/e2e-swipe-back.mjs <scratchpad> /produkter '#prov-lank'`.
- **KVITTENSEN (toasten) I NYA UTSEENDET (ägaren 2026-12-02)**: en rundad glasbricka mitt över menyraden — turkos bock,
  rubrik, en rad till och högst EN åtgärd ("Ångra") — i stället för ett kort med färgad kant och kryss
  (`components/ui/toast.tsx`). Ett tryck på brickan stänger den; högst två visas samtidigt. Bred skärm: nere till höger.
  **Dela i kortvyn** är samma ark och utseende som Samlingens delning (`ProductDetailSheet` + `ShareCardPanel look="v2"`).
  **Samlingen i menyraden** = `IconCardStack` (två kort i en hög).
- **UTFORSKA I NYA UTSEENDET (ägarbeslut, släppt 2026-12-02)**: på telefon har `/produkter` INGET sidhuvud (ingen
  logga, nyhetsknapp eller inloggningsikon) — bara den långa sökrutan med filterknappen i. Sidhuvudet döljs per rutt
  med `hidesMobileSiteHeader` (`lib/subpage-routes.ts`, vaktat i `subpage-routes.test.ts`); bred skärm har kvar
  sidhuvudet. Inloggning nås via Mer, nyheter via Mer-raden "Nyheter och evenemang" (samma spak som headerknappen).
  Snabbraden är ord med turkos linje under de aktiva (samma val och ordning som förut). ⛔ Ingen antalsrad
  ("N produkter · Bäst matchning") under den — ägaren tog bort den 2026-12-02; antalet står bara i sökläget.
  Produktkortet (`product-card.tsx`, DELAS med setsidor, liknande produkter och sökträffar): klockan som glascirkel
  uppe till höger, plus nere till höger, lagret som prick + ord, slutsålt = grå ring + "Slut" + grått pris.
  Arken (sortera/filtrera, pris, språk, kortspel, set, klockans håll-in-ark) delar `explore-sheet.tsx`: bottenark på
  telefon, panel till höger på bred skärm. ⛔ SET-FILTRET fungerar som förut (flerval, engelska/japanska, eror,
  loggor, ägda/totalt) — bara utseendet är nytt; ägaren saknade det på canvasen, ta aldrig bort det.
  Klockans håll-in-ark: brytarna verkar direkt och "Klar" stänger (förut valde man rad och bekräftade).
  Prov: `work/autoscan/e2e-utforska.mjs` (72 kontroller mot lokalt sådda produkter, `local-utforska-seed.ts`).
- **MENYRADEN = "ÖN" (ägarbeslut 2026-12-01, canvasens A · Ö)**: en rundad glasö mitt i nederkanten, bara så bred som
  sitt innehåll. Platsen man står på breddas och får sitt NAMN bredvid ikonen (turkos på en ljusare platta); de andra
  är bara ikoner (44 px). `components/layout/bottom-tabs.tsx`. ⛔ Höljet (`nav`) spänner över hela bredden men har
  `pointer-events-none` — bara ön tar tryck, så sidan bredvid den går att trycka på. ⛔ Fingerdraget mäts mot flikarnas
  lägen NÄR GESTEN BÖRJADE (`tabAt`): den valda fliken är bredare, så rutorna flyttar sig under draget. Höjden är
  oförändrad (56 px) ⇒ `--bottom-tabs-space` orörd. Namnet i raden är `Nav.collection` ("Samling"), inte den äldre
  `Nav.portfolio`. `data-tour="tab-<key>"` sitter kvar (turen + "+1"-animationen letar efter `tab-portfolio`).
  Prov: `work/autoscan/e2e-meny.mjs` (390/360/320 px: ryms, rätt namn, ≥ 44 px, tryck byter sida).
- **GLID OCH SVEP BARA PÅ TELEFON (ägarbeslut 2026-12-01)**: bred skärm (`lg`, 1024 px) byter sida som en webbsida —
  även med pekstöd. Felet: domen frågade bara efter touch (`pointer: coarse` / `navigator.maxTouchPoints > 0`), så en
  dator med pekskärm fick inglidningen och produkt-overlayn. Domen bor i `lib/swipe-navigation.ts`
  (`swipeNavigationAllowed`, testad) och läses vid HÄNDELSEN på fyra ställen: kopian (`captureRouteSwipeSnapshot` —
  ingen kopia = ingen inglidning), `openProductOverlay`, overlayns klickfångst och SwipeBacks touchstart.
  ⛔ Ny glid-/svepyta ⇒ samma dom, aldrig ett eget touch-prov. Prov: `work/autoscan/e2e-desktop-no-swipe.mjs`
  (bred skärm med pekstöd + telefon; faller på koden före ändringen).
- **SVEPETS FLYT (2026-11-30, ägaren: "a little laggy and low fps" Utforska → produkt → tillbaka; han BAD om passet)**.
  Utseendet är oförändrat (samma parallax, rundad kant, oskärpa); det som ändrades är arbetet bakom. ⛔ Håll kvar:
  (1) **Kopian tar bara med det som syns** (`cloneVisible` i `route-swipe-snapshot.tsx`): kort/rader utanför skärmen
  blir tomma ytor i samma storlek — 5–10× färre element (setsida 4 525 → ~450). ⛔ Bara barn i RUTNÄT/FLEX får bytas:
  i blockflöde faller ett barns marginaler igenom föräldern (`SubpageHeader`s `-mt-6 mb-4`) och en tom yta flyttar
  resten 8 px. Domen tas per element, aldrig på föräldern (helsidesvyer är `fixed` i en förälder utan höjd).
  (2) **Kopian minns rullägen** (`data-swipe-scroll-top/left` → `restoreUnderlayScroll`) och läggs ut med `top`, aldrig
  transform (`mountShellCopy`) — förut visade kopian av en rullad helsidesvy (setsida, tråd) FEL läge och hoppade när
  svepet var klart. (3) **Kopian är en stillbild** (`[data-swipe-back-underlay] *` i globals.css): ingen animation,
  övergång, oskärpa eller eget lager inuti. (4) **Produktvyn**: kopian ligger färdigritad hela tiden produkten är
  öppen (förut lades den ut + ritades vid VARJE touchstart, även en rullning); inglidningen = tre CSS-animationer i
  samma bildruta (`data-page-enter`: produkt, kopia, nedtoning) i stället för en JS-startad övergång två rutor senare;
  ingen React-omritning av produkten när animationen landar. ⛔ Inget arbete i touchstart. (5) **Svepet räknas från
  riktningslåset** (`startX = t.clientX` vid låset; produktvyn, SwipeBack, skannern) — förut stod vyn still 8–10 px
  och hoppade ikapp fingret. (6) **Jämn radie på framkanten** (`roundLeadingEdge` i page-motion; olika hörn = mask per
  bildruta i iOS), nedtoningen på eget lager. Vaktat av `tests/unit/swipe-underlay.test.ts`.
  Prov: `work/autoscan/clone-fidelity.mjs` (kopian mot den riktiga sidan, bildpunkt för bildpunkt, mot scoutr.se —
  ≤ 0,03 % på Utforska/Set/setsida/guider) + `clone-debug.mjs` (var i trädet en avvikelse börjar).
  ⛔ Datorns webbläsare kan inte mäta telefonens kostnad (240 fps och noll ommålning redan FÖRE passet) — domen är
  ägarens telefon. Inte gjort (kräver hans ord): stänga av flikradens oskärpa under svepet.
