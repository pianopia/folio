import { useEffect, useRef, useState } from "react";
import { Check, Plus, X } from "lucide-react";
import UploadPreview from "./UploadPreview";
import type { Artwork, Group } from "@folio/shared";
import { apiBase, getAuthToken, request } from "./api";
type Item = {
  id: string;
  file: File;
  preview: string;
  heif: boolean;
  state: "ready" | "uploading" | "done" | "error";
  progress: number;
  error?: string;
};
type Status = {
  destination: "drive" | "storage";
  canUpload: boolean;
  reauthRequired: boolean;
  maxBytes: number;
  directUpload?: boolean;
  maxDirectBytes?: number;
  maxPixels?: number;
};
function upload(
  file: File,
  groupId: string,
  collection: string,
  onProgress: (value: number) => void,
  status: Status | null,
) {
  const contentType = file.type || ({ heic: "image/heic", heif: "image/heif" }[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? "");
  const legacyLimit = status?.maxBytes ?? 20 * 1024 * 1024;
  if (file.size > legacyLimit && status?.directUpload && status.maxDirectBytes) {
    return (async () => {
      const session = await request<{
        uploadId: string; uploadUrl: string; method: "PUT"; headers: Record<string, string>;
      }>("/uploads/init", {
        method: "POST",
        body: JSON.stringify({ groupId, filename: file.name, contentType, size: file.size, collection }),
      });
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(session.method, session.uploadUrl);
        xhr.withCredentials = false;
        xhr.timeout = 120000;
        for (const [key, value] of Object.entries(session.headers)) xhr.setRequestHeader(key, value);
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 95));
        };
        xhr.onerror = () => reject(Error("大きな画像のアップロードに失敗しました。接続または保存先のCORS設定を確認してください。"));
        xhr.ontimeout = () => reject(Error("大きな画像のアップロードがタイムアウトしました。"));
        xhr.onload = () => xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(Error(`大きな画像のアップロードに失敗しました（${xhr.status}）。`));
        xhr.send(file);
      });
      const artwork = await request<Artwork>(`/uploads/${encodeURIComponent(session.uploadId)}/complete`, { method: "POST", body: JSON.stringify({}) });
      onProgress(100);
      return artwork;
    })();
  }
  return new Promise<Artwork>((resolve, reject) => {
    const form = new FormData();
    form.append("file", file);
    form.append("groupId", groupId);
    form.append("collection", collection);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${apiBase()}/api/artworks/upload`);
    xhr.withCredentials = true;
    xhr.timeout = 100000;
    const token = getAuthToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 95));
    };
    xhr.onerror = () =>
      reject(Error("通信に失敗しました。接続を確認してください"));
    xhr.ontimeout = () =>
      reject(
        Error(
          "応答がタイムアウトしました。一覧を確認してから再試行してください",
        ),
      );
    xhr.onload = () => {
      try {
        const body = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) resolve(body);
        else reject(Error(body.error ?? "アップロードに失敗しました"));
      } catch {
        reject(Error("サーバーの応答を確認できませんでした"));
      }
    };
    xhr.send(form);
  });
}
export default function UploadPanel({
  groups,
  initialGroup,
  onUploaded,
}: {
  groups: Group[];
  initialGroup?: string;
  onUploaded: (art: Artwork) => void;
}) {
  const [items, setItems] = useState<Item[]>([]),
    [groupId, setGroupId] = useState(
      initialGroup && groups.some((g) => g.id === initialGroup)
        ? initialGroup
        : (groups[0]?.id ?? ""),
    );
  const [collection, setCollection] = useState("Uploads"),
    [status, setStatus] = useState<Status | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [dragging, setDragging] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const mounted = useRef(true);
  const previews = useRef<string[]>([]),
    input = useRef<HTMLInputElement>(null);
  async function pasteFromClipboard() {
    if (!navigator.clipboard?.read) {
      setError("このブラウザーではクリップボードから画像を読み込めません");
      return;
    }
    try {
      const files: File[] = [];
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((type) => type.startsWith("image/"));
        if (type) {
          const blob = await item.getType(type);
          const extension = type.split("/")[1]?.replace("jpeg", "jpg") || "png";
          files.push(new File([blob], `clipboard-${files.length + 1}.${extension}`, { type }));
        }
      }
      if (!files.length) {
        setError("クリップボードに画像がありません。画像をコピーしてからお試しください");
        return;
      }
      select(files);
    } catch {
      setError("クリップボードを読み込めませんでした。ブラウザーの権限を確認してください");
    }
  }
  useEffect(() => {
    mounted.current = true;
    let current = true;
    request<Status>("/uploads/status")
      .then((s) => {
        if (current) setStatus(s);
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
      mounted.current = false;
      previews.current.forEach(URL.revokeObjectURL);
    };
  }, []);
  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const files = Array.from(event.clipboardData?.items ?? [])
        .filter((item) => item.type.startsWith("image/"))
        .map((item) => item.getAsFile())
        .filter((file): file is File => !!file)
        .map((file, index) => new File([file], file.name || `clipboard-${index + 1}.${file.type.split("/")[1] || "png"}`, { type: file.type }));
      if (files.length) {
        event.preventDefault();
        select(files);
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });
  function select(files: FileList | File[]) {
    if (busy) return;
    const incoming = Array.from(files);
    if (!incoming.length) return;
    setError("");
    const existing = items.filter((item) => item.state !== "done");
    const unique = incoming.filter(
      (file, index) =>
        !existing.some(
          (item) =>
            item.file.name === file.name &&
            item.file.size === file.size &&
            item.file.lastModified === file.lastModified,
        ) &&
        incoming.findIndex(
          (other) =>
            other.name === file.name &&
            other.size === file.size &&
            other.lastModified === file.lastModified,
        ) === index,
    );
    if (existing.length + unique.length > 10) {
      setError(
        "一度に選択できる画像は合計10枚までです。不要な画像を外してから追加してください",
      );
      return;
    }
    if (
        unique.some(
        (file) =>
          file.size > (status?.maxDirectBytes ?? 20 * 1024 * 1024) ||
          !["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"].includes(file.type) && !/\.hei[cf]$/i.test(file.name),
      )
    ) {
      setError(`JPEG・PNG・WebP・GIF・HEIC・HEIFを1枚${Math.floor((status?.maxDirectBytes ?? 20 * 1024 * 1024) / (1024 * 1024))}MB以下で選択してください`);
      return;
    }
    const added: Item[] = unique.map((file) => ({
      id: crypto.randomUUID(),
      file,
      preview: URL.createObjectURL(file),
      heif: file.type === "image/heic" || file.type === "image/heif" || /\.hei[cf]$/i.test(file.name),
      state: "ready",
      progress: 0,
    }));
    const selected = [...existing, ...added];
    previews.current
      .filter((url) => !selected.some((item) => item.preview === url))
      .forEach(URL.revokeObjectURL);
    previews.current = selected.map((item) => item.preview);
    setPreviewId(null);
    setItems(selected);
  }
  function remove(id: string) {
    if (busy) return;
    const index = items.findIndex((item) => item.id === id);
    const item = items[index];
    if (!item) return;
    const remaining = items.filter((item) => item.id !== id);
    if (previewId === id)
      setPreviewId(
        remaining[Math.min(index, remaining.length - 1)]?.id ?? null,
      );
    URL.revokeObjectURL(item.preview);
    previews.current = previews.current.filter((url) => url !== item.preview);
    setItems(remaining);
  }
  function change(id: string, patch: Partial<Item>) {
    setItems((old) => old.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }
  async function submit() {
    if (!groupId || !collection.trim()) {
      setError("グループとコレクションを選択してください");
      return;
    }
    setPreviewId(null);
    setBusy(true);
    setError("");
    try {
      for (const item of items.filter((i) => i.state !== "done")) {
        change(item.id, { state: "uploading", progress: 0, error: undefined });
        try {
          const art = await upload(item.file, groupId, collection.trim(), (p) =>
            change(item.id, { progress: p }), status,
          );
          if (!mounted.current) break;
          change(item.id, { state: "done", progress: 100 });
          onUploaded(art);
        } catch (e) {
          change(item.id, { state: "error", error: (e as Error).message });
        }
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="upload-panel" aria-label="画像をアップロード">
      <p className="upload-destination">
        <strong>
          {!status
            ? "確認中…"
            : status.destination === "drive"
              ? "Google Drive"
              : "Folio（非公開）"}
        </strong>
      </p>
      {status?.reauthRequired && (
        <div className="upload-permission">
          <p>Driveのアップロード権限が必要です。</p>
          <button
            className="button secondary full"
            onClick={async () => {
              try {
                const r = await request<{ url: string }>("/drive/connect");
                window.location.assign(r.url);
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            アップロード権限を追加
          </button>
        </div>
      )}
      {status && !status.canUpload && !status.reauthRequired && (
        <p className="error">アップロードの保存先が準備されていません。</p>
      )}
      <label
        className={`upload-dropzone${dragging ? " dragging" : ""}`}
        title={`JPEG / PNG / WebP / GIF / HEIC / HEIF · ${Math.floor((status?.maxDirectBytes ?? 20 * 1024 * 1024) / (1024 * 1024))}MBまで · 最大10枚 · ドロップ可`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          select(e.dataTransfer.files);
        }}
      >
        <Plus size={22} aria-hidden="true" />
        <strong>
          {items.some((item) => item.state !== "done")
            ? "画像を追加"
            : "画像を選択"}
        </strong>

        <input
          ref={input}
          type="file"
          aria-label="アップロードする画像"
          accept=".jpg,.jpeg,.png,.webp,.gif,.heic,.heif,image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif"
          multiple
          disabled={busy || !status?.canUpload}
          onChange={(e) => {
            if (e.target.files) select(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      <button
        type="button"
        className="button secondary full"
        disabled={busy || !status?.canUpload}
        onClick={pasteFromClipboard}
      >
        クリップボードから貼り付け
      </button>
      <div className="form-row">
        <label>
          グループ
          <select
            value={groupId}
            disabled={busy}
            onChange={(e) => setGroupId(e.target.value)}
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <details className="upload-options">
          <summary>詳細設定</summary>
          <label>
            コレクション
            <input
              value={collection}
              onChange={(e) => setCollection(e.target.value)}
              maxLength={120}
              disabled={busy}
            />
          </label>
        </details>
      </div>
      <ul className="upload-items upload-grid">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="upload-thumbnail-button"
              onClick={() => setPreviewId(item.id)}
              aria-label={`${item.file.name}を大きくプレビュー`}
              title={item.file.name}
              disabled={busy || item.heif}
            >
              {item.heif ? <span className="upload-heif-placeholder">HEIC / HEIF<br />アップロード後にプレビューを生成</span> : <img src={item.preview} alt="" />}
            </button>
            <div className="upload-item-status">
              {item.state === "done" && (
                <Check size={18} aria-label="保存済み" />
              )}
              {item.state === "uploading" && (
                <progress
                  max={100}
                  value={item.progress}
                  aria-label={`${item.file.name}のアップロード進捗`}
                />
              )}
              {item.error && (
                <p role="alert" className="error">
                  {item.error}
                </p>
              )}
            </div>
            <button
              type="button"
              className="upload-remove"
              disabled={busy}
              onClick={() => remove(item.id)}
              aria-label={`${item.file.name}を選択から外す`}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button
        className="button primary full"
        disabled={
          busy ||
          !status?.canUpload ||
          !items.some((i) => i.state !== "done") ||
          !groupId
        }
        onClick={submit}
      >
        {busy
          ? `${items.filter((item) => item.state === "done").length} / ${items.length}枚を保存中…`
          : items.length && items.every((i) => i.state === "done")
            ? "アップロード完了"
            : items.some((i) => i.state !== "done")
              ? `アップロード（${items.filter((i) => i.state !== "done").length}）`
              : "アップロード"}
      </button>
      {previewId && (
        <UploadPreview
          items={items.map((item) => ({
            id: item.id,
            preview: item.preview,
            name: item.file.name,
            size: item.file.size,
            uploaded: item.state === "done",
          }))}
          selectedId={previewId}
          onSelect={setPreviewId}
          onClose={() => setPreviewId(null)}
          onRemove={busy ? undefined : remove}
        />
      )}
    </section>
  );
}
