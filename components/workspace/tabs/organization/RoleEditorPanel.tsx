// components/workspace/tabs/organization/RoleEditorPanel.tsx
/**
 * Side panel for creating or editing a role.
 *
 * Fields:
 *   Name         — display name ("Marketing admin")
 *   Key          — slug used in code (e.g. org:marketing_admin). Locked on edit.
 *   Description  — optional
 *   Permissions  — multi-select grouped by source (system vs custom).
 *
 * Posts to POST /api/organization/roles for creation or
 * PATCHes /api/organization/roles/:id for edits. Built-in roles are
 * shown read-only — Clerk rejects modifications to them.
 */

'use client';

import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import styles from './organization.module.css';
import type { Role, Permission } from './RolesSection';

interface Props {
  role: Role | null; // null = create
  permissions: Permission[];
  readOnly?: boolean;
  onClose: () => void;
  onSaved: () => void;
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export default function RoleEditorPanel({ role, permissions, readOnly, onClose, onSaved }: Props) {
  const isNew = role === null;
  const [name, setName] = useState(role?.name ?? '');
  const [keyTouched, setKeyTouched] = useState(!isNew);
  const [key, setKey] = useState(role?.key?.replace(/^org:/, '') ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [selected, setSelected] = useState<Set<string>>(
    new Set((role?.permissions ?? []).map((p) => p.key)),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { system, custom } = useMemo(() => {
    const sys: Permission[] = [];
    const cus: Permission[] = [];
    for (const p of permissions) {
      (p.type === 'system' ? sys : cus).push(p);
    }
    sys.sort((a, b) => a.key.localeCompare(b.key));
    cus.sort((a, b) => a.key.localeCompare(b.key));
    return { system: sys, custom: cus };
  }, [permissions]);

  const togglePerm = (permKey: string) => {
    if (readOnly) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(permKey)) next.delete(permKey);
      else next.add(permKey);
      return next;
    });
  };

  const handleNameChange = (v: string) => {
    setName(v);
    if (isNew && !keyTouched) setKey(slugify(v));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    setBusy(true);
    setError(null);
    try {
      const permArr = Array.from(selected);
      const payload = isNew
        ? { name: name.trim(), key: key.trim(), description: description.trim() || undefined, permissions: permArr }
        : { name: name.trim(), description: description.trim(), permissions: permArr };

      const url = isNew
        ? '/api/organization/roles'
        : `/api/organization/roles/${encodeURIComponent(role!.id)}`;
      const method = isNew ? 'POST' : 'PATCH';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Request failed (${res.status})`);
      }

      onSaved();
    } catch (err: any) {
      setError(err?.message || 'Failed to save role');
      setBusy(false);
    }
  };

  return (
    <>
      <div className={styles.sidePanelBackdrop} onClick={onClose} />
      <aside className={styles.sidePanel}>
        <form onSubmit={submit} style={{ display: 'contents' }}>
          <div className={styles.sidePanelHeader}>
            <div className={styles.sidePanelTitle}>
              {isNew ? 'New role' : readOnly ? `${role!.name} (built-in)` : `Edit ${role!.name}`}
            </div>
            <button type="button" className={styles.modalClose} onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>

          <div className={styles.sidePanelBody}>
            {error && <div className={styles.errorMsg}>{error}</div>}

            {readOnly && (
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', padding: 10, background: 'var(--ws-bg-subtle)', border: '1px solid var(--ws-border)', borderRadius: 4 }}>
                Built-in roles are managed by Clerk and cannot be modified. Create a custom role with a different key if you need different permissions.
              </div>
            )}

            <div>
              <div className={styles.formLabel}>Name</div>
              <input
                type="text"
                className={styles.formInput}
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="e.g. Database access"
                required
                disabled={readOnly || busy}
                autoFocus={isNew}
              />
            </div>

            <div>
              <div className={styles.formLabel}>Key</div>
              <input
                type="text"
                className={styles.formInput}
                value={key}
                onChange={(e) => { setKeyTouched(true); setKey(slugify(e.target.value)); }}
                placeholder="e.g. marketing_admin"
                required
                disabled={!isNew || busy}
                pattern="[a-z0-9_]+"
              />
              <div className={styles.keyHint}>
                Used in your codebase: <code>org:{key || 'your_role'}</code>
              </div>
            </div>

            <div>
              <div className={styles.formLabel}>Description <span style={{ fontWeight: 400, color: 'var(--ws-text-tertiary)' }}>Optional</span></div>
              <textarea
                className={styles.formInput}
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. A user who is allowed to access all marketing assets"
                disabled={readOnly || busy}
                style={{ resize: 'vertical', minHeight: 70, fontFamily: 'inherit' }}
              />
            </div>

            <div>
              <div className={styles.formLabel}>Permissions <span style={{ fontWeight: 400, color: 'var(--ws-text-tertiary)' }}>{selected.size} selected</span></div>

              {system.length > 0 && (
                <div className={styles.permGroup} style={{ marginTop: 6 }}>
                  <div className={styles.permGroupTitle}>System permissions</div>
                  {system.map((p) => (
                    <PermOption key={p.id} perm={p} checked={selected.has(p.key)} disabled={readOnly || busy} onToggle={() => togglePerm(p.key)} />
                  ))}
                </div>
              )}

              {custom.length > 0 && (
                <div className={styles.permGroup} style={{ marginTop: 12 }}>
                  <div className={styles.permGroupTitle}>Custom permissions</div>
                  {custom.map((p) => (
                    <PermOption key={p.id} perm={p} checked={selected.has(p.key)} disabled={readOnly || busy} onToggle={() => togglePerm(p.key)} />
                  ))}
                </div>
              )}

              {permissions.length === 0 && (
                <div className={styles.emptyState} style={{ padding: 20 }}>
                  No permissions available. Configure them in the Clerk Dashboard → Organizations → Permissions.
                </div>
              )}
            </div>
          </div>

          <div className={styles.sidePanelFooter}>
            <button type="button" className={styles.secondaryBtn} onClick={onClose} disabled={busy}>
              {readOnly ? 'Close' : 'Cancel'}
            </button>
            {!readOnly && (
              <button type="submit" className={styles.primaryBtn} disabled={busy || !name.trim() || !key.trim()}>
                {busy ? 'Saving…' : isNew ? 'Create role' : 'Save changes'}
              </button>
            )}
          </div>
        </form>
      </aside>
    </>
  );
}

function PermOption({
  perm, checked, disabled, onToggle,
}: {
  perm: Permission; checked: boolean; disabled?: boolean; onToggle: () => void;
}) {
  return (
    <label className={`${styles.permOption} ${checked ? styles.permOptionChecked : ''}`} style={{ cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.7 : 1 }}>
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        disabled={disabled}
      />
      <div className={styles.permOptionBody}>
        <div className={styles.permOptionKey}>{perm.key}</div>
        {perm.description && <div className={styles.permOptionDesc}>{perm.description}</div>}
      </div>
    </label>
  );
}
