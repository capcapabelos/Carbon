// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/datasets/RowEditPanel.tsx
// ═══════════════════════════════════════════════════════════════════
// Side panel for editing a dataset row's cell values.
// Persists changes to dataset_rows via /api/datasets/rows.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useMemo, useCallback } from 'react';
import { X } from 'lucide-react';
import { renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { normalizeDbType } from '@/lib/types/base-types';
import p from './rowEditPanel.module.css';

interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

interface Props {
  row: Record<string, any>;
  columns: SchemaColumn[];
  datasetId: string;
  userId: string;
  onSaved: () => void;
  onClose: () => void;
}

export default function RowEditPanel({ row, columns, datasetId, userId, onSaved, onClose }: Props) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const col of columns) {
      const v = row[col.name];
      init[col.name] = v == null ? '' : typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v);
    }
    return init;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const dirty = useMemo(() => {
    for (const col of columns) {
      const original = row[col.name];
      const originalStr = original == null ? '' : typeof original === 'object' ? JSON.stringify(original, null, 2) : String(original);
      if (values[col.name] !== originalStr) return true;
    }
    return false;
  }, [values, row, columns]);

  const handleChange = useCallback((colName: string, value: string) => {
    setValues(prev => ({ ...prev, [colName]: value }));
  }, []);

  const handleSave = useCallback(async () => {
    if (!dirty) return;
    setSaving(true);
    setError('');

    try {
      // Build the updated data object
      const updatedData: Record<string, any> = {};
      for (const col of columns) {
        const raw = values[col.name];
        if (raw === '' && col.nullable) {
          updatedData[col.name] = null;
        } else if (col.type === 'jsonb' || col.type === 'json') {
          try { updatedData[col.name] = JSON.parse(raw); } catch { updatedData[col.name] = raw; }
        } else {
          updatedData[col.name] = raw;
        }
      }

      const rowIndex = row._row_index ?? row.row_index;
      const resp = await fetch('/api/datasets/rows', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          datasetId,
          rowIndex,
          data: updatedData,
        }),
      });

      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        throw new Error(body.error || `Save failed (${resp.status})`);
      }

      onSaved();
    } catch (err: any) {
      setError(err.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  }, [dirty, values, columns, row, datasetId, userId, onSaved]);

  return (
    <div className={p.panel}>
      <div className={p.header}>
        <span className={p.title}>Edit Row</span>
        <button onClick={onClose} className={p.closeBtn}><X size={14} /></button>
      </div>

      <div className={p.body}>
        {columns.map(col => {
          const canonical = normalizeDbType(col.type);
          const isMultiline = col.type === 'jsonb' || col.type === 'json' || col.type === 'text';
          return (
            <div key={col.name} className={p.field}>
              <label className={p.label}>
                {renderDataTypeIcon(canonical, 13)}
                <span>{col.name}</span>
              </label>
              {isMultiline ? (
                <textarea
                  className={p.textarea}
                  value={values[col.name]}
                  onChange={e => handleChange(col.name, e.target.value)}
                  spellCheck={false}
                />
              ) : (
                <input
                  className={p.input}
                  value={values[col.name]}
                  onChange={e => handleChange(col.name, e.target.value)}
                  spellCheck={false}
                />
              )}
            </div>
          );
        })}
      </div>

      {error && <div className={p.error}>{error}</div>}

      <div className={p.footer}>
        <button className={p.cancelBtn} onClick={onClose}>Cancel</button>
        <button className={p.saveBtn} onClick={handleSave} disabled={!dirty || saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
