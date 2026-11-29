import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { SubpageHeader } from "@/components/layout/subpage-header";
import { SwipeBack } from "@/components/ui/swipe-back";
import { loadSettingsUser } from "../settings-user";
import { AccountSection, ScanPhotoConsentSection } from "../sections";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Settings");
  return { title: t("gdprTitle") };
}

export default async function Page() {
  const [user, t] = await Promise.all([loadSettingsUser(), getTranslations("Settings")]);
  return (
    // Sidbytet (kant-svep + parallax). ⛔ INTE `coverViewport` här: en helsidesyta är ett eget lager
    // (z-30), och dialogen "Radera konto" är en `fixed` yta. Sidan ligger kvar i flödet.
    <SwipeBack fallback="/installningar" restLayer={false}>
    <div className="mx-auto max-w-md space-y-6">
      {/* ⛔ Bakåt landar på registret, aldrig på /mer: undersidan nåddes DÄRIFRÅN. */}
      <SubpageHeader title={t("gdprTitle")} fallback="/installningar" />
      <ScanPhotoConsentSection user={user} />
      <Suspense>
        <AccountSection />
      </Suspense>
    </div>
    </SwipeBack>
  );
}
