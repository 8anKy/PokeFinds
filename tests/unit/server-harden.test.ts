import { readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** server/harden.cjs förladdas före `next start` — se filhuvudet för vilka hål den stänger. */
describe("server/harden.cjs", () => {
  let server: http.Server;
  let port: number;
  let upgraded = false;

  beforeAll(async () => {
    createRequire(import.meta.url)("../../server/harden.cjs");
    server = http.createServer((_req, res) => res.end("ok"));
    server.on("upgrade", (_req, socket) => {
      upgraded = true;
      socket.end("proxied");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const raw = (text: string) =>
    new Promise<string>((resolve) => {
      let out = "";
      const s = net.connect(port, "127.0.0.1", () => s.write(text));
      s.on("data", (d) => (out += d));
      s.on("error", () => {});
      s.on("close", () => resolve(out));
    });

  it("stänger varje WebSocket-uppgradering utan att den når Next", async () => {
    const upgrade = "Host: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n";
    expect(await raw("GET http://127.0.0.1:1/ HTTP/1.1\r\n" + upgrade)).toBe("");
    expect(await raw("GET / HTTP/1.1\r\n" + upgrade)).toBe("");
    expect(upgraded).toBe(false);
  });

  it("avvisar full adress i förfrågningsraden men släpper igenom vanliga förfrågningar", async () => {
    expect(await raw("GET http://intern:8080/ HTTP/1.1\r\nHost: x\r\n\r\n")).toMatch(/^HTTP\/1\.1 400/);
    expect(await raw("GET /sets HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")).toMatch(/^HTTP\/1\.1 200[\s\S]*ok$/);
  });

  it("är inkopplad i Dockerfile, och bildoptimeraren är av", () => {
    expect(readFileSync("Dockerfile", "utf8")).toContain("node -r ./server/harden.cjs node_modules/next/dist/bin/next start");
    expect(readFileSync("next.config.mjs", "utf8")).toMatch(/images: \{[\s\S]*?unoptimized: true/);
  });
});
