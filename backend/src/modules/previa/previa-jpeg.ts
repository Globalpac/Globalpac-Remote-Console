import { PREVIA_MAX_JPEG_BYTES } from './previa.constants';

/** Decodifica o base64 e confere que é um JPEG inteiro (SOI ... EOI). */
export function decodePreviaJpeg(base64: string | undefined): Buffer | null {
  if (!base64) return null;
  const jpeg = Buffer.from(base64, 'base64');
  if (jpeg.length < 4 || jpeg.length > PREVIA_MAX_JPEG_BYTES) return null;
  const soi = jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg[2] === 0xff;
  const eoi = jpeg[jpeg.length - 2] === 0xff && jpeg[jpeg.length - 1] === 0xd9;
  if (!soi || !eoi) {
    jpeg.fill(0);
    return null;
  }
  return jpeg;
}
