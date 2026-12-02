import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
/* eslint-disable @next/next/no-img-element */
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/format";
import { cardNumberLabel, productDisplayName, productMetaLabel } from "@/lib/product-display";
import { PriceChange } from "@/components/ui/price-change";
import { SafeImage } from "@/components/ui/safe-image";
import { CollectionQuickAdd } from "@/components/features/collection-quick-add";
import { WatchBell } from "@/components/features/watch-bell";
import { isSealedCategory } from "@/lib/product-category";
import {
  IconBookmark,
  IconCards,
  IconGem,
  IconGift,
  IconPackage,
  IconShield,
  IconSparkle,
  IconTrophy,
  type IconProps,
} from "@/components/ui/icons";

export const CATEGORY_LABELS: Record<string, string> = {
  SINGLE_CARD: "Singelkort",
  BOOSTER_BOX: "Booster Box",
  BOOSTER_PACK: "Booster Pack",
  ETB: "Elite Trainer Box",
  COLLECTION_BOX: "Collection Box",
  TIN: "Tin",
  BLISTER: "Blister",
  BUNDLE: "Bundle",
  ACCESSORY: "Tillbehör",
  GRADED_CARD: "Gradat kort",
  OTHER: "Övrigt",
};

const CATEGORY_ICONS: Record<string, (p: IconProps) => JSX.Element> = {
  SINGLE_CARD: IconCards,
  BOOSTER_BOX: IconPackage,
  BOOSTER_PACK: IconSparkle,
  ETB: IconGift,
  COLLECTION_BOX: IconGem,
  TIN: IconPackage,
  BLISTER: IconBookmark,
  BUNDLE: IconPackage,
  ACCESSORY: IconShield,
  GRADED_CARD: IconTrophy,
  OTHER: IconCards,
};

export interface ProductCardProps {
  product: {
    /** Utan id renderas ingen "+"-knapp (t.ex. liknande-produkter som saknar id). */
    id?: string;
    slug: string;
    title: string;
    imageUrl?: string | null;
    category: string;
    // Set + kortnummer visas som egna rader i cellen i stället för i namnet
    // (se src/lib/product-display.ts). Utelämnade → raderna hoppas över.
    setId?: string | null;
    setName?: string | null;
    setTotalCards?: number | null;
    cardName?: string | null;
    cardNumber?: string | null;
    cardRarity?: string | null;
    variantLabel?: string | null;
    lowestPrice?: number | null;
    priceChange7d?: number | null;
    stockStatus?: string | null;
    retailerCount?: number;
    dealPercent?: number | null; // Fynd-feed: % under Cardmarket-referens
    dealListingTitle?: string | null; // Fynd-feed: verifierad Tradera-annonstitel
  };
  className?: string;
  /**
   * Opt-in: kortets bild hämtas direkt i stället för lazy (se `SafeImage`).
   *
   * ⛔ Sätts av RUTNÄTET, aldrig av kortet självt — bara den som vet vilken
   * ordning korten ligger i vet vilka som syns utan att besökaren scrollar.
   * ⛔ Och bara på de FÖRSTA (en rad, inte en skärm): flaggan är en kö, så
   * markeras allt är ingenting prioriterat och den första bilden blir
   * långsammare än innan.
   */
  priority?: boolean;
}

/**
 * Alt-texten ska beskriva KORTET för den som inte ser bilden.
 *
 * `product.title` är den lagrade sök-/matchningsnyckeln och bakar in set och
 * nummer med avdelare ("Umbreon · Obsidian Flames 130/197 · Specialversion") —
 * en skärmläsare läser upp den rakt av, mittprickar och allt. Vi bygger därför
 * en läsbar mening av delar cellen ÄNDÅ har i props: namn, kortnummer, set.
 * Ingen ny data, ingen extra DB-läsning.
 *
 * ⛔ Sällsyntheten (`cardRarity`) utelämnas med flit trots att den finns i
 * props: den beskriver kortets värde, inte vad man ser, och ett tredje
 * kommatecken tippar meningen till en nyckelordslista. Alt-text LÄSES UPP — den
 * är inte en rad att stoppa söktermer i.
 * ⛔ Får ALDRIG bli tom: `alt=""` betyder "dekorativ bild, hoppa över" och
 * bilden ÄR produkten här. `title` är sista utvägen, precis som förut.
 */
function productImageAlt(product: ProductCardProps["product"]): string {
  const head = [productDisplayName(product), cardNumberLabel(product)]
    .filter(Boolean)
    .join(" ");
  const setName = product.setName?.trim();
  // Sealed bär oftast setet redan i titeln ("Obsidian Flames Elite Trainer
  // Box") — upprepa det inte, då låter meningen som en lista igen.
  const withSet =
    setName && !head.toLowerCase().includes(setName.toLowerCase())
      ? `${head}, ${setName}`
      : head;
  return withSet.trim() || product.title;
}

/**
 * Lagerstatus som en liten prick + ett ord (nya utseendet 2026-12-01, skissen "Utforska"):
 * fylld turkos prick = går att köpa (Finns, Förhandsboka, Begränsat), tom grå ring = allt
 * annat (Slut, Okänt, Uppskattat). Orden är desamma som förut (`Stock`-namnrymden).
 * ⛔ En accent: ingen gul/röd status här — färgen säger bara "går att köpa".
 */
const BUYABLE_STATUS = new Set(["IN_STOCK", "PREORDER", "LIMITED"]);
const KNOWN_STATUS = new Set(["IN_STOCK", "OUT_OF_STOCK", "PREORDER", "LIMITED", "UNKNOWN", "ESTIMATE"]);

function StockDot({ stockStatus }: { stockStatus: string }) {
  const t = useTranslations("Stock");
  const status = KNOWN_STATUS.has(stockStatus) ? stockStatus : "UNKNOWN";
  const buyable = BUYABLE_STATUS.has(status);
  return (
    <span
      data-stock={status}
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 text-[13px] font-medium leading-none",
        buyable ? "text-ink/85" : "text-ink-muted"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-[7px] w-[7px] shrink-0 rounded-full border-[1.5px]",
          buyable ? "border-holo-cyan bg-holo-cyan" : "border-ink-faint bg-transparent"
        )}
      />
      <span className="truncate">{t(status)}</span>
    </span>
  );
}

export function ProductCard({ product, className, priority = false }: ProductCardProps) {
  const tProduct = useTranslations("Product");
  const CategoryIcon = CATEGORY_ICONS[product.category] ?? CATEGORY_ICONS.OTHER;
  const name = productDisplayName(product);
  const meta = productMetaLabel(product);
  // Slutsåld vara: priset är det senast kända, inte ett man kan köpa för — grått (skissen).
  const soldOut = product.stockStatus === "OUT_OF_STOCK";

  return (
    // Kortet är en <div>, inte en <a>: set-raden är en EGEN länk och en <a> i en <a>
    // är ogiltig HTML. Produktlänken täcker i stället hela kortet via after:inset-0
    // ("stretched link") och set-länken lyfts över den med relative z-10.
    //
    // NYA UTSEENDET (ägarens godkända skiss 2026-11-27, byggt 2026-12-01): hårlinje på
    // svart, 20 px rundning, klockan och "+" som glascirklar (44 px), lager som prick +
    // ord. Hovringen är neutral — turkos betyder bara "på / vald".
    <div
      data-tour="product-card"
      className={cn(
        "group relative flex h-full flex-col overflow-hidden rounded-[20px] border border-surface-border bg-surface transition-[border-color,transform] duration-200 hover:border-ink/25 active:scale-[0.98] [&:has(:focus-visible)]:border-ink/30 [&:has(:focus-visible)]:ring-2 [&:has(:focus-visible)]:ring-holo-cyan",
        className
      )}
    >
      {/* Bild eller kategoriikon som placeholder. Bildbrunnen är SVART som resten
          av kortet. KVADRATISK (2026-07-29): produkterna är stående (boostrar, boxar,
          kort) så en liggande brunn kapade dem på höjden och lämnade tomma sidokanter. */}
      <div className="relative aspect-square w-full shrink-0 overflow-hidden">
        {product.dealPercent != null && product.dealPercent > 0 && (
          <span className="absolute left-2.5 top-2.5 z-10 rounded-full bg-holo-cyan px-2 py-0.5 text-[11px] font-bold tabular-nums text-surface">
            −{product.dealPercent}%
          </span>
        )}
        {/* ratio="square" följer BRUNNEN, inte motivet: ett 5:7-kort och en
            kvadratisk sealed-box skalas båda in i samma kvadrat med
            `object-contain`, så det är kvadraten webbläsaren ska reservera.
            Brunnens `aspect-square` gör redan det jobbet (bilden ärver `h-full
            w-full` ur en ruta med definitiv höjd) — kvoten här är bältet till
            hängslet: tas `h-full` bort, eller renderas bilden någon gång utan
            brunn, står rutan kvar och rutnätet slutar hoppa på 4G. */}
        <SafeImage
          src={product.imageUrl}
          alt={productImageAlt(product)}
          ratio="square"
          priority={priority}
          className="h-full w-full object-contain px-3 pb-2 pt-3.5 transition-transform duration-300 group-hover:scale-105"
          fallback={
            <div
              className="flex h-full w-full items-center justify-center text-ink-faint"
              aria-hidden="true"
            >
              <CategoryIcon size={40} />
            </div>
          }
        />
        {/* Restock-klocka, övre HÖGRA hörnet (fyndmärket äger det vänstra).
            BARA sealed: singlar och tillbehör säljs av Cardmarket/Tradera och
            ingår aldrig i restock-skanningen, så en klocka där hade lovat larm
            som aldrig kan komma. Utan id finns ingen produkt att bevaka. */}
        {product.id && isSealedCategory(product.category) && (
          <WatchBell
            productId={product.id}
            productTitle={product.title}
            setId={product.setId}
            setName={product.setName}
          />
        )}
      </div>

      <div className="flex flex-1 flex-col px-3 pb-2">
        {/* Bara det officiella namnet — set och nummer får egna rader nedan. */}
        <h3 className="line-clamp-2 min-h-[2.275rem] text-sm font-semibold leading-[1.3] tracking-[-0.005em] text-ink">
          <Link
            href={`/produkter/${product.slug}`} prefetch={false}
            className="outline-none after:absolute after:inset-0 after:content-['']"
          >
            {name}
          </Link>
        </h3>

        {/* Set (klickbart → slår på katalogfiltret) + kortnummer/variant. Dämpad,
            inte turkos: i ett rutnät drog sju turkosa setnamn blicken från priset. */}
        {(product.setName || meta) && (
          <div className="mt-1 min-w-0">
            {product.setName &&
              (product.setId ? (
                <Link
                  href={`/produkter?set=${encodeURIComponent(product.setId)}`}
                  title={tProduct("filterBySet", { set: product.setName })}
                  className="relative z-10 block truncate text-xs text-ink-muted underline-offset-2 transition-colors hover:text-ink hover:underline focus-visible:text-ink focus-visible:underline focus-visible:outline-none"
                >
                  {product.setName}
                </Link>
              ) : (
                <p className="truncate text-xs text-ink-muted">{product.setName}</p>
              ))}
            {/* Två rader: "Special Illustration Rare · 199/165" ryms inte på en i ett
                171 px-kort. Prisblocket bottenankras ändå, så en extra rad flyttar
                inget. Full text i title för de fall även två rader kapar. */}
            {meta && (
              <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-ink-faint" title={meta}>
                {meta}
              </p>
            )}
          </div>
        )}

        {/* Prisblocket bottenankras (mt-auto) och håller SAMMA höjd på alla kort:
            raderna reserveras även när de är tomma. Annars hamnade prisraden på
            olika höjd i samma rutnätsrad beroende på om kortet hade butiksantal. */}
        <div className="mt-auto flex flex-col pt-2">
          {/* Pris och veckans förändring på SAMMA rad, lagerstatus och "+" på nästa.
              `whitespace-nowrap`: utan den bröts ett femsiffrigt pris över TRE
              rader i ett 171px-kort ("13 / 712,50 / kr"). `flex-wrap` låter i
              stället förändringen falla ner på egen rad i just de fallen — hellre en
              extra rad än ett sönderbrutet pris. Blocket är bottenankrat, så
              lager-/"+"-raden ligger kvar i linje med grannkorten. */}
          <div className="flex flex-wrap items-baseline justify-between gap-x-1.5">
            <p
              data-price
              className={cn(
                "whitespace-nowrap text-lg font-bold leading-tight tracking-[-0.01em] tabular-nums",
                soldOut ? "text-ink-muted" : "text-ink"
              )}
            >
              {formatPrice(product.lowestPrice)}
            </p>
            {product.priceChange7d != null && (
              <PriceChange
                percent={product.priceChange7d}
                className="shrink-0 text-xs font-semibold"
                hideIcon
                accent
              />
            )}
          </div>
          {/* 44 px = "+"-cirkelns höjd — raden är lika hög på kort utan knapp. */}
          <div className="-mr-1 mt-1 flex min-h-[2.75rem] items-center justify-between gap-2">
            {product.stockStatus ? <StockDot stockStatus={product.stockStatus} /> : <span />}
            {product.id && (
              <CollectionQuickAdd
                productId={product.id}
                slug={product.slug}
                estimatedValue={product.lowestPrice}
                gradeable={product.category === "SINGLE_CARD"}
                title={product.title}
                imageUrl={product.imageUrl}
              />
            )}
          </div>
          {product.dealListingTitle && (
            <p className="truncate pb-1 text-[11px] leading-4 text-ink-faint" title={product.dealListingTitle}>
              Tradera: {product.dealListingTitle}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
