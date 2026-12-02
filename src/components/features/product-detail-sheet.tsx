"use client";

/**
 * KORTVYNS ARK ("Visa i kurvan", betygen som rutnät) — samma form som nya Samlingen:
 * telefonen får arket som glider upp och dras ned, bred skärm (lg) en panel till höger
 * under sajtens sidhuvud. Formen ägs av `samling-v2-panel.tsx`; här finns bara lagret.
 *
 * ⛔ Lagret ligger i en PORTAL: kortvyn ritas också i produkt-overlayn, som rullar i sin
 *    egen yta och flyttas med transform under svepet — ett `fixed` barn där inne hade
 *    följt med sidan i stället för skärmen.
 * ⛔ Monteras först när arket öppnats en gång (två ständigt monterade lager per produktvy
 *    vore DOM för ingenting) och ligger sedan kvar, så att arket också glider NED.
 */
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { SamlingSheet, SamlingSheetLayer } from "@/app/[locale]/(portfolio)/samling/samling-v2-panel";

export function ProductDetailSheet({
  open,
  title,
  closeLabel,
  onClose,
  children,
  hideTitle,
}: {
  open: boolean;
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
  /** Arket ritar sin egen rubrik (Utforskas ark: rubriken står kvar när listan rullar). */
  hideTitle?: boolean;
}) {
  // 0 = inte monterat, 1 = monterat men stängt (en bildruta), 2 = följer `open`.
  // Steget emellan ger panelen på bred skärm ett stängt läge att glida IN från.
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    if (stage === 0) {
      if (open) setStage(1);
      return;
    }
    if (stage !== 1) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setStage(2));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [open, stage]);
  if (stage === 0 || typeof document === "undefined") return null;
  const shown = open && stage === 2;
  return createPortal(
    <SamlingSheetLayer active={shown}>
      <SamlingSheet open={shown} title={title} hideTitle={hideTitle} closeLabel={closeLabel} onClose={onClose}>
        {children}
      </SamlingSheet>
    </SamlingSheetLayer>,
    document.body
  );
}
