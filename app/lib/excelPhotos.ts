import * as ExcelJS from 'exceljs';
import { createExportAbortError } from './exportProgress';

/**
 * Shared photo pipeline for ExcelJS workbooks.
 *
 * Photos are fetched from public URLs, decoded, downscaled and re-encoded as
 * JPEG so ExcelJS can embed them reliably. Failures are captured per URL and
 * never abort an export. Used by both the guest report export and the staff
 * inspection/report exports so every workbook embeds photos the same way.
 */

export type ExcelPhotoAsset = {
  dataUrl?: string;
  width?: number;
  height?: number;
  error?: string;
};

export type ExcelPhotoAssetMap = ReadonlyMap<string, ExcelPhotoAsset>;

export type PhotoBox = { width: number; height: number };

export type PhotoPlacement = { imageId: number; width: number; height: number };

export type PhotoResolver = (url: string, box: PhotoBox) => PhotoPlacement | null;

export const PHOTO_MAX_DIMENSION = 720;
export const PHOTO_JPEG_QUALITY = 0.82;
export const PHOTO_FETCH_CONCURRENCY = 4;

export const EMPTY_PHOTO_ASSETS: ExcelPhotoAssetMap = new Map<string, ExcelPhotoAsset>();

/** Excel column-width units are roughly 7px per character + 5px padding. */
export function columnPixels(width: number): number {
  return Math.floor(width * 7 + 5);
}

export function rowPhotoUrls(row: { photo_urls?: readonly string[] }): string[] {
  return (row.photo_urls ?? []).map((raw) => String(raw ?? '').trim()).filter(Boolean);
}

/** Unique photo URLs across the given rows, in first-seen order. */
export function collectPhotoUrls(rows: readonly { photo_urls?: readonly string[] }[]): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  rows.forEach((row) => {
    rowPhotoUrls(row).forEach((url) => {
      if (seen.has(url)) return;
      seen.add(url);
      urls.push(url);
    });
  });
  return urls;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (result) resolve(result);
      else reject(new Error('Unable to encode photo data'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read photo data'));
    reader.readAsDataURL(blob);
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('JPEG encoding failed'));
      },
      'image/jpeg',
      PHOTO_JPEG_QUALITY,
    );
  });
}

type DecodedPhoto = {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
};

async function decodePhotoBlob(blob: Blob): Promise<DecodedPhoto> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      // Fall back to the <img> decoder for formats createImageBitmap rejects.
    }
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.decoding = 'async';
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Unsupported or corrupt image'));
      element.src = objectUrl;
    });
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      release: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

async function convertPhotoToJpegDataUrl(
  url: string,
  signal?: AbortSignal,
): Promise<Required<Pick<ExcelPhotoAsset, 'dataUrl' | 'width' | 'height'>>> {
  const response = await fetch(url, { mode: 'cors', credentials: 'omit', signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  if (!blob.size) throw new Error('Empty photo response');

  const decoded = await decodePhotoBlob(blob);
  try {
    if (!(decoded.width > 0) || !(decoded.height > 0)) throw new Error('Photo has no dimensions');
    const scale = Math.min(1, PHOTO_MAX_DIMENSION / Math.max(decoded.width, decoded.height));
    const targetWidth = Math.max(1, Math.round(decoded.width * scale));
    const targetHeight = Math.max(1, Math.round(decoded.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is not available');

    // Flatten transparency onto white so PNG/WebP alpha never turns black in JPEG.
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(decoded.source, 0, 0, targetWidth, targetHeight);

    const jpegBlob = await canvasToJpegBlob(canvas);
    const dataUrl = await blobToDataUrl(jpegBlob);
    return { dataUrl, width: targetWidth, height: targetHeight };
  } finally {
    decoded.release();
  }
}

/**
 * Fetch every unique photo URL, downscale it and re-encode it as JPEG so it
 * can be embedded reliably by ExcelJS. Failures are captured per URL instead
 * of aborting the export.
 */
export async function loadPhotoAssets(
  urls: readonly string[],
  onProgress?: (completed: number, total: number) => void,
  signal?: AbortSignal,
): Promise<Map<string, ExcelPhotoAsset>> {
  if (signal?.aborted) throw createExportAbortError();
  const unique = Array.from(new Set(urls.map((url) => String(url ?? '').trim()).filter(Boolean)));
  const assets = new Map<string, ExcelPhotoAsset>();
  if (unique.length === 0) {
    onProgress?.(0, 0);
    return assets;
  }

  let cursor = 0;
  let completed = 0;
  onProgress?.(0, unique.length);

  const worker = async () => {
    for (;;) {
      if (signal?.aborted) return;
      const index = cursor;
      cursor += 1;
      if (index >= unique.length) return;
      const url = unique[index];
      try {
        const converted = await convertPhotoToJpegDataUrl(url, signal);
        if (signal?.aborted) return;
        assets.set(url, converted);
      } catch (error) {
        if (signal?.aborted) return;
        assets.set(url, { error: error instanceof Error ? error.message : 'Unable to load photo' });
      } finally {
        if (!signal?.aborted) {
          completed += 1;
          onProgress?.(completed, unique.length);
        }
      }
    }
  };

  const workerCount = Math.min(PHOTO_FETCH_CONCURRENCY, unique.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (signal?.aborted) throw createExportAbortError();
  return assets;
}

function fitInside(width: number, height: number, box: PhotoBox): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: box.width, height: box.height };
  const scale = Math.min(box.width / width, box.height / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Registers each unique photo with the workbook once so a table thumbnail and
 * a photo evidence sheet can reuse the same ExcelJS image id.
 */
export function createPhotoResolver(workbook: ExcelJS.Workbook, assets: ExcelPhotoAssetMap): PhotoResolver {
  const imageIds = new Map<string, number>();
  const sourceSizes = new Map<string, { width: number; height: number }>();

  return (url, box) => {
    const asset = assets.get(url);
    if (!asset?.dataUrl) return null;

    let imageId = imageIds.get(url);
    if (imageId === undefined) {
      try {
        imageId = workbook.addImage({ base64: asset.dataUrl, extension: 'jpeg' });
      } catch {
        return null;
      }
      imageIds.set(url, imageId);
      sourceSizes.set(url, {
        width: asset.width && asset.width > 0 ? asset.width : box.width,
        height: asset.height && asset.height > 0 ? asset.height : box.height,
      });
    }

    const source = sourceSizes.get(url) ?? box;
    const fitted = fitInside(source.width, source.height, box);
    return { imageId, width: fitted.width, height: fitted.height };
  };
}

const EMU_PER_PIXEL = 9525;

/**
 * Places a photo centred inside a cell. ExcelJS treats fractional `tl.col` /
 * `tl.row` values as raw offset units rather than fractions of the cell, so
 * we pass explicit native offsets (in EMU) to centre the image reliably.
 */
export function placePhoto(
  ws: ExcelJS.Worksheet,
  placement: PhotoPlacement,
  column: number,
  row: number,
  columnWidth: number,
  rowHeight: number,
): void {
  const colPx = columnPixels(columnWidth);
  const rowPx = rowHeight * (96 / 72);
  const offsetX = Math.max(0, Math.round((colPx - placement.width) / 2));
  const offsetY = Math.max(0, Math.round((rowPx - placement.height) / 2));
  const anchor = {
    tl: {
      nativeCol: column - 1,
      nativeColOff: offsetX * EMU_PER_PIXEL,
      nativeRow: row - 1,
      nativeRowOff: offsetY * EMU_PER_PIXEL,
    },
    ext: { width: placement.width, height: placement.height },
  } as unknown as ExcelJS.ImagePosition;
  ws.addImage(placement.imageId, anchor);
}
