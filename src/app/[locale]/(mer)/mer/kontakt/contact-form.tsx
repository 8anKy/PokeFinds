"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { WHITE_BUTTON } from "../more-ui";

/** "Eller skriv direkt": textruta + vit Skicka → /api/contact (mejl till vår inkorg). */
export function ContactForm() {
  const t = useTranslations("MerPages");
  const { toast } = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  async function send() {
    if (text.trim().length < 2 || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      if (res.ok) {
        setText("");
        toast({ title: t("contactSent"), variant: "success" });
      } else {
        toast({ title: res.status === 429 ? t("contactTooMany") : t("contactFailed"), variant: "error" });
      }
    } catch {
      toast({ title: t("contactFailed"), variant: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <label htmlFor="kontakt-text" className="mt-[22px] block text-[13px] font-semibold text-ink-muted">
        {t("contactWrite")}
      </label>
      <textarea
        id="kontakt-text"
        value={text}
        maxLength={4000}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("contactPlaceholder")}
        className="mt-2 block h-[120px] w-full resize-none rounded-2xl border border-white/10 bg-[rgba(30,30,34,0.72)] p-3.5 text-base text-ink outline-none placeholder:text-ink-faint [user-select:text]"
      />
      <button
        type="button"
        onClick={() => void send()}
        disabled={busy || text.trim().length < 2}
        className={cn(WHITE_BUTTON, "mt-3 h-[52px] text-base disabled:opacity-50")}
      >
        {t("contactSend")}
      </button>
    </div>
  );
}
