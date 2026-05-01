// ═══════════════════════════════════════════════════════════════════
// ActionTypeDetailView.tsx
// Detailed view of a single action type — mirrors LinkTypeDetailView
// visually (Node Ontology Manager style). Pure UI for now: no edits,
// no toggles, no saves — just a read-only surface over the record.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import s from '../../linktypes/linktypes.module.css';
import { renderIconByName } from '../../objecttype/IconColorPicker';
import type { ActionTypeRecord } from '../types';
import ExecutionHistoryPanel from './ExecutionHistoryPanel';
import SubmissionPanel from './SubmissionPanel';
import ExpressionHealthBanner from './ExpressionHealthBanner';
import ExecutionChainsPanel from './ExecutionChainsPanel';
import MappingPanel from './MappingPanel';
import VersionHistoryPanel from './VersionHistoryPanel';
import ContractBadge from './ContractBadge';
import { contractUiCopy } from '@/lib/executors/actiontype/contract';
import type { Contract } from '@/lib/executors/actiontype/types';

interface Props {
  actionType: ActionTypeRecord;
  userId?: string;
  onBack: () => void;
}

type DetailTab = 'overview' | 'mapping' | 'submission' | 'versions' | 'history' | 'chains';

const ACTION_ACCENT = 'var(--ws-text-secondary, #5c7080)';

function operationLabel(kind: string, operation: string): string {
  const map: Record<string, string> = {
    create: 'Create object',
    modify: 'Modify object(s)',
    modify_or_create: 'Modify or create object',
    delete: 'Delete object(s)',
    add_link: 'Add link',
    delete_link: 'Delete link',
    add_interface_link: 'Add interface link',
    delete_interface_link: 'Delete interface link',
  };
  return map[operation] || operation;
}

function kindLabel(kind: string): string {
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

function statusTone(status: string): { label: string; color: string; bg: string } {
  switch (status) {
    case 'active':   return { label: 'Active',   color: '#1A7F37', bg: 'rgba(26,127,55,0.1)' };
    case 'draft':    return { label: 'Draft',    color: '#9A6700', bg: 'rgba(154,103,0,0.1)' };
    case 'archived': return { label: 'Archived', color: '#8b949e', bg: 'rgba(139,148,158,0.12)' };
    default:         return { label: status,     color: '#8b949e', bg: 'rgba(139,148,158,0.12)' };
  }
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ActionTypeDetailView({ actionType: a, onBack }: Props) {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [showActions, setShowActions] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [executing, setExecuting] = useState(false);
  const [execResult, setExecResult] = useState<
    | { ok: true; message: string }
    | { ok: false; message: string }
    | null
  >(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);

  const handleExecute = useCallback(async () => {
    if (executing) return;
    setExecuting(true);
    setExecResult(null);
    try {
      const res = await fetch(`/api/actiontypes/${a.id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        const itemsProduced = data?.meta?.itemsProduced ?? data?.data?.length ?? 0;
        setExecResult({
          ok: true,
          message: itemsProduced > 0
            ? `Executed — ${itemsProduced} item${itemsProduced === 1 ? '' : 's'} produced`
            : 'Executed successfully',
        });
        // Auto-jump to history so the user sees the new run row land.
        setTab('history');
      } else {
        setExecResult({
          ok: false,
          message: data?.error || `Execution failed (HTTP ${res.status})`,
        });
      }
    } catch (err: any) {
      setExecResult({ ok: false, message: err?.message || 'Network error' });
    } finally {
      setExecuting(false);
    }
  }, [a.id, executing]);

  // Close dropdown on outside click
  useEffect(() => {
    if (!showActions) return;
    const onDown = (e: MouseEvent) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) setShowActions(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showActions]);

  const handleDelete = useCallback(async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/actiontypes?id=${a.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        setDeleteError(err?.error || `HTTP ${res.status}`);
        return;
      }
      onBack();
    } catch (err: any) {
      setDeleteError(err?.message || 'Unknown error');
    } finally {
      setDeleting(false);
      setShowDeleteConfirm(false);
      setShowActions(false);
    }
  }, [a.id, onBack]);

  const targetOt = a.target_object_type;
  const targetLt = a.target_link_type;
  const status = statusTone(a.status);

  // Versioning is a connector-paradigm concept (pinned versions,
  // upgrade banners, contract diff). Ontological action types
  // (kind='link' | 'object') don't carry that complexity — their
  // shape is determined by the OT/link_type they reference, and
  // re-saving simply replaces the latest definition. So we hide
  // the Versions tab for those kinds to avoid surfacing irrelevant UI.
  const isOntologicalKind = a.kind === 'link' || a.kind === 'object';

  const navItems: { id: DetailTab; label: string; bpIcon: string }[] = [
    { id: 'overview',   label: 'Overview',   bpIcon: 'application' },
    { id: 'mapping',    label: 'Mapping',    bpIcon: 'properties' },
    { id: 'submission', label: 'Submission', bpIcon: 'people' },
    ...(isOntologicalKind ? [] : [{ id: 'versions' as DetailTab, label: 'Versions', bpIcon: 'git-branch' }]),
    { id: 'history',    label: 'History',    bpIcon: 'time' },
    // Fase 6.9 — causality graph de execution chains.
    { id: 'chains',     label: 'Chains',     bpIcon: 'diagram-tree' },
  ];

  const rows: any[] = Array.isArray(a.config?.rows) ? a.config.rows : [];
  const submissionMode: string = a.submission?.mode || 'organization';
  const submissionRoles: string[] = Array.isArray(a.submission?.roles) ? a.submission.roles : [];
  const submissionUsers: string[] = Array.isArray(a.submission?.userIds) ? a.submission.userIds : [];

  return (
    <div className={s.detailLayout}>
      {/* ═══ SIDEBAR ═══ */}
      <div className={s.detailSidebar}>
        <div className={s.detailBackRow}>
          {renderIconByName('take-action', 20, ACTION_ACCENT)}
          <button className={s.detailBackBtn} onClick={onBack}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
            Action Types
          </button>
        </div>

        <div className={s.detailSidebarIdentity}>
          <div className={s.detailSidebarIdentityRow}>
            {renderIconByName(a.icon || 'take-action', 15, ACTION_ACCENT)}
            <span className={s.detailSidebarIdentityName}>{a.name}</span>
            {targetOt && (
              <>
                {renderIconByName('arrow-right', 12, '#8b949e')}
                {renderIconByName(targetOt.icon || 'cube', 15, targetOt.color || '#2d72d2')}
                <span className={s.detailSidebarIdentityName}>{targetOt.name}</span>
              </>
            )}
          </div>
          <div className={s.detailSidebarIdentitySub}>
            {kindLabel(a.kind)} · {operationLabel(a.kind, a.operation)}
          </div>
        </div>

        <nav className={s.detailSidebarNav}>
          {navItems.map(item => (
            <button
              key={item.id}
              className={`${s.detailNavBtn} ${tab === item.id ? s.detailNavBtnActive : ''}`}
              onClick={() => setTab(item.id)}
            >
              {renderIconByName(item.bpIcon, 15, tab === item.id ? '#2d72d2' : '#8b949e')}
              {item.label}
            </button>
          ))}
        </nav>
      </div>

      {/* ═══ CONTENT ═══ */}
      <div className={s.detailMain}>
        {/* Fase 5.6 — banner de expressions broken (solo si aplica). */}
        <ExpressionHealthBanner
          expressionCache={(a as any).expression_cache}
          onJumpToTab={(t) => setTab(t)}
        />

        {/* Inline execution result banner (auto-clears on next click). */}
        {execResult && (
          <div
            style={{
              margin: '12px 24px 0',
              padding: '10px 14px',
              borderRadius: 6,
              border: `1px solid ${execResult.ok ? 'rgba(26,127,55,0.25)' : 'rgba(194,48,48,0.25)'}`,
              background: execResult.ok ? 'rgba(26,127,55,0.06)' : 'rgba(194,48,48,0.06)',
              color: execResult.ok ? '#1A7F37' : '#c23030',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: 13,
              lineHeight: 1.4,
            }}
          >
            {execResult.ok
              ? renderIconByName('tick-circle', 16, '#1A7F37')
              : renderIconByName('error', 16, '#c23030')}
            <span style={{ flex: 1, minWidth: 0 }}>{execResult.message}</span>
            <button
              type="button"
              onClick={() => setExecResult(null)}
              title="Dismiss"
              style={{
                background: 'transparent', border: 'none', cursor: 'pointer',
                color: 'inherit', padding: 2, display: 'inline-flex',
              }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </div>
        )}

        {tab === 'overview' && (
          <div className={s.detailOverview}>
            {/* Header */}
            <div className={s.detailHeader} style={{ display: 'flex', alignItems: 'flex-start', gap: 16 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className={s.detailHeaderTitle}>
                  {renderIconByName(a.icon || 'take-action', 22, ACTION_ACCENT)}
                  <span>{a.name}</span>
                  {targetOt && (
                    <>
                      {renderIconByName('arrow-right', 16, '#8b949e')}
                      {renderIconByName(targetOt.icon || 'cube', 22, targetOt.color || '#2d72d2')}
                      <span>{targetOt.name}</span>
                    </>
                  )}
                </div>
                <div className={s.detailHeaderSub}>{operationLabel(a.kind, a.operation)}</div>
              </div>

              {/* ── Execute button (sync run via /run endpoint) ── */}
              <button
                onClick={handleExecute}
                disabled={executing || a.status === 'archived'}
                title={
                  a.status === 'archived'
                    ? 'Cannot execute archived action types'
                    : 'Run this action type now'
                }
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 14px',
                  borderRadius: 4,
                  border: '1px solid #1A7F37',
                  background: executing ? 'rgba(26,127,55,0.08)' : '#1A7F37',
                  color: executing ? '#1A7F37' : '#fff',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: executing || a.status === 'archived' ? 'wait' : 'pointer',
                  fontFamily: 'inherit',
                  opacity: a.status === 'archived' ? 0.5 : 1,
                  flexShrink: 0,
                  marginRight: 8,
                }}
              >
                {executing ? (
                  <>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                      <circle cx="12" cy="12" r="9" strokeDasharray="14 36" strokeDashoffset="0">
                        <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite"/>
                      </circle>
                    </svg>
                    Running…
                  </>
                ) : (
                  <>
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                      <polygon points="6 4 20 12 6 20 6 4"/>
                    </svg>
                    Execute
                  </>
                )}
              </button>

              {/* ── Actions dropdown (same style as ObjectTypeOverview) ── */}
              <div ref={actionsRef} style={{ position: 'relative', flexShrink: 0 }}>
                <button
                  onClick={() => setShowActions(v => !v)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', borderRadius: 4,
                    border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
                    background: showActions ? 'var(--ws-bg-hover, rgba(0,0,0,0.04))' : 'var(--ws-bg-elevated, #fff)',
                    color: 'var(--ws-text, #1c2127)', fontSize: 13, fontWeight: 500,
                    cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  Actions
                  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M4 6l4 4 4-4" />
                  </svg>
                </button>
                {showActions && (
                  <div style={{
                    position: 'absolute', top: '100%', right: 0, marginTop: 4, width: 220, borderRadius: 6,
                    background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
                    boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
                    zIndex: 100, overflow: 'hidden',
                  }}>
                    {/* History shortcut */}
                    <button
                      onClick={() => { setShowActions(false); setTab('history'); }}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '10px 14px',
                        border: 'none', background: 'transparent',
                        color: 'var(--ws-text, #1c2127)',
                        fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                      }}
                      onMouseEnter={e => { e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.04))'; }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                    >
                      {renderIconByName('time', 14, 'currentColor')}
                      View execution history
                    </button>

                    <div style={{ height: 1, background: 'var(--ws-border, rgba(0,0,0,0.06))' }} />

                    {/* Delete */}
                    <button
                      onClick={() => { setShowActions(false); setShowDeleteConfirm(true); }}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '10px 14px',
                        border: 'none', background: 'transparent', color: '#c23030',
                        fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                      }}
                      onMouseEnter={e => (e.currentTarget.style.background = '#fff5f5')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#c23030" strokeWidth="1.8" strokeLinecap="round">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                      Delete action type
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className={s.detailColumns}>
              {/* Main column */}
              <div className={s.detailMainCol}>

                {/* Info card */}
                <div className={s.card}>
                  <div className={s.cardBody}>
                    <div className={s.infoRow}>
                      <span className={s.infoLabel}>Description</span>
                      <span className={s.infoValue} style={!a.description ? { fontStyle: 'italic', color: 'var(--ws-text-quaternary)' } : undefined}>
                        {a.description || 'No description'}
                      </span>
                    </div>
                    <div className={s.infoRow}>
                      <span className={s.infoLabel}>Kind</span>
                      <span className={s.infoValue}>{kindLabel(a.kind)}</span>
                    </div>
                    <div className={s.infoRow}>
                      <span className={s.infoLabel}>Operation</span>
                      <span className={s.infoValue}>{operationLabel(a.kind, a.operation)}</span>
                    </div>
                    {targetOt && (
                      <div className={s.infoRow}>
                        <span className={s.infoLabel}>Target</span>
                        <span className={s.infoValue} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          {renderIconByName(targetOt.icon || 'cube', 14, targetOt.color || '#2d72d2')}
                          {targetOt.name}
                        </span>
                      </div>
                    )}
                    {targetLt && !targetOt && (
                      <div className={s.infoRow}>
                        <span className={s.infoLabel}>Target link</span>
                        <span className={s.infoValue}>{targetLt.name}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Mapping summary */}
                {rows.length > 0 && (
                  <div className={s.card}>
                    <div className={s.cardHeader}>
                      Parameters
                      <span className={s.cardHeaderCount}>· {rows.length}</span>
                    </div>
                    <div className={s.cardBody}>
                      {rows.map((r: any, i: number) => (
                        <div key={r.id || i} className={s.infoRow}>
                          <span className={s.infoLabel} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            {renderIconByName('citation', 13, 'var(--ws-text-tertiary)')}
                            {r.propertyDisplayName || r.propertyColumn || `Parameter ${i + 1}`}
                          </span>
                          <span className={s.infoValue}>
                            {r.identifierLabel || (r.mapping?.kind ? labelForRowMapping(r.mapping) : '—')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Submission summary */}
                <div className={s.card}>
                  <div className={s.cardHeader}>Who can submit</div>
                  <div className={s.cardBody}>
                    <div className={s.infoRow}>
                      <span className={s.infoLabel}>Mode</span>
                      <span className={s.infoValue} style={{ textTransform: 'capitalize' }}>{submissionMode}</span>
                    </div>
                    {submissionMode === 'roles' && (
                      <div className={s.infoRow}>
                        <span className={s.infoLabel}>Roles</span>
                        <span className={s.infoValue}>
                          {submissionRoles.length === 0
                            ? <span style={{ fontStyle: 'italic', color: 'var(--ws-text-quaternary)' }}>None selected</span>
                            : submissionRoles.join(', ')}
                        </span>
                      </div>
                    )}
                    {submissionMode === 'users' && (
                      <div className={s.infoRow}>
                        <span className={s.infoLabel}>Users</span>
                        <span className={s.infoValue}>{submissionUsers.length} user{submissionUsers.length !== 1 ? 's' : ''}</span>
                      </div>
                    )}
                    {submissionMode === 'organization' && (
                      <div className={s.infoRow}>
                        <span className={s.infoLabel}>Scope</span>
                        <span className={s.infoValue}>Everyone in this organization</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Side column */}
              <div className={s.detailSideCol}>
                <div className={s.sideCard}>
                  <div className={s.sideCardRow}>
                    <span className={s.sideCardLabel}>Status</span>
                    <span
                      className={s.listStatusBadge}
                      style={{
                        color: status.color,
                        background: status.bg,
                        padding: '2px 8px',
                        borderRadius: 4,
                      }}
                    >
                      {renderIconByName('book', 11, status.color)}
                      <span>{status.label}</span>
                    </span>
                  </div>
                </div>

                <div className={s.sideCard}>
                  <div className={s.sideCardRow}>
                    <span className={s.sideCardLabel}>Kind</span>
                    <span className={s.sideCardValue} style={{ textTransform: 'capitalize' }}>{a.kind}</span>
                  </div>
                  <div className={s.sideCardRow}>
                    <span className={s.sideCardLabel}>Operation</span>
                    <span className={s.sideCardValue}>{a.operation}</span>
                  </div>
                  {a.contract && (
                    <div className={s.sideCardRow}>
                      <span className={s.sideCardLabel}>Sync mode</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        <ContractBadge
                          contract={a.contract as Contract}
                          size="sm"
                          title={contractUiCopy(a.contract as Contract).description}
                        />
                      </span>
                    </div>
                  )}
                  <div className={s.sideCardRow}>
                    <span className={s.sideCardLabel}>Parameters</span>
                    <span className={s.sideCardValue}>{rows.length}</span>
                  </div>
                </div>

                <div className={s.sideCard}>
                  <div className={s.sideCardRow}>
                    <span className={s.sideCardLabel}>Created</span>
                    <span className={s.sideCardValue} style={{ fontSize: 12, fontWeight: 500 }}>
                      {a.created_at ? new Date(a.created_at).toLocaleDateString() : '—'}
                    </span>
                  </div>
                  {a.created_by && (
                    <div className={s.sideCardRow}>
                      <span className={s.sideCardLabel}>Author</span>
                      <span className={s.sideCardValue} style={{ fontSize: 12, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 140 }}>
                        {a.created_by}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'mapping' && (
          <MappingPanel actionType={a} />
        )}

        {tab === 'versions' && !isOntologicalKind && (
          <VersionHistoryPanel actionTypeId={a.id} />
        )}

        {tab === 'history' && (
          <ExecutionHistoryPanel actionTypeId={a.id} />
        )}

        {tab === 'submission' && (
          <SubmissionPanel
            actionTypeId={a.id}
            actionTypeName={a.name}
            initialSubmission={a.submission as any}
          />
        )}

        {tab === 'chains' && (
          <ExecutionChainsPanel actionTypeId={a.id} />
        )}

        {tab !== 'overview' && tab !== 'mapping' && tab !== 'history' && tab !== 'versions' && tab !== 'submission' && tab !== 'chains' && (
          <div className={s.listEmpty} style={{ height: '100%' }}>
            <div style={{ opacity: 0.3 }}>{renderIconByName(navItems.find(n => n.id === tab)?.bpIcon || 'time', 36, 'var(--ws-text-quaternary)')}</div>
            <span style={{ fontSize: 14, color: 'var(--ws-text-tertiary)' }}>
              {navItems.find(n => n.id === tab)?.label} coming soon.
            </span>
          </div>
        )}
      </div>

      {/* ── Delete confirm modal ── */}
      {showDeleteConfirm && (
        <div
          onClick={() => !deleting && setShowDeleteConfirm(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 3000,
            background: 'rgba(0,0,0,0.45)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: 420, maxWidth: '90vw',
              background: 'var(--ws-bg-elevated, #fff)',
              border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
              borderRadius: 8, padding: 20,
              boxShadow: '0 16px 40px rgba(0,0,0,0.2)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <span style={{ display: 'flex' }}>
                {renderIconByName('trash', 18, '#c23030')}
              </span>
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: 'var(--ws-text, #1c2127)' }}>
                Delete action type
              </h3>
            </div>
            <p style={{ margin: '0 0 6px', fontSize: 13, color: 'var(--ws-text-secondary, #57606a)', lineHeight: 1.5 }}>
              You are about to delete <strong>{a.name}</strong>. This removes the action type
              from the ontology and any workflows referencing it will stop executing.
            </p>
            <p style={{ margin: '0 0 14px', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>
              Execution history is preserved for audit.
            </p>
            {deleteError && (
              <div style={{
                padding: '8px 10px', marginBottom: 12, borderRadius: 4,
                background: 'rgba(194,48,48,0.08)', color: '#c23030',
                fontSize: 12, border: '1px solid rgba(194,48,48,0.2)',
              }}>
                {deleteError}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setShowDeleteConfirm(false)}
                style={{
                  padding: '7px 14px', borderRadius: 4,
                  border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
                  background: 'var(--ws-bg-elevated, #fff)',
                  color: 'var(--ws-text, #1c2127)', fontSize: 13, fontWeight: 500,
                  cursor: deleting ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDelete}
                style={{
                  padding: '7px 14px', borderRadius: 4,
                  border: 'none', background: '#c23030', color: '#fff',
                  fontSize: 13, fontWeight: 600,
                  cursor: deleting ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
                  opacity: deleting ? 0.7 : 1,
                }}
              >
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Helpers
// ============================================================================

function labelForRowMapping(m: any): string {
  switch (m?.kind) {
    case 'parameter':    return m.parameterName || 'Parameter';
    case 'static':       return m.staticValue ? `"${m.staticValue}"` : 'Static value';
    case 'unique_id':    return `Unique Identifier ${m.uniqueIdNumber ?? ''}`.trim();
    case 'current_user': return 'Current User';
    case 'property_ref': return m.refPropertyColumn || 'Object property';
    default:             return '—';
  }
}
