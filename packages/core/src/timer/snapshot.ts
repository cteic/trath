import { isRecord, isWholeNumber } from '../guards';
import { isTimerMode, type TimerMode } from './modes';
import { IDLE, type RunningState, type TimerSettings, type TimerState } from './timer';

export const SNAPSHOT_VERSION = 1;

/** What is written to disk so a running session survives a restart. */
export interface Snapshot {
  version: typeof SNAPSHOT_VERSION;
  timer: TimerState;
  mode: TimerMode;
  settings: TimerSettings;
}

export const DEFAULT_SNAPSHOT: Snapshot = {
  version: SNAPSHOT_VERSION,
  timer: IDLE,
  mode: 'pomodoro',
  settings: { eyeBreaks: false },
};

function isWholeNumberOrNull(value: unknown): value is number | null {
  return value === null || isWholeNumber(value);
}

function parseBreak({ mode, startedAt, endsAt }: Record<string, unknown>): TimerState | null {
  if (!isTimerMode(mode) || !isWholeNumber(startedAt) || !isWholeNumber(endsAt)) {
    return null;
  }
  return { phase: 'break', mode, startedAt, endsAt };
}

function hasRunningClock({
  startedAt,
  pausedAt,
  pausedMs,
  eyeMarks,
  eyeRestUntil,
}: Record<string, unknown>): boolean {
  return (
    isWholeNumber(startedAt) &&
    isWholeNumberOrNull(pausedAt) &&
    isWholeNumber(pausedMs) &&
    isWholeNumber(eyeMarks) &&
    isWholeNumberOrNull(eyeRestUntil)
  );
}

function hasRunningLabels({ id, mode, note, project }: Record<string, unknown>): boolean {
  return (
    typeof id === 'string' &&
    id !== '' &&
    isTimerMode(mode) &&
    typeof note === 'string' &&
    typeof project === 'string'
  );
}

type RunningFields = Omit<RunningState, 'phase'>;

function isRunningFields(
  value: Record<string, unknown>
): value is Record<string, unknown> & RunningFields {
  return hasRunningClock(value) && hasRunningLabels(value);
}

function parseRunning(value: Record<string, unknown>): TimerState | null {
  if (!isRunningFields(value)) {
    return null;
  }
  const { id, mode, startedAt, pausedAt, pausedMs, note, project, eyeMarks, eyeRestUntil } = value;
  return {
    phase: 'running',
    id,
    mode,
    startedAt,
    pausedAt,
    pausedMs,
    note,
    project,
    eyeMarks,
    eyeRestUntil,
  };
}

function parseTimer(value: unknown): TimerState | null {
  if (!isRecord(value)) {
    return null;
  }
  switch (value.phase) {
    case 'idle':
      return IDLE;
    case 'break':
      return parseBreak(value);
    case 'running':
      return parseRunning(value);
    default:
      return null;
  }
}

/**
 * Reads a snapshot that came off disk. Anything unreadable falls back to the
 * default piece by piece, so a damaged file never stops the app from opening.
 */
export function parseSnapshot(value: unknown): Snapshot {
  if (!isRecord(value) || value.version !== SNAPSHOT_VERSION) {
    return DEFAULT_SNAPSHOT;
  }
  const settings = isRecord(value.settings) ? value.settings : {};
  return {
    version: SNAPSHOT_VERSION,
    timer: parseTimer(value.timer) ?? IDLE,
    mode: isTimerMode(value.mode) ? value.mode : DEFAULT_SNAPSHOT.mode,
    settings: {
      eyeBreaks:
        typeof settings.eyeBreaks === 'boolean'
          ? settings.eyeBreaks
          : DEFAULT_SNAPSHOT.settings.eyeBreaks,
    },
  };
}
