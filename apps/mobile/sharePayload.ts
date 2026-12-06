export type SharedFile = { path: string; mimeType?: string | null; fileName?: string | null; size?: number | null; width?: number | null; height?: number | null };
export type ShareRecord = { id: string; uri: string; filename: string; contentType: string; size: number; width?: number; height?: number; createdAt: number };

const MIME_TYPES: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif",
};

function extension(file: SharedFile) {
  const name = file.fileName || file.path;
  return name.split(/[?#]/, 1)[0].match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() || "";
}

function normalizedMime(file: SharedFile) {
  return file.mimeType?.split(";", 1)[0].trim().toLowerCase() || "";
}

function hasGenericMime(mime: string) {
  return !mime || !mime.includes("/") || ["application/octet-stream", "binary/octet-stream", "application/unknown", "application/x-unknown"].includes(mime);
}

export function splitSharedFiles(files: SharedFile[]) {
  const images: SharedFile[] = [];
  let unsupportedFormat = 0;
  let nonImage = 0;
  for (const file of files) {
    const mime = normalizedMime(file);
    const ext = extension(file);
    const extensionMime = MIME_TYPES[ext];
    if (mime.startsWith("image/")) {
      if (Object.values(MIME_TYPES).includes(mime)) images.push(file);
      else unsupportedFormat++;
    } else if (extensionMime && hasGenericMime(mime)) {
      // Some share providers supply application/octet-stream or no MIME type.
      images.push({ ...file, mimeType: extensionMime });
    } else if (["heic", "heif"].includes(ext)) {
      unsupportedFormat++;
    } else {
      nonImage++;
    }
  }
  return { images, unsupportedFormat, nonImage, skipped: unsupportedFormat + nonImage };
}

export function shareSkipNotice(result: ReturnType<typeof splitSharedFiles>) {
  if (!result.skipped) return "";
  const reasons = [
    result.unsupportedFormat ? `${result.unsupportedFormat}件は非対応の画像形式` : "",
    result.nonImage ? `${result.nonImage}件は画像ではない項目` : "",
  ].filter(Boolean);
  return `共有項目のうち${result.skipped}件を取り込みませんでした（${reasons.join("、")}）。Folioでアップロードできる画像はJPEG・PNG・WebP・GIF・HEIC・HEIFです。`;
}

export function shareRecords(files: SharedFile[], id: () => string, now: number): ShareRecord[] {
  return splitSharedFiles(files).images.map((file) => {
    const recordId = id();
    const extMime = MIME_TYPES[extension(file)];
    return { id: recordId, uri: file.path, filename: file.fileName || `共有画像-${recordId}`, contentType: normalizedMime(file) || extMime || "image/jpeg",
    size: file.size || 0, width: file.width || undefined, height: file.height || undefined, createdAt: now,
    };
  });
}
