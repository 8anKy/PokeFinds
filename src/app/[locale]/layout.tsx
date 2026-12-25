import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTimeZone, getTranslations, setRequestLocale } from "next-intl/server";
import "@/styles/globals.css";
import { routing } from "@/i18n/routing";
import { baseOpenGraph } from "@/lib/canonical";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});
import { IntlProvider } from "@/components/intl/intl-provider";
import { Providers } from "@/components/providers";
import { CookieBanner } from "@/components/features/cookie-banner";
import { ServiceWorkerRegister } from "@/components/pwa-register";
import { BottomTabs } from "@/components/layout/bottom-tabs";
import { TabBounce } from "@/components/layout/tab-bounce";
import { ProductOverlayHost } from "@/components/features/product-overlay";
import { PaywallSheetHost } from "@/components/features/paywall-sheet";
import { StreakCelebrationHost } from "@/components/features/streak/streak-celebration";
import { HIDDEN_FEATURES } from "@/lib/hidden-features";
import { UnseenRouteMarker } from "@/components/ui/unseen-dot";
import { AppTour } from "@/components/features/app-tour";
import { GuestCollectionImport } from "@/components/features/guest-collection-import";
import { stripeCheckoutAdvertised } from "@/lib/stripe";
import { PushManager } from "@/components/push-manager";
import { ScrollReset } from "@/components/scroll-reset";
import { EngagementTracker } from "@/components/engagement-tracker";
import { AppBoot } from "@/components/app-boot";
import { AppResumeRefresh } from "@/components/app-resume-refresh";
import { OfflineBanner } from "@/components/offline-banner";
import { UpdateScreen } from "@/components/update-screen";
import { AppLinkHandler } from "@/components/app-link-handler";

export async function generateMetadata(
  props: {
    params: Promise<{ locale: string }>;
  }
): Promise<Metadata> {
  const params = await props.params;
  const t = await getTranslations({ locale: params.locale, namespace: "Meta" });
  return {
    // ⛔ `||`, ALDRIG `??`: en tom miljövariabel (GitHub Actions expanderar en saknad
    // repo-variabel till "") passerar `??` — och `new URL("")` KASTAR, dvs rot-layouten
    // faller och HELA sajten svarar 500. Reserven är produktionsdomänen, inte localhost:
    // en absolut URL mot localhost hade i stället avindexerat sajten tyst. Vaktat av
    // tests/unit/env-empty-string-guard.test.ts.
    metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "https://scoutr.se"),
    title: {
      default: t("title"),
      template: "%s | Scoutr",
    },
    description: t("description"),
    // Basen (type/siteName/og:locale/delningsbild) bor i baseOpenGraph() eftersom
    // Nexts metadata-merge är GRUND per toppfält — se kommentaren där.
    openGraph: {
      ...baseOpenGraph(params.locale),
      title: t("title"),
      description: t("ogDescription"),
    },
    // Utan `twitter` faller X/Twitter tillbaka på en naken länk. Kortet ärver
    // `og:image`/`og:title` automatiskt — därför bara korttypen här, ingen dubblerad
    // bild- och titeldeklaration som kan glida isär från openGraph.
    // ⛔ KORTTYPEN MÅSTE MATCHA BILDENS FORMAT. Den stod på `summary` så länge
    // delningsbilden var märket i KVADRAT — X beskär ett stort kort till 2:1 och hade
    // kapat loggans över- och underkant. Sedan `OG_IMAGE` blev ett riktigt
    // 1200×630-kort (se lib/canonical.ts) finns inget att beskära, och `large` är rätt.
    // Byts bilden tillbaka till något kvadratiskt måste den här raden följa med.
    // ⚠️ Gäller BARA X. Discord, Slack, iMessage och Facebook läser `og:image` och
    // bryr sig inte om den här raden.
    twitter: { card: "summary_large_image" },
    icons: {
      icon: [
        { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
        { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      ],
      apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
    },
    manifest: "/manifest.json",
    // Ägarverifiering för Google Search Console. ⚠️ Egenskapen är sedan 2026-08-14 en
    // DOMÄN-property för `scoutr.se` (täcker apex + www, http + https i EN property och
    // håller ihop historiken över värdbytet) — inte bara URL-prefixet
    // https://www.scoutr.se, som var ENDA egenskapen när raden skrevs. Den propertyn
    // lever kvar (den hänger på en DNS-TXT utanför repot); apex blev kanonisk samma dag.
    // Domän-propertyn verifierades via DNS-TXT på `@`; den här taggen och
    // public/google892b920dceef4a34.html är de äldre bevisen. BÅDA stannar — vilket
    // bevis som håller vilken property är inte värt att gissa i, och att behålla dem
    // kostar ingenting.
    // ⛔ TA INTE BORT NÅGOT AV BEVISEN efter att verifieringen gått igenom: Google
    // kontrollerar beviset om med jämna mellanrum och AVVERIFIERAR egenskapen om det
    // försvunnit — då slutar sitemap-inlämning, indexeringsrapporter och
    // "Begär indexering" fungera, tyst och utan att något i appen felar.
    // ⛔ Hårdkodad med flit, INTE en env-variabel: token är publik per design (den
    // står i sidkällan på varje sidvisning) och en env-variabel som glöms vid en
    // miljöflytt hade avverifierat sajten utan ett enda felmeddelande.
    verification: {
      google: "-lgTBlCJrAGz6O9Ox4rgpkIQSxNxIhcQUa67BibM4yg",
    },
  };
}

export const viewport: Viewport = {
  themeColor: "#0a0a0c",
  // Explicit annars tappas device-width i Capacitor-WebView:en → desktop-layout på mobil.
  width: "device-width",
  initialScale: 1,
  // cover → env(safe-area-inset-*) får riktiga värden (bottom-tabs + body-padding).
  viewportFit: "cover",
  // App-känsla: ingen zoom. Stoppar iOS auto-zoom när man fokuserar sökfältet
  // (som annars sköt sönder layouten) + pinch-zoom som flyttade menyraden.
  maximumScale: 1,
  userScalable: false,
};

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout(
  props: {
    children: React.ReactNode;
    params: Promise<{ locale: string }>;
  }
) {
  const params = await props.params;

  const {
    children
  } = props;

  const { locale } = params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  // Aktiverar statisk rendering (ISR) för locale-segmentet — annars blir sidorna dynamiska.
  setRequestLocale(locale);
  const timeZone = await getTimeZone();

  return (
    <html lang={locale} className={`dark ${inter.variable}`} data-scroll-behavior="smooth" suppressHydrationWarning>
      <body>
        {/* Native-flaggan, SYNKRONT före allt annat i <body>: Capacitor injicerar
            window.Capacitor vid dokumentstart, så skriptet kan stämpla <html> med
            data-native innan första målningen — och CSS (`.web-only` i
            globals.css) gömmer webbens ytor (App Store-brickan) utan att någon
            komponent hinner rita dem en hydreringsruta först (rapporterat
            2026-09-06: brickan blinkade vid varje kallstart). HTML:en är delad/
            ISR-cachad och kan inte veta vem som läser den; skriptet vet.
            suppressHydrationWarning på <html>: attributet är satt av skriptet, inte
            av React, och skulle annars ge en dev-varning.
            Samma skript stämplar data-auth ur fo_auth-hinten (2026-10-06): headerns
            kontoplats renderar en platshållare fram till hydreringen, och utan rätt
            bredd FÖRE första målningen hoppade nyhets-/Discord-knapparna ~90 px vid
            kallstart — iOS WebKit lämnade då en spökikon kvar under headerns
            backdrop-blur tills ett flikbyte ritade om den. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              '(function(){try{var d=document.documentElement,c=window.Capacitor;if(c&&typeof c.isNativePlatform==="function"&&c.isNativePlatform()){d.setAttribute("data-native","1")}if(document.cookie.split("; ").indexOf("fo_auth=1")>=0){d.setAttribute("data-auth","1")}var u=navigator.userAgent,m=/FoilioApp\\/(\\d+)\\.(\\d+)/.exec(u);if(m&&/iPhone|iPad|iPod/.test(u)&&(+m[1]<1||(+m[1]===1&&+m[2]<=6))){d.setAttribute("data-ios-bounce-fix","")}}catch(e){}})();',
          }}
        />
        {/* Ingen web-laddningsskärm: laddnings-UI:t (Stitch "Scoutr - Loading") bor
            i den NATIVE splashen (assets/splash.png + turkos native-spinner, se
            capacitor.config.ts) som täcker HELA app-starten tills webben är redo.
            AppBoot döljer splashen då. Webben har ingen laddningsskärm alls. */}
        <IntlProvider locale={locale} timeZone={timeZone}>
          <Providers>
            {children}
            {/* "Ny version finns"-remsan (bara iOS-appen, bara äldre bygge) ligger på
                z-30 FÖRE overlayn och flikarna — båda ska måla över den. */}
            <UpdateScreen />
            {/* Overlay FÖRE bottom-tabs: båda z-40 → tabs (senare i DOM) målas
                ovanpå overlayn (syns/klickbara), medan overlayn täcker sidans egen
                header (annars dubbel header). */}
            <ProductOverlayHost />
            <BottomTabs />
            {/* TILLFÄLLIG studs på flikarna i gamla iPhone-appar (≤ 1.6) — se komponenten. */}
            <TabBounce />
            {/* Guidade turen (mobil, första besöket) — ritar inget förrän den startar. */}
            <AppTour />
            {/* Kort som en gäst sparat på telefonen flyttas in i kontot vid inloggning. Ritar inget. */}
            <GuestCollectionImport />
            {/* Paywall-arket: varje Pro-låst yta öppnar det PÅ PLATS via
                openPaywall() (lib/paywall.ts) i stället för att navigera till
                /priser. Portalas till <body>, så DOM-ordningen här är oviktig;
                webCheckout kommer från servern av samma skäl som på prissidan. */}
            <PaywallSheetHost
              webCheckout={stripeCheckoutAdvertised()}
              // 12-månadersplanen på webben finns först när Stripe-priset är satt.
              webYearPlan={!!process.env.STRIPE_PRICE_ID_PRO_COMMIT}
            />
            {/* Veckoserien: firar dagens första handling (svarshuvud från servern). */}
            {!HIDDEN_FEATURES.streak && <StreakCelebrationHost />}
            <UnseenRouteMarker />
            {/* Push-tap-navigering: mountad i ROT-layouten (ej (app)-gruppen) så
                notis-tap landar rätt även när appen står på en marketing-route som
                Utforska (/produkter). Capacitor retainar tap-eventet tills en lyssnare
                finns → tidigare gick det förlorat på de routerna. */}
            <PushManager />
            {/* Universella länkar (mejlknappar, Discord): öppnar rätt sida när appen
                startas eller väcks av en scoutr.se-länk — lib/app-links.ts. */}
            <AppLinkHandler />
            <CookieBanner />
            <ServiceWorkerRegister />
            <ScrollReset />
            <EngagementTracker />
            <AppBoot />
            <AppResumeRefresh />
            <OfflineBanner />
          </Providers>
        </IntlProvider>
      </body>
    </html>
  );
}
