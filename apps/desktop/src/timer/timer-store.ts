import { DEFAULT_SNAPSHOT, type Session, type Snapshot } from '@trath/core';
import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';

import type { Backend } from '../platform/backend';

export interface Draft {
  note: string;
  project: string;
}

/**
 * The timer's state, held twice: React state to draw from, and refs that
 * callbacks read so they always see the latest value without re-subscribing.
 */
export interface TimerStore {
  isReady: boolean;
  snapshot: Snapshot;
  now: number;
  sessions: Session[];
  skipped: number;
  draft: Draft;
  error: string | null;
  readyRef: RefObject<boolean>;
  snapshotRef: RefObject<Snapshot>;
  draftRef: RefObject<Draft>;
  nowRef: RefObject<number>;
  markReady: () => void;
  setSessions: Dispatch<SetStateAction<Session[]>>;
  setSkipped: (skipped: number) => void;
  setError: (error: string | null) => void;
  look: (at: number) => void;
  applyDraft: (next: Draft) => void;
  /** Shows a snapshot without saving it, as on load. */
  showSnapshot: (next: Snapshot) => void;
}

const EMPTY_DRAFT: Draft = { note: '', project: '' };

export function message(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'Unknown error';
}

export function useTimerStore(clock: () => number): TimerStore {
  const [isReady, setReady] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot>(DEFAULT_SNAPSHOT);
  const [now, setNow] = useState(clock);
  const [sessions, setSessionList] = useState<Session[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [draft, setDraftState] = useState<Draft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);

  const readyRef = useRef(false);
  const snapshotRef = useRef<Snapshot>(DEFAULT_SNAPSHOT);
  const draftRef = useRef<Draft>(EMPTY_DRAFT);
  const nowRef = useRef(now);

  const markReady = useCallback(() => {
    readyRef.current = true;
    setReady(true);
  }, []);

  const look = useCallback((at: number) => {
    nowRef.current = at;
    setNow(at);
  }, []);

  const applyDraft = useCallback((next: Draft) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);

  const showSnapshot = useCallback((next: Snapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  return {
    isReady,
    snapshot,
    now,
    sessions,
    skipped,
    draft,
    error,
    readyRef,
    snapshotRef,
    draftRef,
    nowRef,
    markReady,
    setSessions: setSessionList,
    setSkipped,
    setError,
    look,
    applyDraft,
    showSnapshot,
  };
}

/**
 * Writes run one at a time, in order: a session reaches the log before the
 * state that no longer holds it is saved.
 */
export function useWriteQueue(setError: (error: string | null) => void) {
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  return useCallback(
    (task: () => Promise<void>) => {
      queueRef.current = queueRef.current.then(task).catch((caught: unknown) => {
        setError(message(caught));
      });
    },
    [setError]
  );
}

export interface SessionSaverOptions {
  backend: Backend;
  enqueue: (task: () => Promise<void>) => void;
  setError: (error: string | null) => void;
}

/** Saves a finished session, and keeps the ones that failed for the next tick to retry. */
export function useSessionSaver({ backend, enqueue, setError }: SessionSaverOptions) {
  const unsavedRef = useRef<Session[]>([]);

  const saveSession = useCallback(
    (session: Session) => {
      enqueue(async () => {
        try {
          await backend.appendSession(session);
          unsavedRef.current = unsavedRef.current.filter((other) => other.id !== session.id);
          if (unsavedRef.current.length === 0) {
            setError(null);
          }
        } catch (caught) {
          if (!unsavedRef.current.some((other) => other.id === session.id)) {
            unsavedRef.current = [...unsavedRef.current, session];
          }
          setError(`Could not save the session. It will be tried again. (${message(caught)})`);
        }
      });
    },
    [backend, enqueue, setError]
  );

  return { saveSession, unsavedRef };
}
