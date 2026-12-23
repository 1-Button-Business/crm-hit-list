// The tour video must answer byte-range requests, or iPhones will not play it.
// GET /api/health must return only the deploy's git SHA.
import { expect, test } from "vitest";
import worker, { serveVideo } from "./worker";

const file = new Uint8Array(100).map((_, i) => i);
const env = { ASSETS: { fetch: async () => new Response(file) } };
const get = (range?: string) => serveVideo(new Request("https://x/tour.mp4", range ? { headers: { range } } : {}), env);

test("byte ranges", async () => {
  const whole = await get();
  expect(whole.status).toBe(200);
  expect(whole.headers.get("accept-ranges")).toBe("bytes");

  const first = await get("bytes=0-9");
  expect(first.status).toBe(206);
  expect(first.headers.get("content-range")).toBe("bytes 0-9/100");
  expect([...new Uint8Array(await first.arrayBuffer())]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

  expect((await get("bytes=95-")).headers.get("content-range")).toBe("bytes 95-99/100");
  expect((await get("bytes=-5")).headers.get("content-range")).toBe("bytes 95-99/100");
  expect((await get("bytes=90-500")).headers.get("content-range")).toBe("bytes 90-99/100");
  expect((await get("bytes=200-300")).status).toBe(416);
});

const sha = "0123456789abcdef";
const call = (path: string, init: RequestInit | undefined, git: string | undefined) =>
  worker.fetch(new Request("https://crm.1buttonbusiness.com" + path, init), {
    ASSETS: { fetch: async () => new Response("asset-page") },
    GIT_SHA: git,
  });

test("GET /api/health returns only the deploy SHA", async () => {
  const ok = await call("/api/health", undefined, sha);
  expect(ok.status).toBe(200);
  expect(ok.headers.get("content-type")).toContain("application/json");
  expect(ok.headers.get("cache-control")).toBe("no-store");
  expect(ok.headers.get("set-cookie")).toBeNull();
  expect(await ok.json()).toEqual({ ok: true, gitSha: sha });

  const upper = await call("/api/health?member=secret@example.com", undefined, sha.toUpperCase());
  expect(await upper.json()).toEqual({ ok: true, gitSha: sha });

  const withCookie = await call("/api/health", { headers: { cookie: "session=member-secret" } }, sha);
  const body = await withCookie.text();
  expect(body).not.toContain("member-secret");
  expect(body).not.toContain("session");
  expect(body).not.toContain("convex");

  expect(await (await call("/api/health", undefined, undefined)).json()).toEqual({ ok: true, gitSha: "unknown" });
  expect(await (await call("/api/health", undefined, "  ")).json()).toEqual({ ok: true, gitSha: "unknown" });
  expect(await (await call("/api/health", undefined, "not-a-commit")).json()).toEqual({ ok: true, gitSha: "unknown" });
  expect(await (await call("/api/health", undefined, "https://example-name-123.convex.site")).json()).toEqual({ ok: true, gitSha: "unknown" });
  expect(await (await call("/api/health", undefined, "abcdef")).json()).toEqual({ ok: true, gitSha: "unknown" });
  expect(await (await call("/api/health", undefined, "abcdef0")).json()).toEqual({ ok: true, gitSha: "abcdef0" });
  expect(await (await call("/api/health", undefined, "a".repeat(40))).json()).toEqual({ ok: true, gitSha: "a".repeat(40) });
  expect(await (await call("/api/health", undefined, "a".repeat(41))).json()).toEqual({ ok: true, gitSha: "unknown" });

  const slash = await call("/api/health/", undefined, sha);
  expect(slash.status).toBe(200);
  expect(await slash.json()).toEqual({ ok: true, gitSha: sha });

  const head = await call("/api/health", { method: "HEAD" }, sha);
  expect(head.status).toBe(200);
  expect(head.headers.get("content-type")).toContain("application/json");
  expect(head.headers.get("cache-control")).toBe("no-store");
  expect(await head.text()).toBe("");

  expect(await (await call("/api/health", { method: "POST" }, sha)).text()).toBe("asset-page");
  expect(await (await call("/", undefined, sha)).text()).toBe("asset-page");
});
