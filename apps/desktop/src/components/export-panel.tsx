import {
  exportFileName,
  normaliseRange,
  renderCsv,
  renderMarkdown,
  sessionsInRange,
  type ExportFormat,
  type Session,
} from '@trath/core';
import { useState } from 'react';

import type { Backend } from '../platform/backend';

export interface ExportPanelProps {
  backend: Backend;
  sessions: readonly Session[];
  /** The local day the range starts on by default, as `2026-11-18`. */
  today: string;
}

function countLabel(count: number): string {
  return count === 1 ? '1 session' : `${String(count)} sessions`;
}

interface DateFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

function DateField({ label, value, onChange }: DateFieldProps) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="date"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </label>
  );
}

interface FormatButtonsProps {
  disabled: boolean;
  onSave: (format: ExportFormat) => void;
}

function FormatButtons({ disabled, onSave }: FormatButtonsProps) {
  return (
    <div className="actions">
      <button
        type="button"
        className="button"
        disabled={disabled}
        onClick={() => {
          onSave('md');
        }}
      >
        Markdown
      </button>
      <button
        type="button"
        className="button"
        disabled={disabled}
        onClick={() => {
          onSave('csv');
        }}
      >
        CSV
      </button>
    </div>
  );
}

/** Writes an export through the backend and reports where it went. */
function useExportSaver(backend: Backend) {
  const [status, setStatus] = useState<string | null>(null);
  const [isBusy, setBusy] = useState(false);

  function save(fileName: string, contents: string) {
    setBusy(true);
    setStatus(null);
    backend
      .saveExport(fileName, contents)
      .then((path) => {
        setStatus(path === null ? null : `Saved to ${path}`);
      })
      .catch((caught: unknown) => {
        setStatus(`Export failed. ${caught instanceof Error ? caught.message : String(caught)}`);
      })
      .finally(() => {
        setBusy(false);
      });
  }

  return { status, isBusy, save };
}

export function ExportPanel({ backend, sessions, today }: ExportPanelProps) {
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const { status, isBusy, save } = useExportSaver(backend);

  const range = normaliseRange(from ?? today, to ?? today);
  const count = range === null ? 0 : sessionsInRange(sessions, range).length;

  function saveAs(format: ExportFormat) {
    if (range === null) {
      return;
    }
    const contents = format === 'md' ? renderMarkdown(sessions, range) : renderCsv(sessions, range);
    save(exportFileName(range, format), contents);
  }

  return (
    <section className="export" aria-label="Export">
      <header className="section-head">
        <h2>Export</h2>
        <p className="total">{range === null ? 'Pick two dates' : countLabel(count)}</p>
      </header>
      <div className="range">
        <DateField label="From" value={from ?? today} onChange={setFrom} />
        <DateField label="To" value={to ?? today} onChange={setTo} />
      </div>
      <FormatButtons disabled={isBusy || range === null} onSave={saveAs} />
      {status !== null && (
        <p className="hint" role="status">
          {status}
        </p>
      )}
    </section>
  );
}
