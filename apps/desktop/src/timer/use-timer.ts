import {
  dayKey,
  noticeText,
  parseSnapshot,
  sortSessions,
  transition,
  type Session,
  type Snapshot,
  type TimerEffect,
  type TimerEvent,
  type TimerMode,
} from '@trath/core';
import { useCallback, useEffect, type RefObject } from 'react';

import type { Backend } from '../platform/backend';
import {
  message,
  useSessionSaver,
  useTimerStore,
  useWriteQueue,
  type Draft,
  type TimerStore,
} from './timer-store';

export type { Draft } from './timer-store';

export interface TimerModel {
  /** False until the saved state and the log have loaded. */
  ready: boolean;
  snapshot: Snapshot;
  /** The clock reading the screen is drawn from. */
  now: number;
  sessions: Session[];
  /** Lines in the log file that could not be read. */
  skipped: number;
  draft: Draft;
  error: string | null;
  toggle: () => void;
  stop: () => void;
  setMode: (mode: TimerMode) => void;
  setEyeBreaks: (on: boolean) => void;
  setDraft: (draft: Draft) => void;
}

interface Machine {
  commit: (next: Snapshot) => void;
  send: (event: TimerEvent) => void;
  sendDraft: () => void;
}

interface MachineOptions {
  backend: Backend;
  store: TimerStore;
  enqueue: (task: () => Promise<void>) => void;
  saveSession: (session: Session) => void;
}

interface Wiring {
  backend: Backend;
  clock: () => number;
  store: TimerStore;
  machine: Machine;
  saveSession: (session: Session) => void;
  unsavedRef: RefObject<Session[]>;
}

/** Feeds events to the pure state machine and carries out the effects it asks for. */
function useMachine({ backend, store, enqueue, saveSession }: MachineOptions): Machine {
  const { snapshotRef, draftRef, setSessions, applyDraft, showSnapshot } = store;

  const commit = useCallback(
    (next: Snapshot) => {
      showSnapshot(next);
      enqueue(() => backend.saveState(next));
    },
    [backend, enqueue, showSnapshot]
  );

  const runEffect = useCallback(
    (effect: TimerEffect) => {
      if (effect.type === 'SAVE_SESSION') {
        setSessions((current) =>
          current.some((other) => other.id === effect.session.id)
            ? current
            : sortSessions([...current, effect.session])
        );
        saveSession(effect.session);
        // The note belonged to that session. The project likely carries on.
        applyDraft({ note: '', project: draftRef.current.project });
        return;
      }
      enqueue(() => backend.notify(noticeText(effect.kind, effect.mode)));
    },
    [applyDraft, backend, draftRef, enqueue, saveSession, setSessions]
  );

  const send = useCallback(
    (event: TimerEvent) => {
      const current = snapshotRef.current;
      const result = transition(current.timer, event, current.settings);
      // Effects first, so a finished session is queued ahead of the new state.
      result.effects.forEach(runEffect);
      if (result.state !== current.timer) {
        commit({ ...current, timer: result.state });
      }
    },
    [commit, runEffect, snapshotRef]
  );

  const sendDraft = useCallback(() => {
    send({ type: 'EDIT', note: draftRef.current.note, project: draftRef.current.project });
  }, [draftRef, send]);

  return { commit, send, sendDraft };
}

function useInitialLoad({ backend, clock, store, machine }: Wiring) {
  const { showSnapshot, setSessions, setSkipped, setError, applyDraft, markReady, look } = store;
  const { send } = machine;

  useEffect(() => {
    let isCancelled = false;
    Promise.all([backend.loadState(), backend.listSessions()])
      .then(([saved, log]) => {
        if (isCancelled) {
          return;
        }
        const loaded = parseSnapshot(saved);
        showSnapshot(loaded);
        setSessions(log.sessions);
        setSkipped(log.skipped);
        if (loaded.timer.phase === 'running') {
          applyDraft({ note: loaded.timer.note, project: loaded.timer.project });
        }
        markReady();
        // Catch up on whatever happened while the app was closed.
        const at = clock();
        look(at);
        send({ type: 'TICK', at });
      })
      .catch((caught: unknown) => {
        if (!isCancelled) {
          setError(`Could not load saved data. (${message(caught)})`);
        }
      });
    return () => {
      isCancelled = true;
    };
  }, [
    applyDraft,
    backend,
    clock,
    look,
    markReady,
    send,
    setError,
    setSessions,
    setSkipped,
    showSnapshot,
  ]);
}

function useTicks({ backend, clock, store, machine, saveSession, unsavedRef }: Wiring) {
  const { readyRef, snapshotRef, nowRef, look } = store;
  const { send, sendDraft } = machine;

  useEffect(() => {
    return backend.onTick(() => {
      if (!readyRef.current) {
        return;
      }
      const at = clock();
      unsavedRef.current.forEach(saveSession);
      if (snapshotRef.current.timer.phase === 'idle') {
        // Nothing is counting. Redraw only when the day turns over.
        if (dayKey(at) !== dayKey(nowRef.current)) {
          look(at);
        }
        return;
      }
      look(at);
      sendDraft();
      send({ type: 'TICK', at });
    });
  }, [
    backend,
    clock,
    look,
    nowRef,
    readyRef,
    saveSession,
    send,
    sendDraft,
    snapshotRef,
    unsavedRef,
  ]);
}

function useRunControls({ clock, store, machine }: Wiring, newId: () => string) {
  const { readyRef, snapshotRef, draftRef, look } = store;
  const { send, sendDraft } = machine;

  const toggle = useCallback(() => {
    if (!readyRef.current) {
      return;
    }
    const at = clock();
    look(at);
    const { timer, mode } = snapshotRef.current;
    if (timer.phase === 'running') {
      send({ type: timer.pausedAt === null ? 'PAUSE' : 'RESUME', at });
      return;
    }
    send({ type: 'START', at, mode, id: newId(), ...draftRef.current });
  }, [clock, draftRef, look, newId, readyRef, send, snapshotRef]);

  const stop = useCallback(() => {
    if (!readyRef.current) {
      return;
    }
    const at = clock();
    look(at);
    sendDraft();
    send({ type: 'STOP', at });
  }, [clock, look, readyRef, send, sendDraft]);

  return { toggle, stop };
}

function useSettingControls({ store, machine }: Wiring) {
  const { readyRef, snapshotRef } = store;
  const { commit } = machine;

  const setMode = useCallback(
    (mode: TimerMode) => {
      const current = snapshotRef.current;
      if (readyRef.current && current.timer.phase !== 'running' && current.mode !== mode) {
        commit({ ...current, mode });
      }
    },
    [commit, readyRef, snapshotRef]
  );

  const setEyeBreaks = useCallback(
    (on: boolean) => {
      const current = snapshotRef.current;
      if (readyRef.current && current.settings.eyeBreaks !== on) {
        commit({ ...current, settings: { ...current.settings, eyeBreaks: on } });
      }
    },
    [commit, readyRef, snapshotRef]
  );

  return { setMode, setEyeBreaks };
}

/**
 * Runs the timer: feeds events to the pure state machine in `@trath/core`,
 * carries out the effects it asks for and keeps the saved state on disk in
 * step. All timing comes from `clock`. Ticks only say "look at the clock".
 */
export function useTimer(backend: Backend, clock: () => number, newId: () => string): TimerModel {
  const store = useTimerStore(clock);
  const enqueue = useWriteQueue(store.setError);
  const { saveSession, unsavedRef } = useSessionSaver({
    backend,
    enqueue,
    setError: store.setError,
  });
  const machine = useMachine({ backend, store, enqueue, saveSession });
  const wiring: Wiring = { backend, clock, store, machine, saveSession, unsavedRef };

  useInitialLoad(wiring);
  useTicks(wiring);
  const { toggle, stop } = useRunControls(wiring, newId);
  const { setMode, setEyeBreaks } = useSettingControls(wiring);

  return {
    ready: store.isReady,
    snapshot: store.snapshot,
    now: store.now,
    sessions: store.sessions,
    skipped: store.skipped,
    draft: store.draft,
    error: store.error,
    toggle,
    stop,
    setMode,
    setEyeBreaks,
    setDraft: store.applyDraft,
  };
}
