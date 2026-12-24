/**
 * Notifikationer och utskick av väntande alerts.
 * Respekterar användarens notificationSettings ({email, push, discord}).
 */
import { AlertStatus, AlertType, StockStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { sendMail, isPermanentMailError } from "@/lib/mailer";
import { maskError } from "@/lib/log-mask";
import { sendPush } from "@/lib/push";
import { newListingEmail, preorderEmail, priceAlertEmail, releasedEmail, restockAlertEmail, withEmailNote } from "@/emails/templates";
import { alertDueWhere, freeDelayMinutes, freeDelayNotice } from "@/lib/free-restock-alert";
import { NON_RETAIL_SOURCE_NAMES } from "@/services/products";
import { isDirectOfferUrl } from "@/lib/marketplace-urls";
import { previewAllowedFor } from "@/lib/feature-preview";
import { pushAlertUrl } from "@/lib/push-alert-url";
import { sendAlertDm, type AlertDmPricing } from "@/lib/discord-dm";
import { loadTraderaSoldStats } from "@/services/tradera-sold-stats";
import { isPro } from "@/lib/plan";
// ⛔ Delad läsare (samma defaultvärden som förut: email=true, push=false).
// Fanns i tre handskrivna kopior — se src/lib/notification-settings.ts.
import { parseNotificationSettings as parseSettings, type PushTarget } from "@/lib/notification-settings";

const MAX_RETRIES = 3;
// ⛔ `||`, ALDRIG `??`: en TOM sträng är det verkliga felläget, inte `undefined`. En
// odefinierad men SATT variabel i Actions gör `??` till en no-op, och då byggs varje
// djuplänk i restock-/prisfallslarmen som `/produkter/...` utan värd — trasiga länkar i
// mejl som redan lämnat huset. Samma tomsträngsbugg dödade veckobrevet 2026-08-16.
// Den här filen kör i scrape-all MED variabeln injicerad — se
// tests/unit/env-empty-string-guard.test.ts.
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://scoutr.se";

/** Bygger e-postinnehåll för en alert baserat på typ. */
async function buildAlertEmail(alert: {
  type: AlertType;
  message: string;
  productId: string | null;
  retailerId: string | null;
  storeListingId: string | null;
  fromStatus: StockStatus | null;
  toStatus: StockStatus | null;
  /** Setnamn när larmet kom via en set-bevakning → mallen förklarar varför. */
  reasonSetName: string | null;
  /** Prislarmets eget pris (öre) — ETT tal i rad, mejl och push. null = äldre/lagerlarm. */
  priceOre: number | null;
  user: { name: string };
}): Promise<{ subject: string; html: string; text: string }> {
  // Feed-först-larm (ny produkt/restock utanför katalogen) — bygg mejlet från den
  // råa annonsen och länka DIREKT till butiken (ingen Scoutr-produktsida finns).
  if (alert.storeListingId) {
    const listing = await prisma.storeListing.findUnique({
      where: { id: alert.storeListingId },
      include: { retailer: { select: { name: true, logoUrl: true } } },
    });
    if (listing) {
      // Ingen Scoutr-produktsida finns för en feed-först-annons ⇒ ingen "Jämför"-länk.
      const media = { imageUrl: listing.imageUrl, storeLogoUrl: listing.retailer.logoUrl };
      const args = [
        alert.user.name,
        listing.title,
        listing.retailer.name,
        listing.url,
      ] as const;
      // Förhandsbokning känns igen på annonsens lagerstatus, inte AlertType (den
      // lagras som NEW_LISTING). Köpbar nu, levereras vid release → egen copy.
      const price = listing.price ?? undefined;
      if (listing.stockStatus === "PREORDER") {
        return preorderEmail(...args, price, alert.reasonSetName, media);
      }
      // Släpp: annonsen STOD på förhandsbokning när larmet skapades och är nu i lager.
      if (alert.fromStatus === StockStatus.PREORDER) {
        return releasedEmail(...args, price, alert.reasonSetName, media);
      }
      return alert.type === AlertType.NEW_LISTING
        ? newListingEmail(...args, price, alert.reasonSetName, media)
        : restockAlertEmail(...args, price, alert.reasonSetName, media);
    }
  }
  if (alert.productId) {
    const product = await prisma.product.findUnique({
      where: { id: alert.productId },
      include: {
        offers: {
          // ⛔ > 0, inte "not null": 0 kr är inget pris (defekt 6 mejlade "0 kr").
          where: { price: { gt: 0 } },
          orderBy: { price: "asc" },
          take: 10,
          include: { retailer: true },
        },
      },
    });
    if (product) {
      const productUrl = `${APP_URL}/produkter/${product.slug}`;
      if (alert.type === AlertType.PRICE_DROP || alert.type === AlertType.PRICE_TARGET) {
        // ETT PRIS: larmets eget (Alert.priceOre), aldrig "billigaste offer vid
        // utskicket" — det gav tre olika tal för samma larm (defekt 3). Länken går till
        // larmets EGEN butik (retailerId) när den har en direktlänk, annars till den
        // billigaste köpbara direktlänken, annars vår produktsida. Aldrig 0 kr: ett
        // äldre larm utan sparat pris får ett mejl UTAN prisrad.
        const alertOffer = alert.retailerId
          ? await prisma.offer.findFirst({
              where: { productId: product.id, retailerId: alert.retailerId, price: { gt: 0 } },
              include: { retailer: true },
              orderBy: { price: "asc" },
            })
          : null;
        const buyable =
          product.offers.find((o) => o.stockStatus === StockStatus.IN_STOCK && isDirectOfferUrl(o.url)) ?? null;
        const offer = alertOffer && isDirectOfferUrl(alertOffer.url) ? alertOffer : buyable;
        const price = alert.priceOre ?? (offer?.price && offer.price > 0 ? offer.price : null);
        return priceAlertEmail(alert.user.name, product.title, price, offer?.url ?? productUrl, {
          kind: alert.type === AlertType.PRICE_TARGET ? "target" : "drop",
          storeName: offer?.retailer.name ?? null,
          imageUrl: product.imageUrl,
          storeLogoUrl: offer?.retailer.logoUrl ?? null,
          foilioUrl: productUrl,
        });
      }
      const bestOffer = product.offers[0];
      if (alert.type === AlertType.RESTOCK) {
        // Restock = butiks-händelse. Länka DIREKT till butiken som fick lager igen
        // (alert.retailerId) — hämtad med EGEN fråga, inte ur prisfönstret ovan:
        // `product.offers` är de 10 BILLIGASTE prissatta offersen, och den
        // restockande butiken ligger ofta utanför det fönstret (mätt 2026-08-11:
        // 10 av 22 restock-mejl visade fel butik). Reserv = billigaste butik i
        // lager. Aldrig Cardmarket/Tradera (de utlöser inte restock-larm) — det
        // sista `bestOffer`-fallet var precis den läckan: CM är oftast billigast
        // och stod som avsändare i mejlet. Hellre vår produktsida än fel källa.
        const alertOffer = alert.retailerId
          ? await prisma.offer.findFirst({
              where: { productId: product.id, retailerId: alert.retailerId },
              include: { retailer: true },
            })
          : null;
        const retailOffer =
          alertOffer ??
          product.offers.find(
            (o) =>
              o.stockStatus === "IN_STOCK" &&
              !NON_RETAIL_SOURCE_NAMES.includes(o.retailer.name)
          ) ??
          null;
        // RESTOCK täcker tre olika besked — mallen väljs på lagerövergången, inte på
        // offerns status HÄR (den hann redan bli det nya läget under skanningen).
        // Saknas övergången (larm från före kolumnerna) → påfyllning, som förut.
        // ⛔ PRODUKTSIDAN, INTE KORGEN (ägarbeslut 2026-09-17): korglänken är Pro-pushens
        //    försprång (pushAlertUrl); mejlet länkar till butikens produktsida.
        const args = [
          alert.user.name,
          product.title,
          retailOffer?.retailer.name ?? "en återförsäljare",
          retailOffer?.url ?? productUrl,
          retailOffer?.price ?? undefined,
        ] as const;
        const media = { imageUrl: product.imageUrl, storeLogoUrl: retailOffer?.retailer.logoUrl ?? null, foilioUrl: productUrl };
        if (alert.toStatus === StockStatus.PREORDER)
          return preorderEmail(...args, alert.reasonSetName, media);
        if (alert.fromStatus === StockStatus.PREORDER)
          return releasedEmail(...args, alert.reasonSetName, media);
        return restockAlertEmail(...args, alert.reasonSetName, media);
      }
      if (alert.type === AlertType.NEW_LISTING) {
        // Ny produkt i lager = butiks-händelse. Mejlet länkar DIREKT till butikens
        // egen produktsida (som RESTOCK ovan), inte vår Scoutr-sida. Pushen länkar
        // fortfarande till vår produktsida (se sendAlertPush). PREORDER lagras som
        // NEW_LISTING → välj copy på offerns lagerstatus. Samma regel som RESTOCK:
        // larmets egen butiks-offer hämtas med egen fråga (prisfönstret ovan kan
        // sakna den), och reserven är en BUTIK i lager — aldrig `offers[0]`, som
        // oftast är Cardmarket.
        const listingOffer =
          (alert.retailerId
            ? await prisma.offer.findFirst({
                where: { productId: product.id, retailerId: alert.retailerId },
                include: { retailer: true },
              })
            : null) ??
          product.offers.find(
            (o) =>
              o.stockStatus === "IN_STOCK" &&
              !NON_RETAIL_SOURCE_NAMES.includes(o.retailer.name)
          ) ??
          null;
        const storeName = listingOffer?.retailer.name ?? "en butik";
        const args = [alert.user.name, product.title, storeName, listingOffer?.url ?? productUrl, listingOffer?.price ?? undefined] as const;
        const media = { imageUrl: product.imageUrl, storeLogoUrl: listingOffer?.retailer.logoUrl ?? null, foilioUrl: productUrl };
        return listingOffer?.stockStatus === StockStatus.PREORDER
          ? preorderEmail(...args, alert.reasonSetName, media)
          : newListingEmail(...args, alert.reasonSetName, media);
      }
    }
  }
  // Generiskt fallback-mejl
  return {
    subject: "Avisering från Scoutr",
    html: `<p>Hej ${alert.user.name}!</p><p>${alert.message}</p>`,
    text: `Hej ${alert.user.name}!\n\n${alert.message}`,
  };
}

/** Discord hämtar miniatyren själv och följer bara absoluta URL:er (/api/cm-image/… görs absolut). */
function absoluteImageUrl(url: string | null): string | null {
  if (!url) return null;
  return url.startsWith("/") ? `${APP_URL}${url}` : url;
}

/** Larmet som pushen OCH Discord-DM:et visar. */
type NoticeAlert = {
  userId: string;
  type: AlertType;
  message: string;
  fromStatus: StockStatus | null;
  toStatus: StockStatus | null;
  retailerId?: string | null;
  product: { id: string; slug: string } | null;
  storeListing: { url: string } | null;
  user?: { role?: string | null; email?: string | null } | null;
  /** Fördröjt gratislarm → raden om Pro läggs sist i notisen. */
  delayNote?: string | null;
  /** Vart restock-pushen leder (notificationSettings.pushTarget). */
  target?: PushTarget;
};

/**
 * Rubrik, text och länk för ett larm — EN definition för push och Discord-DM, så de
 * aldrig säger olika saker om samma Alert-rad. `url` kan vara relativ (/produkter/…).
 */
async function buildAlertNotice(alert: NoticeAlert): Promise<{ title: string; body: string; url: string | undefined }> {
  // Samma tre lager-besked som mejlet (buildAlertEmail) — pushen får inte säga
  // "Åter i lager" om mejlet säger "Nu släppt".
  const title =
    alert.type === AlertType.RESTOCK
      ? alert.toStatus === StockStatus.PREORDER
        ? "Öppen för förhandsbokning!"
        : alert.fromStatus === StockStatus.PREORDER
          ? "Nu släppt!"
          : "Åter i lager!"
      : alert.type === AlertType.NEW_LISTING
        ? "Ny produkt i lager!"
        : alert.type === AlertType.PRICE_TARGET
          ? "Målpris nått!"
          : alert.type === AlertType.PRICE_DROP
            ? "Prisfall!"
            : "Prislarm";
  // Katalogprodukt → in-app-sida; feed-först-larm (ingen produkt) → butikens annons-URL
  // (klienten öppnar http-länkar externt, som mejlets "Till produkten"-knapp).
  // Restock DIREKT till butiken (push-alert-url.ts) — förhandsvisning tills
  // FEATURE_PUSH_TO_STORE_PUBLIC=1 (feature-preview.ts). Butikens offer hämtas
  // med egen fråga av samma skäl som i mejlet: prisfönstret saknar ofta den.
  const toStore = previewAllowedFor("PUSH_TO_STORE", alert.user);
  const storeOffer =
    toStore && alert.product && alert.retailerId
      ? await prisma.offer.findFirst({
          where: { productId: alert.product.id, retailerId: alert.retailerId },
          select: { url: true, cartUrl: true },
        })
      : null;
  const url = pushAlertUrl({
    type: alert.type,
    productSlug: alert.product?.slug ?? null,
    listingUrl: alert.storeListing?.url ?? null,
    storeUrl: storeOffer?.url ?? null,
    cartUrl: storeOffer?.cartUrl ?? null,
    toStore,
    target: alert.target,
  });
  return { title, body: alert.delayNote ? `${alert.message} ${alert.delayNote}` : alert.message, url };
}

/** Skickar en alert som native push till användarens enheter (om någon finns). */
async function sendAlertPush(alert: NoticeAlert): Promise<void> {
  const tokens = await prisma.pushToken.findMany({
    where: { userId: alert.userId },
    select: { token: true },
  });
  if (tokens.length === 0) return;
  const notice = await buildAlertNotice(alert);
  const { invalidTokens } = await sendPush(tokens.map((t) => t.token), notice);
  if (invalidTokens.length > 0) {
    await prisma.pushToken.deleteMany({ where: { token: { in: invalidTokens } } });
  }
}

/**
 * Butik + pris + marknadsjämförelse för Discord-DM:et (2026-10-11: DM:et visade bara
 * "… finns i lager igen!" utan pris). Samma källor som mejlet: larmets EGEN butik
 * (retailerId) med egen fråga, prislarmets sparade `Alert.priceOre` före offerns pris,
 * och för feed-först-larm annonsen själv. Marknadsvärdet är BARA ett CM-värde
 * (`settledValueFromCm`), Tradera sålt samma median som kanalinlägget.
 * Kastar aldrig — null ⇒ DM:et går ut utan prisrader, som förut.
 */
async function buildAlertDmPricing(alert: {
  type: AlertType;
  retailerId: string | null;
  storeListingId: string | null;
  priceOre: number | null;
  product: { id: string; settledValueOre: number | null; settledValueFromCm: boolean } | null;
}): Promise<AlertDmPricing | null> {
  try {
    if (!alert.product && alert.storeListingId) {
      const listing = await prisma.storeListing.findUnique({
        where: { id: alert.storeListingId },
        select: { price: true, retailer: { select: { name: true } } },
      });
      if (!listing) return null;
      return {
        storeName: listing.retailer.name,
        priceOre: listing.price && listing.price > 0 ? listing.price : null,
        marketValueOre: null,
        soldMedianOre: null,
        soldCount: null,
      };
    }
    if (!alert.product) return null;
    const product = alert.product;
    const offer = alert.retailerId
      ? await prisma.offer.findFirst({
          where: { productId: product.id, retailerId: alert.retailerId },
          select: { price: true, retailer: { select: { name: true } } },
          orderBy: { price: "asc" },
        })
      : null;
    const isPriceAlert = alert.type === AlertType.PRICE_DROP || alert.type === AlertType.PRICE_TARGET;
    const offerPrice = offer?.price && offer.price > 0 ? offer.price : null;
    const priceOre = isPriceAlert ? (alert.priceOre ?? offerPrice) : offerPrice;
    const sold = (await loadTraderaSoldStats([product.id])).get(product.id) ?? null;
    return {
      storeName: offer?.retailer.name ?? null,
      priceOre,
      marketValueOre:
        product.settledValueFromCm && product.settledValueOre && product.settledValueOre > 0
          ? product.settledValueOre
          : null,
      soldMedianOre: sold?.medianOre ?? null,
      soldCount: sold?.count ?? null,
    };
  } catch (e) {
    console.warn("[notifications] DM-prisrader kunde inte byggas:", maskError(e));
    return null;
  }
}

/**
 * Skickar alla väntande alerts till användarens PÅSLAGNA kanaler (e-post och/eller
 * native push). Markerar SENT/FAILED och räknar omförsök (max 3).
 */
export async function dispatchPendingAlerts(): Promise<{ sent: number; failed: number }> {
  const pending = await prisma.alert.findMany({
    // ⛔ Bara rader vars tidpunkt passerat: gratiskontots restock-larm bär `notBefore`
    // (några minuter efter Pro) och ska ligga kvar som PENDING tills dess.
    where: { status: AlertStatus.PENDING, retryCount: { lt: MAX_RETRIES }, ...alertDueWhere(new Date()) },
    include: { user: true, product: true, storeListing: { select: { url: true } } },
    take: 200,
    orderBy: { triggeredAt: "asc" },
  });

  let sent = 0;
  let failed = 0;

  for (const alert of pending) {
    const settings = parseSettings(alert.user.notificationSettings);
    // Fördröjt gratislarm: mejl OCH push säger att Pro fick det tidigare — det är
    // hela poängen med fördröjningen (free-restock-alert.ts).
    // ⛔ Bara restock-larm: ett PRISLARM med notBefore är nattens tysta timmar
    // (lib/quiet-hours.ts), inte gratiskontots fördröjning — det fick ALDRIG säga
    // "Pro-medlemmar fick det här för 240 min sedan".
    const isPriceAlert = alert.type === "PRICE_DROP" || alert.type === "PRICE_TARGET";
    const delayMin = isPriceAlert ? null : freeDelayMinutes(alert);
    const delayNote = delayMin == null ? null : freeDelayNotice(delayMin);
    try {
      // Studsad eller skräppostanmäld adress: aldrig ett mejl till (jobs/ses-suppression-sync.ts).
      // Push och Discord påverkas inte.
      if (settings.email && !alert.user.emailSuppressedAt) {
        const built = await buildAlertEmail(alert);
        const mail = delayNote ? withEmailNote(built, delayNote) : built;
        await sendMail({ to: alert.user.email, ...mail, lane: "alert" });
      }
      if (settings.push) {
        await sendAlertPush({ ...alert, delayNote, target: settings.pushTarget });
      }
      // PRO: samma larm som Discord-DM (lib/discord-dm.ts). Sist, och kastar aldrig —
      // ett fel här får inte göra larmet PENDING igen och skicka mejlet en gång till.
      // Pro dömer VID UTSKICKET: en Pro som fallit till Free slutar få DM direkt.
      if (settings.discord && alert.user.discordUserId && isPro(alert.user)) {
        const notice = await buildAlertNotice({ ...alert, delayNote, target: settings.pushTarget }).catch(() => null);
        if (notice) {
          const pricing = await buildAlertDmPricing(alert);
          await sendAlertDm(alert.user.discordUserId, {
            title: notice.title,
            body: notice.body,
            url: notice.url ? (notice.url.startsWith("/") ? `${APP_URL}${notice.url}` : notice.url) : null,
            imageUrl: absoluteImageUrl(alert.product?.imageUrl ?? null),
            pricing,
          });
        }
      }

      await prisma.alert.update({
        where: { id: alert.id },
        data: { status: AlertStatus.SENT, sentAt: new Date() },
      });
      sent++;
    } catch (err) {
      // ⛔ FÖRSÖK ALDRIG OM ETT PERMANENT FEL. Ogiltig mottagare, avvisad domän
      // eller trasig payload (4xx från Resend) blir inte rätt av tre försök —
      // varje försök är ännu en hård studs som skadar scoutr.se:s avsändarrykte,
      // och ett bränt rykte tar med sig ALLA larmmejl, inte bara det här.
      // Övergående fel (5xx, timeout, nät) behåller trappan på tre försök.
      const permanent = isPermanentMailError(err);
      // Sätts till taket så att urvalsfrågan (retryCount < MAX_RETRIES) aldrig
      // plockar upp posten igen — statusen ensam är inte det som filtrerar.
      const newRetryCount = permanent ? MAX_RETRIES : alert.retryCount + 1;
      await prisma.alert.update({
        where: { id: alert.id },
        data: {
          retryCount: newRetryCount,
          // Behåll PENDING tills max antal omförsök nåtts
          status: newRetryCount >= MAX_RETRIES ? AlertStatus.FAILED : AlertStatus.PENDING,
        },
      });
      failed++;
      // ⛔ Aldrig rått: scrape-all, cardmarket-refresh och hot-card-refresh skriver det här i en publik logg.
      console.error(
        `[notifications] Kunde inte skicka alert ${alert.id}${permanent ? " (permanent fel — inga omförsök)" : ""}:`,
        maskError(err)
      );
    }
  }

  return { sent, failed };
}
