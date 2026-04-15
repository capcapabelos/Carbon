// components/workspace/tabs/organization/RolesSection.tsx
/**
 * Roles & permissions — real Clerk data.
 *
 * Lists roles (instance-level) and lets admins create, edit, and delete them.
 * Backed by:
 *   GET    /api/organization/roles
 *   POST   /api/organization/roles
 *   PATCH  /api/organization/roles/:id
 *   DELETE /api/organization/roles/:id
 *   GET    /api/organization/permissions
 *
 * Built-in roles (`org:admin`, `org:member`) cannot be deleted — Clerk
 * enforces this server-side.
 */

'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { Plus, Edit2, Trash2 } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import styles from './organization.module.css';
import RoleEditorPanel from './RoleEditorPanel';

function Ico({ name, size = 14, color }: { name: string; size?: number; color?: string }) {
  return renderIconByName(name, size, color ?? 'currentColor') ?? <span style={{ width: size, height: size }} />;
}

export interface Role {
  id: string;
  key: string;
  name: string;
  description: string | null;
  is_creator_eligible: boolean;
  permissions: Permission[];
}

export interface Permission {
  id: string;
  key: string;
  name: string;
  description: string | null;
  type: 'system' | 'user';
}

const BUILT_IN_KEYS = new Set(['org:admin', 'org:member']);

export default function RolesSection() {
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rolesRes, permsRes] = await Promise.all([
        fetch('/api/organization/roles', { cache: 'no-store' }),
        fetch('/api/organization/permissions', { cache: 'no-store' }),
      ]);
      if (!rolesRes.ok) {
        const body = await rolesRes.json().catch(() => ({}));
        throw new Error(body.error || `Failed to load roles (${rolesRes.status})`);
      }
      if (!permsRes.ok) {
        const body = await permsRes.json().catch(() => ({}));
        throw new Error(body.error || `Failed to load permissions (${permsRes.status})`);
      }
      const rolesBody = await rolesRes.json();
      const permsBody = await permsRes.json();
      setRoles(rolesBody.roles ?? []);
      setPermissions(permsBody.permissions ?? []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load roles');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const handleDelete = async (role: Role) => {
    if (BUILT_IN_KEYS.has(role.key)) return;
    if (!confirm(`Delete the role "${role.name}"? Members with this role will fall back to Member.`)) return;
    setBusyId(role.id);
    setError(null);
    try {
      const res = await fetch(`/api/organization/roles/${encodeURIComponent(role.id)}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Delete failed (${res.status})`);
      }
      await refresh();
    } catch (e: any) {
      setError(e?.message || 'Failed to delete role');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <div className={styles.sectionHeader}>
        <div>
          <div className={styles.sectionTitle}>Roles</div>
          <div className={styles.sectionSubtitle}>
            Define what members can do inside this workspace. Roles apply across every organization in the instance.
          </div>
        </div>
        <button className={styles.primaryBtn} onClick={() => setEditing('new')}>
          <Plus size={13} />
          New role
        </button>
      </div>

      {error && <div className={styles.errorMsg} style={{ marginBottom: 12 }}>{error}</div>}

      {loading ? (
        <div className={styles.loader}><div className={styles.spinner} /><span>Loading roles…</span></div>
      ) : roles.length === 0 ? (
        <div className={styles.emptyState}>No roles defined yet. Click "New role" to create one.</div>
      ) : (
        <div className={styles.table}>
          <div className={`${styles.tHead} ${styles.rolesHead}`}>
            <div className={styles.tHeadCell}>Role</div>
            <div className={styles.tHeadCell}>Description</div>
            <div className={styles.tHeadCell}>Permissions</div>
            <div className={styles.tHeadCell} style={{ textAlign: 'right' }}>Actions</div>
          </div>
          {roles.map((r) => {
            const isBuiltIn = BUILT_IN_KEYS.has(r.key);
            const permCount = r.permissions?.length ?? 0;
            return (
              <div key={r.id} className={`${styles.tRow} ${styles.rolesRow}`}>
                <div className={styles.userCell}>
                  <div className={styles.avatar} style={{ background: 'rgba(139,92,246,.14)', color: '#8B5CF6' }}>
                    <Ico name={isBuiltIn ? 'shield' : 'badge'} size={15} color="#8B5CF6" />
                  </div>
                  <div className={styles.userInfo}>
                    <div className={styles.userName}>
                      {r.name}
                      {isBuiltIn && <span style={{ fontWeight: 400, color: 'var(--ws-text-tertiary)', marginLeft: 6, fontSize: 11 }}>(built-in)</span>}
                    </div>
                    <div className={styles.userEmail} style={{ fontFamily: 'monospace' }}>{r.key}</div>
                  </div>
                </div>

                <div style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)', lineHeight: 1.5, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                  {r.description || <span style={{ color: 'var(--ws-text-quaternary)', fontStyle: 'italic' }}>No description</span>}
                </div>

                <div style={{ fontSize: 12, color: 'var(--ws-text-secondary)' }}>
                  <span style={{ fontWeight: 600 }}>{permCount}</span> permission{permCount === 1 ? '' : 's'}
                </div>

                <div className={styles.rowActions}>
                  <button
                    className={styles.iconBtn}
                    onClick={() => setEditing(r)}
                    title={isBuiltIn ? 'View permissions (built-in role)' : 'Edit role'}
                  >
                    <Edit2 size={13} />
                  </button>
                  {!isBuiltIn && (
                    <button
                      className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                      onClick={() => handleDelete(r)}
                      disabled={busyId === r.id}
                      title="Delete role"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <RoleEditorPanel
          role={editing === 'new' ? null : editing}
          permissions={permissions}
          readOnly={editing !== 'new' && BUILT_IN_KEYS.has(editing.key)}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); refresh(); }}
        />
      )}
    </>
  );
}
