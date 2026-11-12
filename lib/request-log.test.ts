import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { installRequestLog } from "./request-log";

describe("installRequestLog", () => {
  let server: http.Server;
  let base: string;
  const logs: string[] = [];

  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation((line: string) => {
      logs.push(line);
    });
    installRequestLog();
    installRequestLog(); // twice: still one line per request
    server = http.createServer((req, res) => {
      res.statusCode = req.url?.startsWith("/api/missing") ? 404 : 200;
      res.end("ok");
    });
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await new Promise((r) => server.close(r));
  });

  const settle = () => new Promise((r) => setTimeout(r, 20));

  it("logs an /api request as one JSON line, path without the query", async () => {
    logs.length = 0;
    await fetch(`${base}/api/customer/bookings?date=2026-11-12`, {
      headers: { "x-request-id": "req-1" },
    });
    await settle();
    expect(logs).toHaveLength(1);
    const line = JSON.parse(logs[0]);
    expect(line).toMatchObject({
      type: "api",
      method: "GET",
      path: "/api/customer/bookings",
      status: 200,
      reqId: "req-1",
    });
    expect(typeof line.ms).toBe("number");
  });

  it("records the response status", async () => {
    logs.length = 0;
    await fetch(`${base}/api/missing`, { method: "POST" });
    await settle();
    expect(JSON.parse(logs[0])).toMatchObject({ method: "POST", status: 404 });
  });

  it("ignores everything outside /api", async () => {
    logs.length = 0;
    await fetch(`${base}/book`);
    await settle();
    expect(logs).toHaveLength(0);
  });
});
