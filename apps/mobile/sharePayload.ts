export type SharedFile = { path: string; mimeType?: string | null; fileName?: string | null; size?: number | null; width?: number | null; height?: number | null };
export type ShareRecord = { id: string; uri: string; filename: string; contentType: string; size: number; width?: number; height?: number; createdAt: number };

export function splitSharedFiles(files: SharedFile[]) {
  const images = files.filter((file) => file.mimeType?.toLowerCase().startsWith("image/"));
  return { images, skipped: files.length - images.length };
}

export function shareRecords(files: SharedFile[], id: () => string, now: number): ShareRecord[] {
  return splitSharedFiles(files).images.map((file) => {
    const recordId = id();
    return { id: recordId, uri: file.path, filename: file.fileName || `共有画像-${recordId}`, contentType: file.mimeType || "image/jpeg",
    size: file.size || 0, width: file.width || undefined, height: file.height || undefined, createdAt: now,
    };
  });
}
