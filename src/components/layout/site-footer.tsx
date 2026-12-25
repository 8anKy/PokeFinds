import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { BrandLogo } from "@/components/layout/brand-logo";

export async function SiteFooter() {
  const t = await getTranslations("Footer");
  return (
    <footer className="hidden border-t border-surface-border bg-surface-raised/50 lg:block">
      <div className="mx-auto grid max-w-7xl gap-8 px-2.5 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
        <div>
          <BrandLogo markSize={26} textClass="text-lg" />
          <p className="mt-2 text-sm text-ink-muted">
            {t("tagline")}
          </p>
        </div>
        <div>
          <p className="text-sm font-semibold text-ink">{t("serviceHeading")}</p>
          <ul className="mt-3 space-y-2 text-sm text-ink-muted">
            <li><Link href="/produkter" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("exploreProducts")}</Link></li>
            {/* ⛔ /sets är den ENDA crawlbara vägen in i katalogen (2026-08-17).
                /produkter är force-dynamic och /produkter?… är blockerad i
                robots.txt av kostnadsskäl, så pagineringen går inte att följa:
                Googlebot ser bara sida 1. Set-sidorna är däremot statiska och
                listar sina produkter — men INGENTING länkade till /sets utom
                set-sidornas egen brödsmula, dvs en sluten cirkel. Upptäckten av
                ~20k produktsidor vilade därmed helt på XML-sitemapen.
                Länken här är den enda som bryter cirkeln — ta inte bort den. */}
            <li><Link href="/sets" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("allSets")}</Link></li>
            {/* Set-guiderna (src/content/guides.ts) — deras enda länk från varje sida. */}
            <li><Link href="/guider" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("guides")}</Link></li>
            <li><Link href="/skanna" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("scanCards")}</Link></li>
            <li><Link href="/priser" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("pricingPro")}</Link></li>
          </ul>
        </div>
        <div>
          <p className="text-sm font-semibold text-ink">{t("communityHeading")}</p>
          <ul className="mt-3 space-y-2 text-sm text-ink-muted">
            {/* Intern länk till /discord — landningssidan är byggd för att fångas
                upp på sökningar om svenska Pokémon TCG-Discords, och en sida utan
                en enda intern länk är föräldralös: sitemapen räcker för att bli
                crawlad, men inte för att räknas som en sida sajten själv står för.
                ⛔ Headerns Discord-ikon pekar med flit RAKT på inbjudan (den som
                redan är inne i appen vill inte läsa en presentation först) — den
                här länken är för besökaren som ännu inte vet vad servern är. */}
            <li><Link href="/discord" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("discord")}</Link></li>
            <li><Link href="/community" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("feed")}</Link></li>
            <li><Link href="/community?kategori=PULLS" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("pulls")}</Link></li>
            <li><Link href="/community?kategori=TRADES" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("trades")}</Link></li>
          </ul>
        </div>
        <div>
          <p className="text-sm font-semibold text-ink">{t("aboutLegalHeading")}</p>
          <ul className="mt-3 space-y-2 text-sm text-ink-muted">
            <li><Link href="/om" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("aboutFoilio")}</Link></li>
            <li><Link href="/kontakt" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("contact")}</Link></li>
            <li><Link href="/villkor" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("terms")}</Link></li>
            <li><Link href="/integritetspolicy" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("privacy")}</Link></li>
            <li><Link href="/cookies" prefetch={false} className="transition-colors duration-150 hover:text-ink">{t("cookies")}</Link></li>
            {/* ⛔ rel="sponsored" är INTE valfritt: Cardshop Sweden betalar för sin placering
                (Retailer.sponsoredUntil), och en följd länk i ett betalt förhållande är en
                länkaffär enligt Googles riktlinjer — straffet drabbar scoutr.se, inte butiken.
                Statisk med flit (sidfoten är DB-fri) ⇒ ta bort raden när sponsringen upphör. */}
            <li>
              <a
                href="https://cardshopsweden.se"
                target="_blank"
                rel="sponsored noopener"
                className="transition-colors duration-150 hover:text-ink"
              >
                {t("partnerStore")}
              </a>
            </li>
          </ul>
        </div>
      </div>
      <div className="border-t border-surface-border px-2.5 py-4 text-center text-xs text-ink-faint">
        {t("copyright", { year: String(new Date().getFullYear()) })}
      </div>
    </footer>
  );
}
