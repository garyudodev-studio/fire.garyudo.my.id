'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangleIcon, CheckIcon, XIcon } from './icons';
import type {
  ExportProgressPhase,
  ExportProgressUpdate,
} from '@/app/lib/exportProgress';

export type ExportProgressStatus = 'running' | 'complete' | 'cancelled' | 'error';

export type ExportProgressState = {
  status: ExportProgressStatus;
  title: string;
  phase: ExportProgressPhase;
  percent: number;
  label: string;
  detail: string;
  completed?: number;
  total?: number;
};

export type ExportProgressSession = {
  signal: AbortSignal;
  onProgress: (update: ExportProgressUpdate) => void;
};

export type ExportProgressController = {
  state: ExportProgressState | null;
  /** Starts a new export session, cancelling any previous one still running. */
  start: (title: string) => ExportProgressSession;
  /** Marks the active session complete (download started) and auto-dismisses. */
  complete: () => void;
  /** Aborts the active export and shows the cancelled state. */
  cancel: () => void;
  /** Marks the active export as failed and auto-dismisses. */
  fail: () => void;
  /** Hides the overlay immediately. */
  dismiss: () => void;
};

const RUNNING_INITIAL: Omit<ExportProgressState, 'title'> = {
  status: 'running',
  phase: 'preparing',
  percent: 4,
  label: 'Preparing export',
  detail: 'Starting Excel export…',
};

const COMPLETE_DISMISS_MS = 1800;
const CANCELLED_DISMISS_MS = 1400;
const ERROR_DISMISS_MS = 2600;

/**
 * Drives the export progress overlay for one page. Each export click calls
 * `start(title)` to obtain an AbortSignal + progress callback to pass into the
 * workbook export function, then calls `complete()`, `fail()` or relies on the
 * user pressing Cancel (which aborts the signal).
 */
export function useExportProgress(): ExportProgressController {
  const [state, setState] = useState<ExportProgressState | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const timerRef = useRef<number | null>(null);
  const sessionRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleDismiss = useCallback(
    (ms: number) => {
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setState((prev) => (prev && prev.status !== 'running' ? null : prev));
      }, ms);
    },
    [clearTimer],
  );

  const start = useCallback(
    (title: string): ExportProgressSession => {
      clearTimer();
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const sessionId = sessionRef.current + 1;
      sessionRef.current = sessionId;

      setState({ ...RUNNING_INITIAL, title });

      const onProgress = (update: ExportProgressUpdate) => {
        if (controller.signal.aborted || sessionRef.current !== sessionId) return;
        setState((prev) => {
          if (!prev || prev.status !== 'running') return prev;
          const target = update.phase === 'done' ? 100 : update.percent;
          const clamped = Math.max(0, Math.min(100, Math.round(target)));
          return {
            ...prev,
            phase: update.phase,
            percent: Math.max(prev.percent, clamped),
            label: update.label,
            detail: update.detail,
            completed: update.completed,
            total: update.total,
          };
        });
      };

      return { signal: controller.signal, onProgress };
    },
    [clearTimer],
  );

  const complete = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller || controller.signal.aborted) return;
    controllerRef.current = null;
    setState((prev) =>
      prev && prev.status === 'running'
        ? {
            ...prev,
            status: 'complete',
            phase: 'done',
            percent: 100,
            label: 'Download started',
          }
        : prev,
    );
    scheduleDismiss(COMPLETE_DISMISS_MS);
  }, [scheduleDismiss]);

  const cancel = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    controllerRef.current = null;
    controller.abort();
    sessionRef.current += 1;
    setState((prev) =>
      prev
        ? {
            ...prev,
            status: 'cancelled',
            label: 'Export cancelled',
            detail: 'No file was downloaded.',
            completed: undefined,
            total: undefined,
          }
        : prev,
    );
    scheduleDismiss(CANCELLED_DISMISS_MS);
  }, [scheduleDismiss]);

  const fail = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    controllerRef.current = null;
    sessionRef.current += 1;
    setState((prev) =>
      prev && prev.status === 'running'
        ? {
            ...prev,
            status: 'error',
            label: 'Export failed',
            detail: 'Something went wrong while building the workbook.',
            completed: undefined,
            total: undefined,
          }
        : prev,
    );
    scheduleDismiss(ERROR_DISMISS_MS);
  }, [scheduleDismiss]);

  const dismiss = useCallback(() => {
    clearTimer();
    controllerRef.current?.abort();
    controllerRef.current = null;
    sessionRef.current += 1;
    setState(null);
  }, [clearTimer]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      controllerRef.current?.abort();
    },
    [],
  );

  return { state, start, complete, cancel, fail, dismiss };
}

const TONE_BORDER: Record<ExportProgressStatus, string> = {
  running: 'border-line-strong',
  complete: 'border-emerald-600/30',
  error: 'border-rose-600/30',
  cancelled: 'border-line',
};

const TONE_ICON: Record<ExportProgressStatus, string> = {
  running: 'border-line bg-ink-850 text-ink-400',
  complete: 'tone-emerald',
  error: 'tone-rose',
  cancelled: 'border-line bg-ink-850 text-ink-500',
};

const TONE_FILL: Record<ExportProgressStatus, string> = {
  running: 'bg-ember-500',
  complete: 'bg-emerald-500',
  error: 'bg-rose-500',
  cancelled: 'bg-ink-500',
};

const STATUS_ICON: Record<Exclude<ExportProgressStatus, 'running'>, React.ReactNode> = {
  complete: <CheckIcon size={15} />,
  error: <AlertTriangleIcon size={15} />,
  cancelled: <XIcon size={14} />,
};

export type ExportProgressOverlayProps = {
  state: ExportProgressState | null;
  onCancel: () => void;
  onDismiss: () => void;
};

/**
 * On-screen horizontal progress card shown while an Excel export runs.
 * Bottom-center on small screens, bottom-right on larger screens. Running
 * exports expose a Cancel button (and Escape cancels); finished states show a
 * dismiss button (and Escape dismisses).
 */
export function ExportProgressOverlay({ state, onCancel, onDismiss }: ExportProgressOverlayProps) {
  const running = state?.status === 'running';

  useEffect(() => {
    if (!state) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (state.status === 'running') onCancel();
      else onDismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state, onCancel, onDismiss]);

  if (!state) return null;

  const { status, title, label, detail, percent } = state;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[9998] flex justify-center px-4 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:justify-end sm:px-0"
      role="status"
      aria-live="polite"
    >
      <div
        className={`pointer-events-auto w-full max-w-[21rem] rounded-xl border bg-ink-900 p-3.5 shadow-xl shadow-black/25 ${TONE_BORDER[status]}`}
      >
        <div className="flex items-center gap-3">
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${TONE_ICON[status]}`}
            aria-hidden="true"
          >
            {status === 'running' ? (
              <span className="font-mono text-[9px] font-bold tracking-[0.02em]">XLSX</span>
            ) : (
              STATUS_ICON[status]
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <p className="truncate text-[13px] font-semibold leading-5 text-ink-100" title={title}>
                {title}
              </p>
              <span
                className="shrink-0 text-[13px] font-semibold leading-5 tabular-nums text-ink-200"
                aria-hidden="true"
              >
                {percent}%
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs leading-4 text-ink-400" title={label}>
              {label}
            </p>
          </div>
        </div>

        <div
          role="progressbar"
          aria-label={`${title} export progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${percent}% — ${label}`}
          className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-ink-800"
        >
          <div
            className={`h-full rounded-full transition-[width] duration-300 ease-out ${TONE_FILL[status]}`}
            style={{ width: `${percent}%` }}
          />
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-3">
          <p className="min-w-0 truncate text-[11px] leading-4 text-ink-500" title={detail}>
            {detail}
          </p>
          {running ? (
            <button
              type="button"
              onClick={onCancel}
              className="btn btn-ghost h-7 shrink-0 rounded-md px-2.5 py-0 text-[11px]"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss export progress"
              className="icon-btn h-7 w-7 shrink-0"
            >
              <XIcon size={12} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
