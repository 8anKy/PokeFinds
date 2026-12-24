import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth, hasRole } from "@/lib/auth";
import { AdminNav } from "./admin-nav";
import { SubpageHeader } from "@/components/layout/subpage-header";

/**
 * Adminens sidor hade INGEN egen titel (2026-08-17) och ärvde därför rot-layoutens
 * `Meta.title` ORDAGRANT — varje adminvy påstod alltså att den var startsidan i
 * allt som läser `<title>`: webbläsarflik, historik, bokmärken, delade länkar och
 * appens fönsternamn. Samma rotorsak som (auth)-grinden, fast utan SEO-effekten
 * (sidorna är bakom `auth()` och kan aldrig crawlas).
 *
 * TITELN sitter på LAYOUTEN, inte per sida (⛔ rollkollen måste däremot stå FÖRST i varje page.tsx —
 * layoutens redirect stoppar inte sidans rendering; vaktat av admin-page-gate.test.ts): ett ställe täcker alla adminvyer och
 * en ny vy ärver titeln automatiskt i stället för att någon ska minnas den. En sida
 * som vill vara mer specifik skriver över den själv — `anvandare/[id]` gör redan
 * det ("Användare · Admin"). Rot-layoutens `template: "%s | Scoutr"` gör detta till
 * "Admin | Scoutr".
 */
export const metadata: Metadata = { title: "Admin" };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user || !hasRole(session.user.role, "MODERATOR")) {
    redirect("/dashboard");
  }

  return (
    <div className="space-y-6">
      {/* MOBILRADEN BOR I LAYOUTEN (2026-09-17): den låg i översiktens page.tsx med
          `-mt-6` och gled upp ÖVER flikraden, så på telefonen syntes bara
          Översikt. Nu ligger raden överst för alla adminvyer, och flikraden under. */}
      <SubpageHeader title="Adminpanel" mobileOnly fallback="/dashboard" />
      <div className="hidden lg:block">
        <h1 className="font-display text-2xl font-bold text-ink">Adminpanel</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Hantera användare, datakällor, moderering och butiker.
        </p>
      </div>
      <AdminNav />
      {children}
    </div>
  );
}
