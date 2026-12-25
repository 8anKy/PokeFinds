import { readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/** server/harden.cjs förladdas före `next start` — se filhuvudet för vilka hål den stänger. */
describe("server/harden.cjs", () => {
  let server: http.Server;
  let port: number;
  let upgraded = false;
  let handled = 0;
  let harden: { ruleFor: (p: string) => { max: number; marks: number; path: string } };

  beforeAll(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    harden = createRequire(import.meta.url)("../../server/harden.cjs");
    server = http.createServer((req, res) => {
      handled++;
      if (req.url === "/sida") res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=3023700");
      if (req.url === "/om") res.setHeader("Cache-Control", "s-maxage=31536000");
      if (req.url === "/api/data") res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=1500");
      let n = 0;
      req.on("data", (d: Buffer) => (n += d.length));
      req.on("error", () => {});
      req.on("end", () => res.end("ok " + n));
    });
    server.on("upgrade", (_req, socket) => {
      upgraded = true;
      socket.end("proxied");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    vi.restoreAllMocks();
    server.closeAllConnections();
    return new Promise<void>((r) => server.close(() => r()));
  });

  const raw = (text: string) =>
    new Promise<string>((resolve) => {
      let out = "";
      const s = net.connect(port, "127.0.0.1", () => s.write(text));
      s.on("data", (d) => (out += d));
      s.on("error", () => {});
      s.on("close", () => resolve(out));
    });
  const send = (path: string, body: string | Buffer, chunked = false, method = "POST") =>
    new Promise<string>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port, path, method, agent: false }, (res) => {
        let out = "";
        res.on("data", (d) => (out += d));
        res.on("end", () => resolve(res.statusCode + " " + out));
        res.on("error", () => resolve("avbruten"));
      });
      req.on("error", () => resolve("avbruten"));
      if (chunked) req.setHeader("transfer-encoding", "chunked");
      else req.setHeader("content-length", Buffer.byteLength(body));
      req.end(body);
    });

  it("stänger varje WebSocket-uppgradering utan att den når Next", async () => {
    const upgrade = "Host: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n";
    expect(await raw("GET http://127.0.0.1:1/ HTTP/1.1\r\n" + upgrade)).toBe("");
    expect(await raw("GET / HTTP/1.1\r\n" + upgrade)).toBe("");
    expect(upgraded).toBe(false);
  });

  it("avvisar full adress i förfrågningsraden men släpper igenom vanliga förfrågningar", async () => {
    expect(await raw("GET http://intern:8080/ HTTP/1.1\r\nHost: x\r\n\r\n")).toMatch(/^HTTP\/1\.1 400/);
    expect(await send("/sets", "", false, "GET")).toBe("200 ok 0");
  });

  it("sidor tar inte emot POST, inte heller via /api/../", async () => {
    const before = handled;
    expect(await send("/", "x")).toMatch(/^405/);
    expect(await send("/en/produkter", "x")).toMatch(/^405/);
    expect(await raw("POST /api/../ HTTP/1.1\r\nHost: x\r\nContent-Length: 1\r\n\r\nx")).toMatch(/^HTTP\/1\.1 405/);
    expect(handled).toBe(before);
  });

  it("appens inbyggda proxyväg finns inte på webben", async () => {
    expect(await send("/sv/_capacitor_http_interceptor_?u=x", "", false, "GET")).toMatch(/^404/);
    expect(await send("/%5Fcapacitor%5Fhttp_interceptor_", "", false, "GET")).toMatch(/^404/);
  });

  it("API-anrop under taket går igenom orörda, både med längd och i bitar", async () => {
    const body = JSON.stringify({ a: "x".repeat(200_000) });
    expect(await send("/api/collection", body)).toBe("200 ok " + body.length);
    expect(await send("/api/collection", body, true)).toBe("200 ok " + body.length);
    const photo = JSON.stringify({ image: "A".repeat(3_500_000) });
    expect(await send("/api/scanner/identify", photo)).toBe("200 ok " + photo.length);
  });

  it("deklarerad längd över taket ⇒ 413, och en klient som ljuger bryts", async () => {
    expect(await send("/api/track", "x".repeat(70_000))).toMatch(/^413/);
    expect(await send("/api/track", "x".repeat(70_000), true)).toBe("avbruten");
    expect(await send("/api/scanner/identify", "x".repeat(6 * 1024 * 1024))).not.toMatch(/^200/);
  });

  it("en liten kropp med hundratusentals värden bryts (heap-kraschen genom JSON/zod)", async () => {
    expect(await send("/api/scanner/identify-art", '{"fingerprints":[' + "0,".repeat(200_000) + "0]}")).toBe("avbruten");
    expect(await send("/api/collection", "[" + "[],".repeat(100_000) + "[]]")).toBe("avbruten");
  });

  it("sidornas Cache-Control ser ut som i Next 14, API-svarens rörs inte", async () => {
    const cc = async (p: string) => (await raw(`GET ${p} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)).match(/cache-control: (.*)\r/i)?.[1];
    expect(await cc("/sida")).toBe("s-maxage=300, stale-while-revalidate");
    expect(await cc("/om")).toBe("s-maxage=31536000, stale-while-revalidate");
    expect(await cc("/api/data")).toBe("public, s-maxage=300, stale-while-revalidate=1500");
  });

  it("taken följer rutternas egna gränser", () => {
    const MB = 1024 * 1024;
    expect(harden.ruleFor("/api/tradera/sell").max).toBeGreaterThan(32 * MB);
    expect(harden.ruleFor("/api/grading/grade").max).toBeGreaterThan(16 * MB);
    expect(harden.ruleFor("/api/collection/import/preview").max).toBeGreaterThanOrEqual(6 * MB);
    expect(harden.ruleFor("/api/webhooks/stripe").max).toBeGreaterThanOrEqual(MB);
    expect(harden.ruleFor("/apier").path).toBe("");
  });

  it("är inkopplad i Dockerfile, och bildoptimeraren är av", () => {
    expect(readFileSync("Dockerfile", "utf8")).toContain("node -r ./server/harden.cjs node_modules/next/dist/bin/next start");
    expect(readFileSync("next.config.mjs", "utf8")).toMatch(/images: \{[\s\S]*?unoptimized: true/);
  });
});
