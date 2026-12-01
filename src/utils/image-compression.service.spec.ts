import { ImageCompressionService } from './image-compression.service';
import sharp = require('sharp');

const svg = (width: number, height: number) => Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#4b7054"/></svg>`,
);

describe('ImageCompressionService', () => {
  const service = new ImageCompressionService();

  it('creates decodable WebP small and large variants within their target dimensions', async () => {
    const variants = await service.createVariants(svg(2000, 1000));

    expect(variants.map(({ name }) => name)).toEqual(['small', 'large']);
    for (const variant of variants) {
      expect(variant.contentType).toBe('image/webp');
      const metadata = await sharp(variant.buffer).metadata();
      expect(metadata.format).toBe('webp');
      expect(metadata.width).toBe(variant.width);
      expect(metadata.height).toBe(variant.height);
    }
    expect(variants[0]).toMatchObject({ width: 480, height: 240 });
    expect(variants[1]).toMatchObject({ width: 1600, height: 800 });
  });

  it('does not enlarge images smaller than the variant widths', async () => {
    const variants = await service.createVariants(svg(320, 160));

    expect(variants).toEqual([
      expect.objectContaining({ name: 'small', width: 320, height: 160 }),
      expect.objectContaining({ name: 'large', width: 320, height: 160 }),
    ]);
  });

  it('rejects invalid image data', async () => {
    await expect(service.createVariants(Buffer.from('not an image'))).rejects.toThrow();
  });
});
