import sharp, { type Metadata } from "sharp";
import convertHeic from "heic-convert";
import { Storage } from "@google-cloud/storage";
import { HTTPException } from "hono/http-exception";
import { Readable } from "node:stream";
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_DIRECT_UPLOAD_BYTES = 100 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 64_000_000;
export const MAX_NON_JPEG_PIXELS = 16_000_000;
// WASM HEVC decode materializes a full raster (32 MP is ~128 MiB RGBA) plus
// WASM and JPEG buffers, so this conservative ceiling fits the 1 GiB service.
export const MAX_HEIF_PIXELS = 32_000_000;
export const DIRECT_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "image/heic": "heif", "image/heif": "heif",
};
export function equivalentImageTypes(a: string, b: string) {
  return a === b || ((a === "image/heic" || a === "image/heif") && (b === "image/heic" || b === "image/heif"));
}
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
sharp.cache(false);
sharp.concurrency(1);
export type PreparedImage = {
  bytes: Buffer;
  contentType: string;
  filename: string;
  width: number;
  height: number;
  previews: Record<512 | 1024, Buffer>;
};
export async function prepareImage(file: File): Promise<PreparedImage> {
  if (!file.size || file.size > MAX_UPLOAD_BYTES)
    throw new HTTPException(413, {
      message: "画像は1枚20MB以下にしてください",
    });
  const bytes = Buffer.from(await file.arrayBuffer());
  let previewBytes = bytes;
  const pipeline = sharp(bytes, {
    limitInputPixels: 48_000_000,
    failOn: "warning",
  });
  try {
    const info = await pipeline.metadata();
    const formats: Record<string, string> = {
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
      gif: "image/gif",
      heif: file.type === "image/heic" || file.type === "image/heif" ? file.type : file.name.toLowerCase().endsWith(".heif") ? "image/heif" : "image/heic",
    };
    const contentType = formats[info.format ?? ""];
    if (!contentType || !info.width || !info.height || info.width * info.height > (info.format === "heif" ? MAX_HEIF_PIXELS : 32_000_000)) throw Error();
    if (info.format === "heif") previewBytes = Buffer.from(await convertHeic({ buffer: bytes, format: "JPEG", quality: 0.9 }));
    const previewPipeline = sharp(previewBytes);
    const small = await previewPipeline
      .clone()
      .rotate()
      .resize(512, 512, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    const large = await previewPipeline
      .clone()
      .rotate()
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer();
    return {
      bytes,
      contentType,
      filename:
        file.name.replace(/[\x00-\x1f\x7f/\\]/g, "_").slice(0, 200) || "image",
      width: info.width,
      height: info.height,
      previews: { 512: small, 1024: large },
    };
  } catch {
    throw new HTTPException(415, {
      message: "JPEG・PNG・WebP・GIF・HEIC・HEIFの画像を選択してください（HEIC・HEIFは最大3200万画素）",
    });
  }
}
export interface ObjectStorage {
  save(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  read(key: string): Promise<Uint8Array>;
  remove(key: string): Promise<void>;
  createResumableUpload?(key: string, size: number, contentType: string, origin?: string): Promise<string>;
  stat?(key: string): Promise<{ size: number; contentType?: string }>;
  openRead?(key: string): NodeJS.ReadableStream;
}
export function cloudStorage(
  bucketName = process.env.UPLOAD_BUCKET,
): ObjectStorage | undefined {
  if (!bucketName) return;
  const bucket = new Storage().bucket(bucketName);
  return {
    async save(key, bytes, contentType) {
      await bucket
        .file(key)
        .save(Buffer.from(bytes), {
          resumable: false,
          validation: "crc32c",
          preconditionOpts: { ifGenerationMatch: 0 },
          metadata: { contentType, cacheControl: "no-store" },
        });
    },
    async read(key) {
      return (await bucket.file(key).download())[0];
    },
    async createResumableUpload(key, size, contentType, origin) {
      const [url] = await bucket.file(key).createResumableUpload({
        origin,
        metadata: { contentType, contentLength: size, cacheControl: "no-store" },
        preconditionOpts: { ifGenerationMatch: 0 },
      });
      return url;
    },
    async stat(key) {
      const [metadata] = await bucket.file(key).getMetadata();
      return { size: Number(metadata.size), contentType: metadata.contentType };
    },
    openRead(key) {
      return bucket.file(key).createReadStream({ validation: false });
    },
    async remove(key) {
      await bucket.file(key).delete({ ignoreNotFound: true });
    },
  };
}

/**
 * Validate/thumbnail a direct-upload original without buffering the original.
 * JPEG is allowed to 64 MP because libvips can shrink JPEGs during decode before
 * creating the tiny previews. PNG/WebP/GIF stay at 16 MP: their full raster can
 * require ~64 MiB at 16 MP (RGBA), while a 64 MP raster alone is ~256 MiB;
 * decoder/encoder overhead at 32-64 MP could exhaust the service's 1 GiB limit.
 * HEIF uses WASM libheif to make an in-memory JPEG preview source, then Sharp
 * encodes previews sequentially. HEIC sequences use their primary image.
 */
export async function prepareDirectPreviews(
  stream: () => NodeJS.ReadableStream | Promise<NodeJS.ReadableStream>,
  declaredType: string,
) {
  const expected = DIRECT_IMAGE_TYPES[declaredType];
  if (!expected) throw new HTTPException(415, { message: "JPEG・PNG・WebP・GIF・HEIC・HEIFを選択してください" });
  const pixelLimit = expected === "jpeg" ? MAX_IMAGE_PIXELS : expected === "heif" ? MAX_HEIF_PIXELS : MAX_NON_JPEG_PIXELS;
  if (expected === "heif") {
    let source: NodeJS.ReadableStream | undefined;
    let sourceReady = false;
    let sourceFailed = false;
    let onSourceError: (() => void) | undefined;
    try {
      source = await stream();
      sourceReady = true;
      onSourceError = () => { sourceFailed = true; };
      source.on("error", onSourceError);
      const chunks: Buffer[] = [];
      for await (const chunk of source as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(chunk));
      source.removeListener("error", onSourceError);
      const original = Buffer.concat(chunks);
      const info = await sharp(original, { limitInputPixels: pixelLimit }).metadata();
      if (info.format !== "heif" || !info.width || !info.height || info.width * info.height > pixelLimit) throw Error();
      const previewSource = Buffer.from(await convertHeic({ buffer: original, format: "JPEG", quality: 0.9 }));
      const small = await sharp(previewSource).rotate().resize(512, 512, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
      const large = await sharp(previewSource).rotate().resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
      return { width: info.width, height: info.height, contentType: declaredType, previews: { 512: small, 1024: large } };
    } catch {
      if (source && onSourceError) source.removeListener("error", onSourceError);
      (source as (NodeJS.ReadableStream & { destroy?: () => void }) | undefined)?.destroy?.();
      if (!sourceReady || sourceFailed) throw new HTTPException(502, { message: "画像の読み込みに失敗しました。少し待って再試行してください" });
      throw new HTTPException(415, { message: `HEIC・HEIFを読み込めません。最大3200万画素です。` });
    }
  }
  let source: NodeJS.ReadableStream | undefined;
  let sourceFailed = false;
  let sourceFailure: unknown;
  let destroyInput: ((error?: Error) => void) | undefined;
  let removeSourceErrorListener: (() => void) | undefined;
  let tasks: Promise<{ result: [Metadata, Buffer, Buffer] } | { error: unknown }> | undefined;
  try {
    try {
      source = await stream();
    } catch (error) {
      sourceFailed = true;
      sourceFailure = error;
      throw error;
    }
    const input = sharp({ limitInputPixels: pixelLimit, sequentialRead: true, failOn: "warning" });
    // Consume the writable input's emitted error; the metadata and clone promises
    // carry it to the caller, where source I/O can be distinguished from decoding.
    input.on("error", () => {});
    destroyInput = (error) => input.destroy(error);
    const metadata = input.metadata();
    const smallPreview = input.clone().rotate().resize(512, 512, { fit: "inside", withoutEnlargement: true, fastShrinkOnLoad: true }).webp({ quality: 82 }).toBuffer();
    // Attach rejection handling before piping the source so failures cannot become
    // unhandled while Sharp is decoding the stream.
    tasks = Promise.all([metadata, smallPreview]).then(async ([info, small]) => [info, small, await input.clone().rotate().resize(1024, 1024, { fit: "inside", withoutEnlargement: true, fastShrinkOnLoad: true }).webp({ quality: 85 }).toBuffer()] as [Metadata, Buffer, Buffer]).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    let rejectSourceFailure!: (error: unknown) => void;
    const sourceFailureTask = new Promise<never>((_resolve, reject) => { rejectSourceFailure = reject; });
    const onSourceError = (error: Error) => {
      sourceFailed = true;
      sourceFailure = error;
      input.destroy(error);
      rejectSourceFailure(error);
    };
    source.on("error", onSourceError);
    removeSourceErrorListener = () => source?.removeListener("error", onSourceError);
    source.pipe(input);
    const settled = await Promise.race([tasks, sourceFailureTask]);
    removeSourceErrorListener();
    if ("error" in settled) throw settled.error;
    const [info, small, large] = settled.result;
    if (info.format !== expected || !info.width || !info.height || info.width * info.height > pixelLimit || (expected !== "heif" && (info.pages ?? 1) > 1)) throw Error("unsupported, multi-frame, or too many pixels");
    return { width: info.width, height: info.height, contentType: declaredType, previews: { 512: small, 1024: large } };
  } catch {
    source?.unpipe();
    const destroyable = source as (NodeJS.ReadableStream & { destroy?: () => void }) | undefined;
    destroyable?.destroy?.();
    removeSourceErrorListener?.();
    destroyInput?.(sourceFailed ? sourceFailure as Error : undefined);
    if (sourceFailed) {
      throw new HTTPException(502, { message: "画像の読み込みに失敗しました。少し待って再試行してください" });
    }
    throw new HTTPException(415, { message: `画像を読み込めません。JPEGは最大6400万画素、PNG・WebP・GIFは最大1600万画素、HEIC・HEIFは最大3200万画素です。HEICシーケンスはプライマリ画像を使用します。` });
  }
}

export function readableFromWeb(stream: ReadableStream<Uint8Array>) {
  return Readable.fromWeb(stream as unknown as import("node:stream/web").ReadableStream<Uint8Array>);
}
export async function uploadDriveImage(
  access: string,
  folderId: string,
  image: PreparedImage,
) {
  const boundary = `folio_${crypto.randomUUID()}`;
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: image.filename, parents: [folderId] })}\r\n`,
    `--${boundary}\r\nContent-Type: ${image.contentType}\r\n\r\n`,
    new Uint8Array(image.bytes),
    `\r\n--${boundary}--\r\n`,
  ]);
  const response = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,thumbnailLink,thumbnailVersion",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${access}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
      signal: AbortSignal.timeout(60000),
    },
  );
  if (!response.ok)
    throw new HTTPException(response.status === 403 ? 403 : 502, {
      message:
        response.status === 403
          ? "Driveへのアップロードが許可されませんでした。追加権限・空き容量を確認してください"
          : "Driveへのアップロードに失敗しました。再試行してください",
    });
  const file = (await response.json()) as {
    id: string;
    name: string;
    mimeType: string;
    thumbnailLink?: string;
    thumbnailVersion?: string;
  };
  if (!/^[a-zA-Z0-9_-]+$/.test(file.id)) throw new HTTPException(502);
  return file;
}
