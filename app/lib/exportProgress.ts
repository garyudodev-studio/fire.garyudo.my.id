/**
 * Shared progress helpers for browser-side Excel exports.
 *
 * Export functions report coarse stages (preparing, photos, building,
 * writing, done) plus per-photo progress. The UI renders a live horizontal
 * progress bar from these updates and can abort an export through an
 * AbortSignal.
 */

export type ExportProgressPhase = 'preparing' | 'photos' | 'building' | 'writing' | 'done';

export type ExportProgressUpdate = {
  phase: ExportProgressPhase;
  /** 0–100 */
  percent: number;
  /** Primary status line, e.g. "Embedding inspection photos". */
  label: string;
  /** Secondary detail line, e.g. "3 of 6 photos processed". */
  detail: string;
  completed?: number;
  total?: number;
};

export type ExportProgressCallback = (update: ExportProgressUpdate) => void;

export type ExportProgressOptions = {
  onProgress?: ExportProgressCallback;
  signal?: AbortSignal;
};

/** Photo loading occupies the 12%–72% slice of the progress bar. */
export const EXPORT_PHOTO_PROGRESS_START = 12;
export const EXPORT_PHOTO_PROGRESS_END = 72;

const STAGE_PERCENT: Record<Exclude<ExportProgressPhase, 'photos'>, number> = {
  preparing: 6,
  building: 58,
  writing: 92,
  done: 100,
};

const STAGE_LABEL: Record<Exclude<ExportProgressPhase, 'photos'>, string> = {
  preparing: 'Preparing export',
  building: 'Building Excel workbook',
  writing: 'Generating Excel file',
  done: 'Download started',
};

export function createExportAbortError(): Error {
  const error = new Error('Export cancelled');
  error.name = 'AbortError';
  return error;
}

export function isExportAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: string; message?: string };
  return candidate.name === 'AbortError' || /export cancelled/i.test(String(candidate.message ?? ''));
}

export function throwIfExportAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createExportAbortError();
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

/**
 * Emits a stage update and yields one animation frame so the progress bar can
 * repaint before the synchronous workbook build or serialization starts.
 */
export async function reportExportStage(
  onProgress: ExportProgressCallback | undefined,
  phase: Exclude<ExportProgressPhase, 'photos'>,
  detail: string,
  percent?: number,
): Promise<void> {
  onProgress?.({
    phase,
    percent: percent ?? STAGE_PERCENT[phase],
    label: STAGE_LABEL[phase],
    detail,
  });
  if (phase !== 'done') await nextFrame();
}

/** Emits per-photo progress mapped onto the 12%–72% slice of the bar. */
export function reportExportPhotos(
  onProgress: ExportProgressCallback | undefined,
  completed: number,
  total: number,
): void {
  const safeTotal = Math.max(0, total);
  const safeCompleted = Math.min(Math.max(0, completed), safeTotal);
  const ratio = safeTotal > 0 ? safeCompleted / safeTotal : 0;
  const percent = Math.round(
    EXPORT_PHOTO_PROGRESS_START + ratio * (EXPORT_PHOTO_PROGRESS_END - EXPORT_PHOTO_PROGRESS_START),
  );
  onProgress?.({
    phase: 'photos',
    percent,
    label: 'Embedding inspection photos',
    detail: safeTotal > 0
      ? `${safeCompleted} of ${safeTotal} photo${safeTotal === 1 ? '' : 's'} processed`
      : 'No photos to embed',
    completed: safeCompleted,
    total: safeTotal,
  });
}

export function exportRecordsDetail(count: number, noun = 'record'): string {
  return `Collecting ${count} ${noun}${count === 1 ? '' : 's'}`;
}
