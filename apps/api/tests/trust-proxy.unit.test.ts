/** Code review: TRUST_PROXY parsing and its effect on req.ip (no DB). */
import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp, parseTrustProxy } from "@peggy/http";

describe("parseTrustProxy", () => {
  it.each<[string | undefined, boolean | number | string]>([
    [undefined, false], ["", false], ["false", false], ["0", false], ["FALSE", false],
    ["true", true], ["1", 1], ["2", 2], ["10.0.0.0/8, 127.0.0.1", "10.0.0.0/8, 127.0.0.1"], ["loopback", "loopback"],
  ])("%j → %j", (input, expected) => {
    expect(parseTrustProxy(input)).toEqual(expected);
  });
});

const ipApp = (trustProxy?: string) =>
  createApp({ ...(trustProxy !== undefined ? { trustProxy } : {}), routes: (app) => app.get("/ip", (req, res) => { res.json({ ip: req.ip }); }) });

describe("req.ip", () => {
  it("ignores X-Forwarded-For by default (direct exposure; not spoofable)", async () => {
    const r = await request(ipApp()).get("/ip").set("X-Forwarded-For", "203.0.113.9");
    expect(r.body.ip).not.toBe("203.0.113.9");
  });
  it("uses the forwarded client IP when one proxy hop is trusted", async () => {
    const r = await request(ipApp("1")).get("/ip").set("X-Forwarded-For", "198.51.100.1, 203.0.113.9");
    expect(r.body.ip).toBe("203.0.113.9");
  });
});
