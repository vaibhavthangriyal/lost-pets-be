declare module 'sharp' {
  type SharpInfo = { width: number; height: number };
  type SharpBufferResult = { data: Buffer; info: SharpInfo };
  interface SharpPipeline {
    rotate(): SharpPipeline;
    resize(options: { width: number; height: number; fit: 'inside'; withoutEnlargement: boolean }): SharpPipeline;
    webp(options: { quality: number; effort: number }): SharpPipeline;
    toBuffer(options: { resolveWithObject: true }): Promise<SharpBufferResult>;
    metadata(): Promise<{ width?: number; height?: number; format: string }>;
  }
  function sharp(input: Buffer): SharpPipeline;
  export = sharp;
}
