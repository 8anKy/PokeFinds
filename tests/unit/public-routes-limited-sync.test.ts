/**
 * De tunga publika läsrutterna stod utan tak (docs/LAUNCH-CHECKLIST.md 0.3). Middleware kör inte på /api, så
 * varje rutt måste anropa taket själv — och före första databasläsningen.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const src = (f: string) => readFileSync(path.resolve(__dirname, "../../src/app/api", f, "route.ts"), "utf8");

it.each([
  ["products", "await searchProducts("],
  ["products/feed", "await auth()"],
  ["products/count", "await countProducts("],
  ["products/[slug]/offers", "await prisma."],
  ["products/[slug]/prices", "await prisma."],
  ["cards", "await prisma."],
  ["sets", "await prisma."],
  ["sets/[id]", "await prisma."],
  ["search/suggest", "await getIndex()"],
  ["community/posts", "await auth()"],
])("/api/%s har ett IP-tak före läsningen", (route, read) => {
  const code = src(route);
  const get = code.slice(code.indexOf("export async function GET("));
  const limit = get.indexOf("await publicLimit(req, ");
  expect(limit).toBeGreaterThan(0);
  expect(get.indexOf("if (limited) return limited;")).toBeGreaterThan(limit);
  expect(get.indexOf(read)).toBeGreaterThan(limit);
});

it("varje rutt har en egen hink", () => {
  const buckets = ["products", "products/feed", "products/count", "products/[slug]/offers", "products/[slug]/prices", "cards", "sets", "sets/[id]", "search/suggest", "community/posts"]
    .flatMap((r) => [...src(r).matchAll(/publicLimit\(req, "([^"]+)"/g)].map((m) => m[1]));
  expect(new Set(buckets).size).toBe(buckets.length);
});
