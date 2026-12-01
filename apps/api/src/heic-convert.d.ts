declare module "heic-convert" {
  export type ConvertOptions = {
    buffer: Buffer;
    format: "JPEG" | "PNG";
    quality?: number;
  };
  function convert(options: ConvertOptions): Promise<Buffer>;
  export default convert;
}
