/**
 * SCOUTR-RAMEN PÅ TRADERA-ANNONSENS FÖRSTA BILD (förhandsvisning TRADERA_FRAME, 2026-12-03).
 *
 * Säljarens eget foto läggs mitt i en svart kvadrat med Scoutrs märke + namn i en
 * remsa UNDER fotot — samma upplägg som butikernas ramar i Traderas sökresultat.
 *
 * ⛔ Traderas regler ("Försäljning utanför Tradera"): ingen hänvisning till andra
 *    handelsplatser "i text eller bild". Därför BARA märke + namn: aldrig
 *    App Store-/Google Play-knappar, aldrig en webbadress, aldrig en uppmaning.
 * ⛔ Märket får aldrig täcka varan — bilden ska visa objektet (Traderas bildregler).
 *    Fotot ritas helt (contain), remsan ligger utanför det.
 * ⛔ Bara FÖRSTA bilden (sökresultatets bild); övriga skickas orörda.
 * ⛔ Släpps inte för alla förrän Tradera sagt ja skriftligt (ägarbeslut 2026-12-03).
 */

const SIZE = 1600;
const LOGO_SRC = "/brand/scoutr-logo.png";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("bilden gick inte att läsa"));
    img.src = src;
  });
}

/** data:-URL in → ny JPEG-data:-URL med ramen. */
export async function frameListingImage(dataUrl: string): Promise<string> {
  const [photo, logo] = await Promise.all([loadImage(dataUrl), loadImage(LOGO_SRC)]);
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas saknas");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, SIZE, SIZE);

  // Fotot: inom en ruta överst, hela fotot syns (contain).
  const boxTop = SIZE * 0.035;
  const boxH = SIZE * 0.8;
  const boxW = SIZE * 0.92;
  const scale = Math.min(boxW / photo.naturalWidth, boxH / photo.naturalHeight);
  const w = photo.naturalWidth * scale;
  const h = photo.naturalHeight * scale;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo, (SIZE - w) / 2, boxTop + (boxH - h) / 2, w, h);

  // Remsan: märke + "Scoutr", centrerat under fotot.
  const cy = boxTop + boxH + (SIZE - boxTop - boxH) / 2;
  const logoSize = SIZE * 0.055;
  const family = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  ctx.font = `700 ${Math.round(SIZE * 0.045)}px ${family}`;
  ctx.textBaseline = "middle";
  const text = "Scoutr";
  const gap = SIZE * 0.012;
  const total = logoSize + gap + ctx.measureText(text).width;
  const x0 = (SIZE - total) / 2;
  ctx.drawImage(logo, x0, cy - logoSize / 2, logoSize, logoSize);
  ctx.fillStyle = "#e1e1e1";
  ctx.fillText(text, x0 + logoSize + gap, cy);

  return canvas.toDataURL("image/jpeg", 0.9);
}
