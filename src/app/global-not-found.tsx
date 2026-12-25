import type { Metadata, Viewport } from "next";
import "@/styles/globals.css";
import en from "../../messages/en.json";
import sv from "../../messages/sv.json";
import { BrandLogo } from "@/components/layout/brand-logo";
import { IconCamera, IconCardStack, IconMenu, IconMessage, IconSearch } from "@/components/ui/icons";
import { inter } from "@/lib/fonts";

/**
 * 404 för adresser som inte matchar NÅGON sida (/finns-inte). `[locale]/not-found.tsx` nås bara när en
 * befintlig sida själv säger notFound() — en raderad tråd, ett okänt set.
 *
 * ⛔ SIDAN ÄR STATISK OCH SKA FÖRBLI DET. Merparten av träffarna är robotar som letar efter /wp-admin och
 * liknande (2 100 på en morgon, 2026-12-25). En fångstrutt under [locale] hade gett rätt språk och den
 * riktiga menyn gratis, men renderat hela layouten för varje sådan träff.
 *
 * Därför ligger BÅDA språken i sidan och ett litet skript väljer efter adressen före första målningen.
 * Menyn är vanliga länkar med menyradens utseende: den riktiga (bottom-tabs.tsx) kräver språk- och
 * sessionsleverantörerna i rot-layouten, som inte finns här.
 */
export const metadata: Metadata = { title: "404 | Scoutr" };

export const viewport: Viewport = {
  themeColor: "#0a0a0c",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const TABS = [
  { href: "/produkter", label: "explore", icon: IconSearch },
  { href: "/samling", label: "collection", icon: IconCardStack },
  { href: "/skanna", label: "scan", icon: IconCamera },
  { href: "/forum", label: "forum", icon: IconMessage },
  { href: "/mer", label: "more", icon: IconMenu },
] as const;

const LANGUAGES = [
  { lang: "sv", prefix: "", messages: sv },
  { lang: "en", prefix: "/en", messages: en },
] as const;

const PICK_LANGUAGE = `if(/^\\/en(\\/|$)/.test(location.pathname))document.documentElement.lang="en"`;
const SHOW_ONE_LANGUAGE = `html[lang="en"] [data-lang="sv"],html:not([lang="en"]) [data-lang="en"]{display:none}`;

export default function GlobalNotFound() {
  return (
    // suppressHydrationWarning: `lang` sätts av skriptet, inte av React (samma grepp som i rot-layouten).
    <html lang="sv" className={`dark ${inter.variable}`} suppressHydrationWarning>
      <head>
        <style dangerouslySetInnerHTML={{ __html: SHOW_ONE_LANGUAGE }} />
        <script dangerouslySetInnerHTML={{ __html: PICK_LANGUAGE }} />
      </head>
      <body>
        {LANGUAGES.map(({ lang, prefix, messages: { Nav, NotFound } }) => (
          <div
            key={lang}
            data-lang={lang}
            className="flex min-h-[calc(100dvh_-_env(safe-area-inset-top))] flex-col bg-surface"
          >
            <header className="hairline-b">
              <div className="mx-auto flex h-16 max-w-7xl items-center gap-8 px-2.5 sm:px-6">
                <a href={`${prefix}/produkter`} aria-label="Scoutr">
                  <BrandLogo />
                </a>
                <nav className="hidden items-center gap-1 lg:flex">
                  {TABS.map((tab) => (
                    <a
                      key={tab.href}
                      href={prefix + tab.href}
                      className="rounded-lg px-3 py-1.5 text-sm font-medium text-ink-muted transition-colors duration-200 hover:text-ink"
                    >
                      {Nav[tab.label]}
                    </a>
                  ))}
                </nav>
              </div>
            </header>
            <main className="flex flex-1 flex-col items-center justify-center px-4 pb-[var(--bottom-tabs-space)] text-center lg:pb-0">
              <p className="holo-text font-display text-7xl font-bold">404</p>
              <h1 className="mt-4 font-display text-2xl font-bold text-ink">{NotFound.title}</h1>
              <p className="mt-2 max-w-md text-ink-muted">{NotFound.body}</p>
              <a
                href={`${prefix}/produkter`}
                className="mt-8 inline-flex h-10 items-center rounded-lg bg-holo-cyan px-4 text-sm font-semibold text-surface transition-all duration-200 ease-out hover:bg-holo-cyan/90 active:scale-[0.97]"
              >
                {NotFound.explore}
              </a>
            </main>
            <nav className="fixed inset-x-0 bottom-[calc(0.5rem_+_env(safe-area-inset-bottom))] z-40 flex h-14 justify-center px-2.5 lg:hidden">
              <ul className="flex h-full items-center gap-0.5 rounded-full border border-ink/20 bg-surface/70 p-1.5 shadow-lg shadow-surface/60">
                {TABS.map((tab) => (
                  <li key={tab.href}>
                    <a
                      href={prefix + tab.href}
                      aria-label={Nav[tab.label]}
                      className="flex h-11 min-w-[2.75rem] items-center justify-center rounded-full text-ink-muted transition-colors duration-200 hover:text-ink"
                    >
                      <tab.icon size={24} />
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        ))}
      </body>
    </html>
  );
}
