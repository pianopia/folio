import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { File } from "expo-file-system";
import * as LegacyFileSystem from "expo-file-system/legacy";
import type { Artwork } from "@folio/shared";
import { BurstQueue, uploadBurstItem, type BurstItem, type BurstResult } from "./burstQueue";

const KEY = "folio-burst-queue-v1";
const bytesLabel = (n: number) => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)}GB` : `${(n / 1024 ** 2).toFixed(0)}MB`;

export type BurstRuntime = { api: string; token: string; userId: string; online: boolean; onUploaded: (art: Artwork) => void };
export const runtime: BurstRuntime = { api: "", token: "", userId: "", online: true, onUploaded: () => {} };
export function configureBurstRuntime(next: Pick<BurstRuntime, "api" | "token" | "userId" | "onUploaded">) {
  Object.assign(runtime, next);
}
let sharedQueue: BurstQueue | null = null;
let healthTimer: ReturnType<typeof setInterval> | null = null;
let appStateSubscription: ReturnType<typeof AppState.addEventListener> | null = null;
const onlineSubscribers = new Set<(online: boolean) => void>();
export function subscribeOnline(listener: (online: boolean) => void) {
  onlineSubscribers.add(listener);
  return () => onlineSubscribers.delete(listener);
}

function publishOnline(online: boolean) {
  runtime.online = online;
  for (const subscriber of onlineSubscribers) subscriber(online);
  if (online) sharedQueue?.resume();
}
export function getSharedQueue() {
  if (!sharedQueue) sharedQueue = new BurstQueue({
    storage: { get: () => AsyncStorage.getItem(KEY), set: (value) => AsyncStorage.setItem(KEY, value) },
    files: { exists: async (uri) => new File(uri).exists, remove: async (uri) => { const f = new File(uri); if (f.exists) f.delete(); } },
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    online: () => runtime.online && !!runtime.userId && !!runtime.token,
    userId: () => runtime.userId,
    upload: async (item, update) => {
      if (!runtime.token || item.userId !== runtime.userId) return { ok: false, status: 403, message: "アカウントが切り替わりました。現在のアカウントでは送信できません。" };
      const collection = item.collection || `撮影モード ${new Date(item.createdAt).toLocaleDateString("ja-JP")}`;
      const request = async (path: string, body?: unknown): Promise<{ response: Response; data: any }> => {
        const response = await fetch(`${runtime.api}${path}`, { method: "POST", headers: { Authorization: `Bearer ${runtime.token}`, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(100000) });
        return { response, data: await response.json().catch(() => ({})) };
      };
      const legacy = async (): Promise<BurstResult> => {
        const form = new FormData();
        form.append("file", { uri: item.uri, name: item.filename, type: item.contentType || "image/jpeg" } as unknown as Blob);
        form.append("groupId", item.groupId);
        form.append("collection", collection);
        const response = await fetch(`${runtime.api}/api/artworks/upload`, { method: "POST", headers: { Authorization: `Bearer ${runtime.token}` }, body: form, signal: AbortSignal.timeout(100000) });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) return { ok: false as const, status: response.status, message: body.error || body.message || "アップロードできませんでした" };
        if (runtime.userId === item.userId) runtime.onUploaded(body as Artwork);
        return { ok: true as const };
      };
      try {
        return await uploadBurstItem(item, update, {
        legacy,
        init: async (current) => {
          const { response, data } = await request("/api/uploads/init", { groupId: current.groupId, filename: current.filename, contentType: current.contentType || "image/jpeg", size: current.size, width: current.width, height: current.height, collection });
          if (!response.ok) return { ok: false, status: response.status, message: data.error || data.message || "アップロードを開始できませんでした" };
          return { uploadId: data.uploadId, uploadUrl: data.uploadUrl, headers: data.headers };
        },
        put: async (current) => {
          const response = await LegacyFileSystem.uploadAsync(current.uploadUrl!, current.uri, { httpMethod: "PUT", uploadType: LegacyFileSystem.FileSystemUploadType.BINARY_CONTENT, headers: current.uploadHeaders });
          if (response.status >= 200 && response.status < 300) return { ok: true };
          let data: any = {}; try { data = JSON.parse(response.body); } catch {}
          return { ok: false, status: response.status, message: data.error || data.message || `画像の送信に失敗しました (${response.status})` };
        },
        complete: async (current) => {
          const { response, data } = await request(`/api/uploads/${encodeURIComponent(current.uploadId!)}/complete`);
          if (!response.ok) return { ok: false, status: response.status, message: data.error || data.message || "画像の確認に失敗しました" };
          if (runtime.userId === item.userId) runtime.onUploaded(data as Artwork);
          return { ok: true };
        },
        });
      } catch (error) {
        publishOnline(false);
        return { ok: false, message: (error as Error).message || "通信に失敗しました", retryable: true };
      }
    },
  });
  return sharedQueue;
}
export function ensureNetworkMonitor() {
  const probe = async () => {
    if (!runtime.api) return;
    try {
      const response = await fetch(`${runtime.api}/api/health`, { signal: AbortSignal.timeout(5000) });
      publishOnline(response.ok);
    } catch { publishOnline(false); }
  };
  if (!healthTimer) {
    void probe();
    healthTimer = setInterval(() => { if (AppState.currentState === "active") void probe(); }, 15000);
    appStateSubscription = AppState.addEventListener("change", (state) => { if (state === "active") void probe(); });
  } else void probe();
}

