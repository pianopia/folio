import { afterEach, expect, test } from "bun:test";
import React from "react";
import Library from "../app/ui/Library";
import { clearDriveCaches, loadDrivePreview } from "../app/ui/drive-client";
import { cleanup, dom, render, screen, waitFor } from "./dom";

afterEach(() => {
  cleanup();
  clearDriveCaches();
});

test("tab return keeps loaded artwork previews and does not reload the library", async () => {
  const counts = new Map<string, number>();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    counts.set(url, (counts.get(url) ?? 0) + 1);
    if (url.endsWith("/api/auth/me"))
      return Response.json({ user: { id: "u", email: "u@example.com", name: "User" }, configured: true });
    if (url.endsWith("/api/library"))
      return Response.json({ groups: [], artworks: [{ id: "art-1", title: "Artwork", url: "", groupId: "g", collection: "Works", tags: [], favorite: false, createdAt: "2026-01-01", source: "drive", driveId: "file-1", ownerId: "u" }] });
    if (url.endsWith("/api/drive/status")) return Response.json({ connected: true });
    if (url.includes("/api/artworks/art-1/thumbnail"))
      return new Response(new Blob(["preview"], { type: "image/webp" }), { status: 200 });
    throw new Error(`Unexpected request: ${url}`);
  }) as typeof fetch;
  const originalCreate = URL.createObjectURL;
  URL.createObjectURL = (() => "blob:preview") as typeof URL.createObjectURL;
  const originalObserver = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.callback([{ isIntersecting: true, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    disconnect() {}
    unobserve() {}
    takeRecords() { return []; }
    root = null;
    rootMargin = "";
    thresholds = [];
  } as unknown as typeof IntersectionObserver;
  try {
    render(<Library />);
    await waitFor(() => expect(counts.get("/api/artworks/art-1/thumbnail?size=512")).toBe(1));
    const version = (await import("../app/ui/drive-client")).driveCacheVersion();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new dom.Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(counts.get("/api/artworks/art-1/thumbnail?size=512")).toBe(1);
    expect(counts.get("/api/auth/me")).toBe(1);
    expect((await import("../app/ui/drive-client")).driveCacheVersion()).toBe(version);
    expect(screen.getByRole("img", { name: "Artwork" })).toBeTruthy();
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreate;
    globalThis.IntersectionObserver = originalObserver;
  }
});

test("clearDriveCaches drops cached preview blobs", async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = (async () => {
    requests++;
    return new Response(new Blob(["preview"], { type: "image/webp" }));
  }) as typeof fetch;
  try {
    await loadDrivePreview("/api/artworks/cache-test/thumbnail?size=512");
    await loadDrivePreview("/api/artworks/cache-test/thumbnail?size=512");
    expect(requests).toBe(1);
    clearDriveCaches();
    await loadDrivePreview("/api/artworks/cache-test/thumbnail?size=512");
    expect(requests).toBe(2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
