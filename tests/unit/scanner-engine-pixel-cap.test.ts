/**
 * En enfärgad PNG på 1 MB kan packas upp till 3 GB och ta ner skannermotorn. Taket är en miljövariabel som
 * OpenCV läser vid start, så den bor i avbildningen — och motorn måste fånga felet den ger.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const read = (f: string) => readFileSync(path.resolve(__dirname, "../../scanner-engine", f), "utf8");

it("avbildningen kapar bildstorleken, med marginal till riktiga bilder", () => {
  const env = read("Dockerfile").match(/^ENV .*OPENCV_IO_MAX_IMAGE_PIXELS=(\d+)/m);
  const max = Number(env?.[1]);
  expect(max).toBeGreaterThanOrEqual(12_000_000); // en 12 MP-bild från en telefon ska gå
  expect(max).toBeLessThanOrEqual(50_000_000);
});

it("identify svarar bad-image i stället för att kasta när taket nås", () => {
  const src = read("engine.py");
  const body = src.slice(src.indexOf("def identify("), src.indexOf('return {"error": "bad-image"}'));
  expect(body).toMatch(/try:\s+color = cv2\.imdecode/);
  expect(body).toContain("except cv2.error");
});
