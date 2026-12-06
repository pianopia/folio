import type { Artwork } from "@folio/shared";
import { Download, Link as LinkIcon } from "lucide-react";
import type { MouseEvent } from "react";

export function ThumbnailFileActions({ onCopy, onDownload }: { onCopy: (event: MouseEvent<HTMLButtonElement>) => void; onDownload: (event: MouseEvent<HTMLButtonElement>) => void }) {
  return <div className="thumbnail-actions">
    <button type="button" aria-label="リンクをコピー" title="リンクをコピー" onClick={onCopy}><LinkIcon size={15} /><span>リンクをコピー</span></button>
    <button type="button" aria-label="ダウンロード" title="ダウンロード" onClick={onDownload}><Download size={15} /><span>ダウンロード</span></button>
  </div>;
}

const extensions: Record<string, string> = {
  "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
  "image/gif": ".gif", "image/heic": ".heic", "image/heif": ".heif",
};

export function artworkFileLink(art: Artwork, origin: string) {
  return art.source === "sample"
    ? art.url
    : new URL(`/api/artworks/${encodeURIComponent(art.id)}/image`, origin).href;
}

export async function downloadArtworkFile(art: Artwork, origin: string, token: string) {
  const url = art.source === "sample" ? art.url : `${artworkFileLink(art, origin)}?download=1`;
  const response = await fetch(url, {
    credentials: "include",
    headers: art.source === "sample" || !token ? {} : { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error("download failed");
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  const ext = art.source === "sample"
    ? new URL(art.url).pathname.match(/\.[a-z0-9]{2,5}$/i)?.[0]
    : undefined;
  anchor.download = /\.[a-z0-9]{2,5}$/i.test(art.title)
    ? art.title
    : `${art.title}${ext ?? extensions[art.contentType ?? ""] ?? ".img"}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}
