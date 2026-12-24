import { describe, expect, it } from "vitest";
import { appLinkPath } from "@/lib/app-links";
import { safeNext } from "@/lib/safe-next";

const B = "https://scoutr.se";
const next = (raw: string | null) => safeNext(raw, "/produkter", B);

describe("safeNext", () => {
  it("släpper igenom egna vägar", () => {
    expect(next("/samling?flik=1#x")).toBe("/samling?flik=1#x");
    expect(next("/forum/t/abc")).toBe("/forum/t/abc");
    expect(next("https://scoutr.se/skanna")).toBe("/skanna");
  });

  it.each([
    "javascript:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,x",
    "https://evil.example/x",
    "//evil.example/x",
    "/\\evil.example",
    "\\\\evil.example",
    "/\t/evil.example",
    "https://scoutr.se//evil.example",
    "https://scoutr.se.evil.example/",
    "https://scoutr.se@evil.example/",
    "/_capacitor_http_interceptor_?u=https%3A%2F%2Fevil.example",
    "/sv/%5Fcapacitor%5Fhttp_interceptor_?u=x",
    "/%2F/evil.example",
    "",
  ])("fäller %j", (raw) => {
    expect(next(raw)).toBe("/produkter");
  });

  it("app-länkar: dubbelt snedstreck är en främmande värd", () => {
    expect(appLinkPath("https://scoutr.se//evil.example/x")).toBeNull();
    expect(appLinkPath("https://scoutr.se/sets")).toBe("/sets");
    expect(appLinkPath("https://scoutr.se/sets/%C3%A5?q=1#x")).toBe("/sets/%C3%A5?q=1#x");
  });

  it.each([
    "/_capacitor_http_interceptor_?u=https%3A%2F%2Fevil.example",
    "/%5Fcapacitor_https_interceptor_/x",
    "/sv/_capacitor_http_interceptor_?u=x",
    "/en/_CAPACITOR_file_/etc",
    "/%2Fevil.example",
    "/%",
  ])("app-länkar: %s öppnas inte i appen", (path) => {
    expect(appLinkPath("https://scoutr.se" + path)).toBeNull();
  });
});
