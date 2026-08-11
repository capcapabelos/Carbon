// app/(app)/[slug]/warehouse/components/shared.tsx
// Small pieces reused across Catalog/Schema/Item detail: a Carbon
// Breadcrumb (FilesTab.tsx convention — every segment clickable, current
// location shown as a separate <h1> by the caller, no isCurrentPage), an
// inline-editable description field (Carbon-rebuilt from the legacy
// EditableDescription in WarehouseTab.tsx: click to edit, blur or
// Cmd/Ctrl+Enter to save, Escape to discard), and the three formatters
// every detail view needs.
'use client';

import { useEffect, useState } from 'react';
import { Breadcrumb as CarbonBreadcrumb, BreadcrumbItem, TextArea } from '@carbon/react';
import styles from '../warehouse.module.css';

export interface BreadcrumbSegment {
  label: string;
  onClick: () => void;
}

export function WarehouseBreadcrumb({ items }: { items: BreadcrumbSegment[] }) {
  if (items.length === 0) return null;
  return (
    <CarbonBreadcrumb noTrailingSlash className={styles.detailBreadcrumb}>
      {items.map((item, i) => (
        <BreadcrumbItem
          key={i}
          href="#"
          onClick={(e) => {
            e.preventDefault();
            item.onClick();
          }}
        >
          {item.label}
        </BreadcrumbItem>
      ))}
    </CarbonBreadcrumb>
  );
}

interface EditableDescriptionProps {
  value?: string | null;
  onSave: (v: string | null) => Promise<void>;
}

export function EditableDescription({ value, onSave }: EditableDescriptionProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(value ?? '');
  }, [value, editing]);

  const commit = async () => {
    if (busy) return;
    const next = draft.trim() || null;
    if (next === (value ?? null)) {
      setEditing(false);
      return;
    }
    setBusy(true);
    try {
      await onSave(next);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    setDraft(value ?? '');
    setEditing(false);
  };

  if (!editing) {
    return (
      <p
        className={value ? styles.editableDesc : styles.editableDescEmpty}
        onClick={() => setEditing(true)}
        title="Click to edit"
      >
        {value || 'No description. Click to add one.'}
      </p>
    );
  }

  return (
    <TextArea
      id="editable-description"
      labelText="Description"
      hideLabel
      autoFocus
      rows={3}
      value={draft}
      disabled={busy}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancel();
        else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          commit();
        }
      }}
      placeholder="Add a description…"
    />
  );
}

export function fmtNum(n?: number | null): string {
  return n == null ? '—' : n.toLocaleString('en-US');
}

// Binary (1024-based) — matches legacy WarehouseTab.tsx's fmtBytes exactly
// (it stopped at MB; extended here to GB/TB since real tables in this app
// run well past that, same base so the numbers agree at every tier legacy
// already covered).
const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

export function fmtBytes(n?: number | null): string {
  if (n == null) return '—';
  if (n === 0) return '0 B';
  const exponent = Math.min(Math.floor(Math.log(n) / Math.log(1024)), BYTE_UNITS.length - 1);
  const value = n / 1024 ** exponent;
  return `${exponent === 0 ? value : value.toFixed(1)} ${BYTE_UNITS[exponent]}`;
}

export function fmtDate(s?: string | null): string {
  return s ? new Date(s).toLocaleString() : '—';
}
