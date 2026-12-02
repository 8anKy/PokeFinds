import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SubpageHeader } from "@/components/layout/subpage-header";
import { SwipeBack } from "@/components/ui/swipe-back";
import { readSessionLite } from "@/lib/session-lite";
import { DISCORD_URL } from "@/lib/social-links";
import { MerRow, type MerRowData } from "../more-ui";
import { ContactForm } from "./contact-form";

/**
 * Mer → Kontakt (canvasen runda 51, godkänt 2026-12-02): e-post, Discord och "Något fel i
 * appen?" som rader, sedan en textruta som skickar direkt till vår inkorg (/api/contact).
 * Den publika sidan /kontakt (SEO, säkerhetskontakt) ligger kvar orörd.
 *
 * ⛔ Textrutan bara för inloggade (spam); gästen har raderna.
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("MerPages");
  return { title: t("contactTitle"), robots: { index: false } };
}

export default async function MerContactPage() {
  const [t, tMore, session] = await Promise.all([
    getTranslations("MerPages"),
    getTranslations("More"),
    readSessionLite(),
  ]);
  const bug = `mailto:hej@scoutr.se?subject=${encodeURIComponent(tMore("bugSubject"))}&body=${encodeURIComponent(tMore("bugBody"))}`;
  const rows: MerRowData[] = [
    { href: "mailto:hej@scoutr.se", icon: "mail", label: t("contactEmail"), value: "hej@scoutr.se", external: true },
    { href: DISCORD_URL, icon: "chat", label: "Discord", sub: t("contactDiscordSub"), external: true },
    { href: bug, icon: "help", label: t("contactBug"), sub: t("contactBugSub"), external: true },
  ];
  return (
    <SwipeBack fallback="/mer" coverViewport restLayer={false}>
      <div className="mx-auto max-w-md px-2.5 pb-[calc(var(--bottom-tabs-space)+1.5rem)] sm:px-6 lg:px-0 lg:pb-6">
        <SubpageHeader title={t("contactTitle")} fallback="/mer" />
        <p className="text-[15px] leading-[1.5] text-[#d4d4d8]">{t("contactIntro")}</p>
        <div className="mt-2.5 flex flex-col">
          {rows.map((r) => (
            <MerRow key={r.label} row={r} />
          ))}
        </div>
        {session && <ContactForm />}
      </div>
    </SwipeBack>
  );
}
