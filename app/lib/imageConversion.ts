'use client';

/**
 * Client-side image conversion helpers.
 *
 * New uploads are converted to WebP when the browser supports encoding it.
 * Files that are already WebP, animated/vector images, or files that would get
 * bigger after conversion are returned untouched.
 */

export interface ImageUploadPayload {
  blob: Blob;
  ext: string;
  contentType: string;
}

interface ConvertOptions {
  /** Longest side in pixels. Omit to keep the original dimensions. */
  maxDim?: number;
  /** WebP quality between 0 and 1 (default 0.82). */
  quality?: number;
}

let webpEncodeSupport: boolean | null = null;

/** Returns true when canvas.toDataURL can actually encode WebP in this browser. */
export function supportsWebpEncoding(): boolean {
  if (typeof document === 'undefined') return false;
  if (webpEncodeSupport !== null) return webpEncodeSupport;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    webpEncodeSupport = canvas.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    webpEncodeSupport = false;
  }

  return webpEncodeSupport;
}

export function extensionFromMimeType(mimeType: string): string {
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/png') return 'png';
  const sub = mimeType.split('/')[1] || 'bin';
  return sub.replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
}

function extensionFromFileName(name: string): string {
  const parts = name.split('.');
  if (parts.length < 2) return '';
  const ext = parts.pop()?.trim().toLowerCase() || '';
  return /^[a-z0-9]+$/.test(ext) ? ext : '';
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to load image'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/**
 * Converts an image file to WebP for upload.
 * Falls back to the original file when WebP is unsupported, the conversion
 * fails, or the converted file would not be smaller.
 */
export async function convertFileToWebp(file: File, options: ConvertOptions = {}): Promise<ImageUploadPayload> {
  const fallback: ImageUploadPayload = {
    blob: file,
    ext: extensionFromFileName(file.name) || extensionFromMimeType(file.type || 'image/jpeg'),
    contentType: file.type || 'image/jpeg',
  };

  if (!file.type.startsWith('image/')) return fallback;
  // Keep animation/vector/already-optimized formats as-is.
  if (file.type === 'image/gif' || file.type === 'image/svg+xml' || file.type === 'image/webp') return fallback;
  if (!supportsWebpEncoding()) return fallback;

  try {
    const img = await loadImage(file);
    const sourceWidth = img.naturalWidth || img.width;
    const sourceHeight = img.naturalHeight || img.height;
    if (!sourceWidth || !sourceHeight) return fallback;

    const maxDim = options.maxDim;
    const scale = maxDim && Math.max(sourceWidth, sourceHeight) > maxDim
      ? maxDim / Math.max(sourceWidth, sourceHeight)
      : 1;
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallback;

    ctx.drawImage(img, 0, 0, width, height);
    // WebP keeps transparency, so signatures and card images are safe.
    const blob = await canvasToBlob(canvas, 'image/webp', options.quality ?? 0.82);
    if (!blob || blob.type !== 'image/webp') return fallback;
    // Never replace a file with a bigger one.
    if (blob.size >= file.size) return fallback;

    return { blob, ext: 'webp', contentType: 'image/webp' };
  } catch {
    return fallback;
  }
}
