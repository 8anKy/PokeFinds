import type { Metadata } from "next";
import { alternatesFor } from "@/lib/canonical";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { IconMail, IconShield } from "@/components/ui/icons";
import { SubpageHeader } from "@/components/layout/subpage-header";
import { SwipeBack } from "@/components/ui/swipe-back";
import { legalEntity } from "@/lib/legal-entity";

export async function generateMetadata(
  props: {
    params: Promise<{ locale: string }>;
  }
): Promise<Metadata> {
  const params = await props.params;
  const t = await getTranslations({ locale: params.locale, namespace: "Contact" });
  return {
    title: t("metaTitle"),
    description: t("metaDescription"),
    alternates: alternatesFor(params.locale, "/kontakt"),
  };
}

export default async function ContactPage(
  props: {
    params: Promise<{ locale: string }>;
  }
) {
  const params = await props.params;
  setRequestLocale(params.locale);
  const t = await getTranslations("Contact");
  const entity = legalEntity();

  return (
    // Sidbytet (kant-svep + parallax). Sidan ligger kvar i dokumentflödet: sidfoten nås som
    // förut och tangentbordet beter sig som förut. `restLayer={false}`: se ui/swipe-back.tsx.
    // Mobil: pt-6 så bakåtknappen sitter i höjd med Mer-tabbens andra undersidor
    // (app-sidorna har py-6); desktop behåller luftiga py-16 (knappen är lg:hidden).
    <SwipeBack fallback="/" restLayer={false}>
    <article className="mx-auto max-w-3xl px-2.5 pb-16 pt-6 sm:px-6 lg:pt-16">
      <SubpageHeader title={t("h1")} fallback="/" mobileOnly />
      <h1 className="hidden font-display text-3xl font-bold text-ink lg:block">{t("h1")}</h1>
      <p className="text-ink-muted lg:mt-2">{t("subtitle")}</p>

      <div className="mt-10 grid gap-6 sm:grid-cols-2">
        <div className="card-surface flex flex-col items-start gap-3 p-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-holo-cyan/10 text-holo-cyan">
            <IconMail size={20} />
          </div>
          <h2 className="font-display text-lg font-semibold text-ink">{t("emailTitle")}</h2>
          <p className="text-sm text-ink-muted">{t("emailBody")}</p>
          <a
            href="mailto:hej@scoutr.se"
            className="mt-auto text-sm font-medium text-holo-cyan hover:underline"
          >
            hej@scoutr.se
          </a>
        </div>

        <div className="card-surface flex flex-col items-start gap-3 p-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-holo-cyan/10 text-holo-cyan">
            <IconShield size={20} />
          </div>
          <h2 className="font-display text-lg font-semibold text-ink">{t("securityTitle")}</h2>
          <p className="text-sm text-ink-muted">{t("securityBody")}</p>
          <a
            href="mailto:hej@scoutr.se"
            className="mt-auto text-sm font-medium text-holo-cyan hover:underline"
          >
            hej@scoutr.se
          </a>
        </div>
      </div>

      <div className="mt-10 space-y-4 text-sm text-ink-muted">
        <h2 className="font-display text-lg font-semibold text-ink">{t("commonTitle")}</h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>{t("c1Lead")}</strong>: {t("c1Text")}
          </li>
          <li>
            <strong>{t("c2Lead")}</strong>: {t("c2Text")}
          </li>
          <li>
            <strong>{t("c3Lead")}</strong>:{" "}
            {t.rich("c3Body", {
              link: (chunks) => (
                <Link href="/installningar" className="text-holo-cyan hover:underline">
                  {chunks}
                </Link>
              ),
            })}
          </li>
        </ul>
      </div>

      <div className="mt-10 rounded-lg border border-surface-border bg-surface-overlay/50 p-5 text-sm text-ink-muted">
        <p>
          <strong className="text-ink">{t("responseLead")}</strong> {t("responseText")}
        </p>
      </div>

      {/* E-handelslagen 8 §: företagsuppgifterna ska vara lätta att nå — inte bara
          begravda i villkoren. Samma allt-eller-inget-vakt som /villkor. */}
      {entity && (
        <div className="mt-10 space-y-2 text-sm text-ink-muted">
          <h2 className="font-display text-lg font-semibold text-ink">{t("companyTitle")}</h2>
          <dl className="space-y-1">
            <div>
              <dt className="inline font-medium text-ink">{t("companyName")}: </dt>
              <dd className="inline">{entity.name}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-ink">{t("companyAddress")}: </dt>
              <dd className="inline">{entity.addressLines.join(", ")}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-ink">{t("companyVat")}: </dt>
              <dd className="inline">{entity.vatNumber}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-ink">{t("companyEmail")}: </dt>
              <dd className="inline">
                <a href={`mailto:${entity.email}`} className="text-holo-cyan hover:underline">
                  {entity.email}
                </a>
              </dd>
            </div>
          </dl>
        </div>
      )}
    </article>
    </SwipeBack>
  );
}
