---
paths:
  - "src/lib/collection-lots.ts"
  - "src/lib/purchase-price.ts"
  - "src/services/collection.ts"
  - "src/app/samling/**"
  - "src/lib/set-denominator.ts"
  - "src/services/set-portfolio.ts"
  - "src/services/set-completion.ts"
  - "src/app/[locale]/(app)/samling/**"
  - "src/app/[locale]/(portfolio)/samling/**"
  - "src/lib/portfolio-limit.ts"
  - "src/lib/portfolios-client.ts"
  - "src/services/portfolios.ts"
  - "src/app/api/portfolios/**"
  - "src/components/features/portfolio-*.tsx"
---
# Samlingen: EN yta för telefon och bred skärm (2026-12-01)

Ägaren valde upplägg **B-2** på canvasen (raderna "Samlingen" och "Samlingen på bred skärm", källor
`work/app-redesign-canvas/tpl/col.*`). Den gamla vyn (rutnät med Sälj-knappar, nyckeltalskort, pärmbrickor,
gästsidan med fördelslistan) är BORTTAGEN — det finns ingen spak och ingen andra yta att hålla i takt.

- **VÄRDEKÄLLAN CARDMARKET/TRADERA (Pro, ägarbeslut 2026-12-05)**: växeln under "Totalt värde" räknar HELA sidan
  (totalen, korten, vinsten, procenten, grafen) i Tradera-värde = medianen av Tradera-SÅLT 90 dygn
  (`Product.settledTraderaOre`/`settledTraderaSales`, fryst av `settleTraderaValues` i nattens settle-steg). Valet bor i
  kakan `scoutr_value_source`, planen avgör (`effectiveValueSource` — gratis ⇒ Cardmarket, växeln öppnar Pro-arket).
  En post utan godkänd median BEHÅLLER Cardmarket och märks "CM" (ägarens val). ⛔ `acceptTraderaValue`: < 3 affärer
  räknas bara inom 3× Cardmarket — mätt 46 % av ägda produkter > 3× ifrån, 1–2 affärer långt ifrån var felmatchningar;
  billiga kort HÖGT på Tradera med ≥ 3 affärer är Traderas riktiga golv och står kvar. Grafen i Tradera-läget läser
  `TraderaValueSnapshot` (bara ÄGDA produkter, en punkt per natt sedan 2026-12-05) och börjar den första natten —
  aldrig bakåtdiktad. Slabbar värderas på sina graderade affärer i båda lägena. Prov: `work/autoscan/e2e-tradera-value.mjs`.
- ⛔ **HELA YTAN RITAS AV `samling-v2.tsx`** (+ `samling-v2-card-sheet.tsx`, `samling-v2-panel.tsx`, ren logik i
  `samling-v2-logic.ts`, raderna byggs av `toCollectionRows` i `collection-row.ts`).
  **Telefon**: pärmen som EN knapp överst (→ arket Pärmar), flikarna Samling · Set · Sålt, värdet med två tal
  under (periodens förändring | Vinst — tryck öppnar uppdelningen), top movers, sök + sortering + Välj, tre kort
  i bredd med värde och vinst per kort (kr + procent). **Bred skärm (lg)**: pärmarna i en vänsterspalt, värdet
  bredvid kurvan, periodens förändring + Vinst till höger på verktygsraden (⛔ inga top movers på bred skärm,
  ägaren 2026-12-01), sex kort i bredd, Välj flera = en rad som svävar nederst — krysset (överst och i raden)
  eller Esc lämnar läget.
  ⛔ Sajtens sidhuvud är ORÖRT på bred skärm (ägaren: "the layout stays the same … in the header"); på telefonen
  göms det (`data-mobile-site-header` + en `<style>` i sidan och i `loading.tsx` — skelettet ritas innan sidan
  vet vem som tittar, och ett skelett i en annan form blinkar förbi).
- ⛔ **ARK I TELEFONEN = PANEL TILL HÖGER PÅ BRED SKÄRM** (`SamlingSheet`): samma innehåll, bara platsen skiljer.
  Lagret (`SamlingSheetLayer`) tar bara emot tryck när något är öppet — `pointer-events` ÄRVS, och `V2Sheet`s
  bakgrund sätter ingen egen när den är öppen. På bred skärm börjar lagret under sidhuvudet.
- ⛔ **KORTETS ARK HAR INGEN SPARA-KNAPP**: ändringarna (skick, köpt för, gradering, pärm, borttagning) skrivs
  när arket stängs, med samma `planCopyEdits` som förr. Pärmen är KÖPETS (alla exemplar ur samma köp följer
  med). Stjärnan skrivs direkt. "Redigera" i väljläget öppnar samma ark för allt som valts.
- **TOP MOVERS (bara telefonen) = lyft som betyder något** (`pickMovers`, ägaren 2026-12-01: "the numbers don't
  look good"): lyftet räknas i KRONOR, minst 20 kr OCH 5 % på sju dagar, störst lyft först, högst två. Förut
  rangordnades på procent ensamt och ett kort för 3 kr låg överst med "+50 %". Brickan har tre EGNA rader (namn,
  +kr, +%) — inget tal delar rad med ett annat, så inget kapas. Klarar inget kort gränsen visas ingen rad.
- **DELNINGSARKET**: `ShareCardPanel look="v2"` — bildens plats är reserverad från första rutan (arket glider upp
  i sin slutliga höjd), ingen hjälprad, glasknapp "Länk" + vit "Dela bild". Innehållet ligger kvar medan arket
  glider ned (`shareLive`) och tas bort först när det är nere. Övriga delningsytor har gamla utseendet kvar.
- **FAVORITER** = `CollectionItem.favorite` (migration `20261201100000`), per KÖP i databasen men per VARA i
  ytan (stjärnan sätter alla köp av samma kort). Bara visning + sorteringen "Favoriter först", aldrig värde.
- **Belopp**: hela kronor från 100 kr, ören under det (`v2Price`) — bara visning, allt räknas i öre.
  Värdet i arket följer skicket medan man ändrar (`liveUnitValue`, samma procenttabeller).
- **SETSIDAN I SAMLINGEN** = `/samling/set/<setets id>` (`set/[id]/page.tsx` + `samling-set-view.tsx`), öppnas
  från fliken Set: varje kort i nummerordning, de man HAR i färg och de man SAKNAR gråa; Alla · Har · Saknar;
  Kort · Master set (en ruta per tryckning vi listar, RH = reverse holo). Talen är `getSetCompletion` — samma
  som stapeln på `/sets/[id]`. Ett kort man har öppnar kortets ark, ett man saknar öppnar kortvyn. Rutten står
  i `lib/subpage-routes.ts` och `lib/swipe-back-routes.ts` (sidbytet). Den publika `/sets/[id]` är orörd.
- **SAMLA UTAN KONTO** (tavlorna G-B/G-C): en gäst som skannat kort får behålla dem PÅ TELEFONEN
  (`lib/guest-collection.ts`, localStorage `foilio:guest-collection:v1`). ⛔ Inget skrivs till servern för en
  gäst; värdet är ögonblicksbilden från skanningen. Skannerns "Lägg till" sparar lokalt för gäst (kvotsvaret
  bär `collect`); `/samling` utloggad ritar `samling-guest.tsx`. ⛔ Exemplet bakom rubriken är bara kortBILDER —
  aldrig ett påhittat värde. `GuestCollectionImport` (rot-layouten) flyttar in korten vid inloggning.
- ⛔ **BORTTAGET MED GAMLA VYN (ägaren bad om att den togs bort)**: "Lägg till manuellt" (bred skärm, med fritext
  och inköpsdatum) — kort läggs till via Utforska eller skannern. "Exportera CSV" finns kvar i vänsterspalten.
  `FEATURE_SAMLING_V2_PUBLIC` läses inte längre (variabeln ligger kvar i Railway + `railway.ts` tills den städas).
- Prov (riktiga sidan, lokal provsamling): `work/autoscan/e2e-samling-v2.mjs` (telefon), `e2e-samling-set.mjs`
  (bred skärm + setsidan), `e2e-samling-gast.mjs` (gäst). Enhetstest: `samling-v2-logic`, `guest-collection`.

# Pärmar: EN samling, flera etiketter (2026-09-21)

- **EN PÄRM ÄR EN ETIKETT PÅ POSTEN, INTE EN EGEN SAMLING.** `Portfolio` (namn, `isPublic`, `isDefault`) +
  `CollectionItem.portfolioId`. Totalvärde på "Alla", set-komplettering, utmärkelser och veckobrevet räknar
  fortfarande över ALLA poster per `userId` — en privat pärm är fortfarande ens kort. Pärmen styr (1) vad
  `/samling` visar när den väljs (`?parm=<id>`: värde, graf, vinst, topplista och rutnät följer valet, set-fliken
  aldrig) och (2) om posterna syns på den publika profilen (`PortfolioPane` visar bara offentliga pärmar, en
  sektion per pärm; `ask-item` kräver att POSTENS pärm är offentlig).
- **OFFENTLIG/PRIVAT-REGLAGET SITTER I RUBRIKRADEN (2026-10-05)** (`PortfolioManageButton`): mål = vald pärm,
  eller den ENDA pärmen när kontot bara har en (ingen "Alla"-chip ⇒ inget valt; förut syntes knappen inte alls
  och en medlem skapade en tom pärm bara för att nå reglaget — hans 41 kort låg kvar i den privata standardpärmen
  och vännen såg "inga objekt"). På "Alla" öppnar den `PortfolioVisibilitySheet` (ett reglage per pärm). En tom
  pärm som slås offentlig får en rad om att profilen inte visar något.
- ⛔ **STANDARDPÄRMEN ÄR `portfolioId = NULL` PÅ POSTEN.** Raden med `isDefault` finns (kan döpas om och
  publiceras, aldrig raderas) men dess poster bär null. Därför fick inga skrivvägar (CSV-import, skanner-confirm,
  publikt API, seed) ändras och ingen backfill göras. `portfolioItemWhere()` / `portfolioIdForWrite()` i
  `lib/portfolio-limit.ts` är de ENDA översättningarna pärm ↔ where/skrivvärde. Radera en pärm ⇒ FK `SetNull` ⇒
  posterna faller tillbaka i standardpärmen, aldrig bort. `addCollectionItem` stackar bara inom SAMMA pärm.
- ⛔ **`User.isPublicCollection` ÄR EN SPEGEL** = "minst en pärm är offentlig", skriven av `syncUserPublicFlag`
  i `services/portfolios.ts`. Profilsidans `canSee`, adminens chip, GDPR-exporten och `PATCH /api/users/me`
  (native-klienter: slår om ALLA pärmar) läser den. Skriv den aldrig direkt.
- **TAK 1 GRATIS / 5 PRO (ägarbeslut 2026-09-21, inte 2/5)**: den andra pärmen är gratiskontots första
  organiserings-ögonblick = paywallen (403 + kod `PORTFOLIO_LIMIT` ⇒ `openPaywallOrNavigate`, källa
  `portfolio-limit`). En Pro som fallit till Free behåller sina pärmar och kan lägga kort i dem — bara NYA nekas.
  Talen står i `Pricing.specRows` på båda språken; `tests/unit/portfolio-limit.test.ts` vaktar. "+"-chipen visas
  ALLTID (även för gratis) — paywallen ska förklara, inte en saknad knapp.
- **VÄLJAREN**: `PortfolioChips` (samma chip-form som skick-chipsen) i skannerns granskningsvy ("Lägger till i"),
  snabbtilläggsarket (bara när kontot har > 1 pärm) och desktopformuläret (select). Senast valda pärm minns per
  enhet (`foilio:portfolio:last`); `lib/portfolios-client.ts` cachar listan 5 min och invalideras vid varje
  skrivning. Mobilens väljläge har "Flytta" (PATCH `portfolioId` per POST, null = standard).

# Samlingen: poster, inköpspris och värde

- **SAMLINGEN LAGRAR POSTER (LOTS), VISAR SNITT (ägarbeslut 2026-08-02)**: köper man samma kort två gånger till
  OLIKA pris blir det TVÅ `CollectionItem`-rader, var och en med sitt pris och datum; gränssnittet slår ihop dem
  till EN rad med totalantal och snittpris (hopfällbar, lotsen syns när man fäller ut). `addCollectionItem`
  stackar därför bara när priset är IDENTISKT (`null` matchar `null`) — förut stackade den alltid och skrev bara
  `quantity`, så ett andra köp till annat pris fick sitt inköpspris **tyst kastat**. Ren, testad logik i
  `src/lib/collection-lots.ts` (`groupLots`, `canStackOnto`, `lotKey`).
  **VARFÖR INTE ETT SNITT I DATABASEN** — tre skäl, i fallande tyngd:
  (1) **Försäljningen kräver poster.** `Sale` ögonblicksbildar `purchasePriceOre`; säljer man ETT av tre exemplar
  köpta till olika pris finns inget "det" inköpspris att dra av under ett blandat snitt. En jämförbar app har
  exakt det felet och användarna klagar på det i recensionerna.
  (2) **Delvis data går inte att uttrycka.** Alla befintliga poster saknar pris med flit; "3 ex okänt + 1 ex à
  400" ryms inte i ett `purchasePrice`-fält utan att ljuga om de tre eller kasta de 400. `groupLots` returnerar
  därför `costedQuantity` vid sidan av `quantity`, och UI:t säger "snitt 400 kr · 1 av 4".
  (3) **Marknadskoll (2026-08-02, ~13 appar)**: varje app som BEVISLIGEN tänkt på frågan lagrar poster med datum
  per köp. De som staplar har aldrig dokumenterat vad ett andra köp gör — i hela kategorin finns inte ett enda
  omnämnande av "average cost", FIFO eller LIFO. ⛔ Ett snitt hade alltså inte varit "som alla andra"; det är en
  fråga ingen i kategorin besvarat högt.
  ⚠️ Skatt: om kort räknas som personliga tillgångar gör 50 000 kr-fribeloppet + 25 %-schablonen att ett
  snittanskaffningsvärde saknar skattemässig betydelse. Marknadsför det som en PRESTANDA-funktion, aldrig som
  hjälp med deklarationen.
- **INKÖPSPRIS + VINST/FÖRLUST (2026-08-02)**: `CollectionItem.purchasePrice` (öre) fanns redan — ingen migration.
  Ägarbeslut: priset är PER OBJEKT, och befintliga poster lämnas TOMMA (ingen backfill från `estimatedValue` — en
  påhittad anskaffningskostnad gör hela siffran till en lögn). ⛔ **Vinsten var fel**: `profit = totalValue −
  totalCost` drog de fåtal prissatta objektens kostnad från ALLA objekts marknadsvärde, så ett objekt utan
  kostnadsbas bidrog med hela sitt värde som "vinst". Nu `profit = costedValue − totalCost` över objekt som har
  BÅDE inköpspris och känt värde, och `profitExcludedCount` visas i UI:t så talet är ärligt. Har inget objekt en
  bas visas "–", aldrig "0 kr" (en nolla läser som "du går jämnt ut"). EN penningparser för hela appen:
  `src/lib/purchase-price.ts` (`parseKronorToOre`, tar både "," och ".", taket är int4).
- ⛔ **SAMLINGSVÄRDE = CARDMARKET FÖRST, lägsta direkta offer bara som RESERV (ägarbeslut 2026-09-22).**
  Domen bor i `src/lib/market-value.ts` (`productMarketValue` + `pickCardValue`, rena + testade) och används av
  `getCardValues`/`getProductValues` (`src/services/products.ts`), som i sin tur driver
  `computeCollectionValue`/`valueCollectionItems` (`src/services/collection.ts`) OCH skannerns `estimateCardValue`.
  Faller tillbaka på lagrat `estimatedValue` när live saknas. ⛔ **Det här är INTE produktsidans rubrikpris och
  får aldrig bli det**: rubriken svarar "vad kostar den billigast just nu" (där ÄR en Tradera-annons svaret),
  värdet svarar "vad är min samling värd". **VARFÖR**: värdet togs förut av `computeLowestPrice` över ALLA
  källor — mätt mot prod 2026-09-22 värderades 397 singlar av CardTrader och 243 av Tradera, och på 380
  produkter fanns en CM-offer som inte var lägst (Brock's Rhydon · Gym Heroes: 67 kr Tradera mot CM 327 kr;
  30th Celebration ETB: 799 kr Goblinen mot CM 1 500 kr). Utfallet avgjordes av vilken marknadsplats som råkade
  vara billigast. Det förklarade också takten ägaren såg: värdet räknas live per request ur `Offer`, så varje
  butiksskrapning och Tradera-svep flyttade det.
  ⛔ **FRUSET EN GÅNG PER NATT SEDAN 2026-10-05 (ägarbeslut: "portföljen ska uppdateras EFTER CM-refreshen")**:
  `settleCollectionValues` (`src/jobs/settle-collection-values.ts`) är ett steg i `cardmarket-refresh.yml` efter
  prissteget (implicit success — rött prissteg ⇒ gårdagens värde står kvar) och skriver `productMarketValue` till
  `Product.settledValueOre/FromCm/At` (bara ändrade rader). Läsarna går via `settledMarketValue`; `settledValueAt`
  null (ny produkt sedan natten) ⇒ live. Nattkörningen landar ~04–04:30 svensk tid och följer JOBBET, inte en
  klocka. Täcker samling, profil, graf-ankaret OCH skannerns uppskattning (samma tal överallt). Grafens HISTORIK
  skalas fortfarande med senaste snapshot, som hot-card-refresh kan skriva om på kvällen. ⛔ **CM-produkterna jämförs BARA med varandra** (`pickCardValue`)
  — "lägst av alla efter värdering" hade smugit tillbaka samma fel en nivå upp, via en syskonprodukt.
  ⛔ Reserven tas aldrig bort (nya set/JP utan CM-länk saknar CM-offer helt). Effekt vid påslaget: 505 av 3 002
  poster (16,8 %) bytte värde, totalvärdet över alla användare +12,3 %, 85 av 119 användare påverkade.


# Set-komplettering: TRE tal om ett set, och de blandas aldrig

Invarianterna bor i `src/lib/set-denominator.ts` — läs det filhuvudet först.

- **TRYCKT SET** = `CardSet.totalCards` = pokemontcg.io `printedTotal`. Talet på kortet ("12/84").
  ⛔ **ANVÄNDS ALDRIG SOM NÄMNARE.** 107 av 176 engelska set har secret rares ovanför det tryckta talet,
  och mot 84 blev en samlare med secret rares "120 av 84". Meningen är dessutom BÄRANDE på annat håll:
  skannern jämför numret den läst mot exakt den kolumnen och `cardNumberLabel` skriver ut den på varje
  produktkort. **Byt aldrig mening på `totalCards`** — lägg till en kolumn i stället, vilket är precis
  vad `totalCardsFull` är.
- **FULLT SET** = `max(totalCardsFull, vårt kortantal)`. Kompletteringens nämnare.
  ⛔ `max()`, inte "uppströms om det finns": mätt 2026-08-20 har SEX set FLER kort hos oss än
  pokemontcg.io:s `/sets.total` (sve +8, svp +4, sm10 +4, sm11 +1, smp +1, xy7 +1) — deras `total` är
  inaktuell för växande promo-/energiset. Åt andra hållet avslöjar `totalCardsFull` när VÅR lista är
  kortare (`catalogShort`), och då får UI:t aldrig säga "du äger alla kort".
- **MASTER SET** = antalet TRYCKNINGAR vi listar (`COUNT(DISTINCT (cardId, variantLabel))` över
  `SINGLE_CARD` med `hiddenAt IS NULL`).
  ⛔ **NÄMNAREN ÄR VÅR KATALOG, ALDRIG TCGdex `printingsTotal`.** Inte för att deras data är dålig, utan
  för att en nämnare användaren inte kan NÅ är en lögn om deras samling: äger man varenda tryckning vi
  säljer ska raden säga 100 %. TCGdex-talet används bara till noten "setet har 613 tryckningar — vi
  listar 333 av dem". Därför kan en lucka hos dem aldrig ge ett felaktigt PROCENTTAL hos oss.
  ⛔ Tryckningen bärs av `Product.variantLabel`, inte av `Card`. En samlingspost utan produkt (manuellt
  tillägg, CSV-import) räknas som den ORDINARIE tryckningen — att gissa en variant vore påhitt.

**0 betyder OKÄNT och returneras som `null`.** "0 av 0" och "0 %" är påståenden. De 95 japanska seten har
noll kort hos oss och får därför ingen stapel alls, hellre än en tom.

**SAMMA UTTRYCK I SQL SOM I JS.** Veckobrevet och achievement-svepet aggregerar över alla användare i råa
frågor och importerar `SET_FULL_TOTAL_SQL` från samma fil. Skriver man om det för hand säger mejlet ett tal
och set-fliken ett annat om samma set — och mejlet är det man tror på, för det kom först.

# Numeratorn läckte i sex månader (2026-08-20)

Poster som lagts till från en produktsida eller snabbtillägget bar bara `productId`; set-kompletteringen
frågar på `card: { setId }`. Mätt i prod: **196 poster hos 12 användare** räknades inte alls — stapeln på
`/sets/[id]` visade för lågt, tyst, för precis de användare som lägger till ur katalogen.
`addCollectionItem` fyller nu i `cardId` från produkten (i TJÄNSTEN, inte i klienterna, så native-appen och
det publika API:t täcks av samma fix).
⛔ **Den fixen KRÄVER att värderingen tar `productId` FÖRE `cardId`** (`valueCollectionItems`):
`getCardValues` undantar reverse-varianter med flit, så med kortet först börjar varje reverse-post värderas
som det ordinarie kortet i samma sekund som `cardId` fylls i. Bryt inte isär de två ändringarna.

# "Hit rates" / pull rates finns inte att visa ärligt

Utrett 2026-08-20. The Pokémon Company publicerar inga odds för fysiska boosters; den enda uppmätta källan
(TCGplayers per-set-artiklar) är varken maskinläsbar eller tillåten att återanvända och täcker ~20 av 174
set; de källor som har bred täckning skriver i sina EGNA förbehåll att talen är simulerade uppskattningar.
⛔ **Räkna aldrig `1 / (antal kort med sällsyntheten)`.** Det ser ut som odds och är meningslöst: paket sätts
samman från TRYCKARK, och "boostade" set (Prismatic Evolutions, Paldean Fates) är medvetet tätare och ser
identiska ut i en kortlista. Formeln vore mest fel exakt där användarna bryr sig mest.
Vi visar i stället `SetComposition` — setets faktiska sammansättning — med en SYNLIG rad som säger varför
inga dragodds visas. `tests/unit/set-composition.test.ts` har en regressionsspärr mot att någon lägger
tillbaka en oddsberäkning.

# Graderade poster: slab + värde på SÅLT (2026-10-15, Pro)

- ⛔ **VÄRDET ÄR SÅLT, ALDRIG BEGÄRT** (`gradedSoldValue`): median av de senaste ≤ 5 affärerna inom 365 d för SAMMA
  (produkt, bolag, betyg), eBay först, Tradera som reserv — en källa åt gången. Inga affärer ⇒ postens OGRADERADE värde
  och UI:t säger det. `OTHER` ("Övriga") får aldrig ett graderat värde. Kortpost utan produkt: tryckningen med flest affärer.
- ⛔ **Slabben följer inte råkortets CM-trend**: platt i värdegrafen, utesluten ur movers (`gradedValued`).
- Pro-grinden sitter i VÄRDERINGEN (`valueCollectionItemsDetailed({ graded })`) och i rutnätet (`isPro`), inte i
  skrivningen: gratis får spara gradering (säljarket/Tradera behöver den) och ser ett låst chip ⇒ förhandsvisande paywall.
