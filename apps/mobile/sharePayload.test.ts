import { describe, expect, it } from "bun:test";
import { shareRecords, splitSharedFiles } from "./sharePayload";

describe("shared payload mapping", () => {
  it("keeps only image items and reports skipped files", () => {
    const result = splitSharedFiles([
      { path: "file:///a.jpg", mimeType: "image/jpeg" },
      { path: "file:///b.pdf", mimeType: "application/pdf" },
      { path: "file:///c.png", mimeType: "IMAGE/PNG" },
    ]);
    expect(result.images.map((file) => file.path)).toEqual(["file:///a.jpg", "file:///c.png"]);
    expect(result.skipped).toBe(1);
  });

  it("preserves original names, MIME types, size, and dimensions", () => {
    const records = shareRecords([{ path: "file:///original.heic", fileName: "original.heic", mimeType: "image/heic", size: 1234, width: 4000, height: 3000 }], () => "id", 99);
    expect(records).toEqual([{ id: "id", uri: "file:///original.heic", filename: "original.heic", contentType: "image/heic", size: 1234, width: 4000, height: 3000, createdAt: 99 }]);
  });
});
