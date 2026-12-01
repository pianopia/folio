import { describe, expect, it } from "bun:test";
import { shareRecords, shareSkipNotice, splitSharedFiles } from "./sharePayload";

describe("shared payload mapping", () => {
  it("keeps supported images, recognizes extensions when MIME is missing or odd, and reports skip reasons", () => {
    const result = splitSharedFiles([
      { path: "file:///a.jpg", mimeType: "image/jpeg" },
      { path: "file:///b.pdf", mimeType: "application/pdf" },
      { path: "file:///c.png", mimeType: "IMAGE/PNG" },
      { path: "file:///d.HEIC", fileName: "d.HEIC", mimeType: "image/heic" },
      { path: "file:///e.PNG", fileName: "e.PNG", mimeType: "application/octet-stream" },
      { path: "file:///f.webp", fileName: "f.webp" },
      { path: "file:///g.jpg", fileName: "g.jpg", mimeType: "application/pdf" },
    ]);
    expect(result.images.map((file) => file.path)).toEqual(["file:///a.jpg", "file:///c.png", "file:///e.PNG", "file:///f.webp"]);
    expect(result).toMatchObject({ skipped: 3, unsupportedFormat: 1, nonImage: 2 });
    expect(shareSkipNotice(result)).toContain("JPEG・PNG・WebP・GIFのみ");
    expect(shareSkipNotice(result)).toContain("HEIC・HEIF");
    expect(shareSkipNotice(result)).toContain("2件は画像ではない項目");
  });

  it("preserves accepted originals and normalizes MIME from the filename when absent or odd", () => {
    const records = shareRecords([
      { path: "file:///photo.JPG", fileName: "photo.JPG", mimeType: "application/octet-stream", size: 1234, width: 4000, height: 3000 },
      { path: "file:///anim.gif", fileName: "anim.gif", size: 90 },
      { path: "file:///original.heic", fileName: "original.heic", mimeType: "image/heic", size: 12 },
    ], () => "id", 99);
    expect(records).toEqual([
      { id: "id", uri: "file:///photo.JPG", filename: "photo.JPG", contentType: "image/jpeg", size: 1234, width: 4000, height: 3000, createdAt: 99 },
      { id: "id", uri: "file:///anim.gif", filename: "anim.gif", contentType: "image/gif", size: 90, width: undefined, height: undefined, createdAt: 99 },
    ]);
  });
});
