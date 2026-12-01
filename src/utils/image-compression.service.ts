import { Injectable } from '@nestjs/common';

export type ImageVariantName = 'small' | 'large';
export type CompressedImageVariant = { name: ImageVariantName; buffer: Buffer; width?: number; height?: number; contentType: 'image/webp' };

@Injectable()
export class ImageCompressionService {
  private readonly widths: Record<ImageVariantName, number> = { small: 480, large: 1600 };

  async createVariants(input: Buffer): Promise<CompressedImageVariant[]> {
    const { default: sharp } = await import('sharp');
    return Promise.all((Object.entries(this.widths) as [ImageVariantName, number][]).map(async ([name, width]) => {
      const result = await sharp(input)
        .rotate()
        .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: name === 'small' ? 72 : 82, effort: 4 })
        .toBuffer({ resolveWithObject: true });
      return { name, buffer: result.data, width: result.info.width, height: result.info.height, contentType: 'image/webp' as const };
    }));
  }
}
