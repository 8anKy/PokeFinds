import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { SubpageHeader } from "@/components/layout/subpage-header";
import { SwipeBack } from "@/components/ui/swipe-back";
import { loadSettingsUser } from "./settings-user";
import { SettingsIndex } from "./index-client";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Settings");
  return { title: t("pageTitle") };
}

export default async function SettingsPage() {
  const [user, t] = await Promise.all([loadSettingsUser(), getTranslations("Settings")]);
  return (
    // Sidbytet (kant-svep + parallax). Helsidesytan är `fixed` och lämnar skalets luft
    // bakom sig, så sidan bär sin egen. `restLayer={false}`: se ui/swipe-back.tsx.
    <SwipeBack fallback="/mer" coverViewport restLayer={false}>
    <div className="mx-auto max-w-md space-y-6 px-2.5 pb-[calc(var(--bottom-tabs-space)+1.5rem)] sm:px-6 lg:px-0 lg:pb-6">
      <SubpageHeader title={t("pageTitle")} subtitle={t("pageSubtitle")} fallback="/mer" />
      <Suspense>
        <SettingsIndex user={user} />
      </Suspense>
    </div>
    </SwipeBack>
  );
}
