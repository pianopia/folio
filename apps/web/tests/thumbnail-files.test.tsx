import { afterEach, test, expect } from "bun:test";
import React from "react";
import type { Artwork } from "@folio/shared";
import { artworkFileLink, downloadArtworkFile, ThumbnailFileActions } from "../app/ui/thumbnail-files";
import { cleanup, dom, fireEvent, render, screen } from "./dom";

afterEach(cleanup);
const art: Artwork = { id: "art-1", title: "Original", groupId: "g", collection: "c", url: "/api/artworks/art-1/image", tags: [], favorite: false, createdAt: "2026-01-01", source: "storage", contentType: "image/heic" };

test("thumbnail file actions render accessible labels and copy uses the absolute authenticated app route", async () => {
  let copied = "";
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { copied = value; } } });
  render(<ThumbnailFileActions onCopy={() => void navigator.clipboard.writeText(artworkFileLink(art, "https://folio.example"))} onDownload={() => {}} />);
  expect(screen.getByRole("button", { name: "リンクをコピー" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "ダウンロード" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "リンクをコピー" }));
  await Promise.resolve();
  expect(copied).toBe("https://folio.example/api/artworks/art-1/image");
});

test("download requests the original download route and saves a HEIC filename", async () => {
  const originalFetch = globalThis.fetch;
  const originalCreate = URL.createObjectURL;
  let requested = "", saved = "";
  globalThis.fetch = (async (input: RequestInfo | URL) => { requested = String(input); return new Response(new Blob([new Uint8Array([1, 2, 3])]), { status: 200 }); }) as typeof fetch;
  URL.createObjectURL = (() => "blob:download") as typeof URL.createObjectURL;
  const click = dom.HTMLAnchorElement.prototype.click;
  dom.HTMLAnchorElement.prototype.click = function () { saved = this.download; };
  try {
    render(<ThumbnailFileActions onCopy={() => {}} onDownload={() => void downloadArtworkFile(art, "https://folio.example", "token")} />);
    fireEvent.click(screen.getByRole("button", { name: "ダウンロード" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requested).toBe("https://folio.example/api/artworks/art-1/image?download=1");
    expect(saved).toBe("Original.heic");
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreate;
    dom.HTMLAnchorElement.prototype.click = click;
  }
});
