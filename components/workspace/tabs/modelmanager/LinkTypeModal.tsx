// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/LinkTypeModal.tsx
// Foundry-style modal for viewing link type details
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect } from 'react';
import styles from './modelmanager.module.css';

interface LinkTypeInfo {
  id: string;
  name: string;
  display_name: string;
  description?: string;
  source_type_id: string;
  target_type_id: string;
  source_type_name?: string;
  target_type_name?: string;
  source_type_color?: string;
  target_type_color?: string;
  cardinality: string;
  auto_detected?: boolean;
  foreign_key_column?: string;
  created_at?: string;
}

interface Props {
  linkType: LinkTypeInfo;
  linkCount?: number;
  userId: string;
  onClose: () => void;
}

const cardinalityLabel = (c: string) => {
  switch (c) {
    case 'one_to_one': return '1 : 1';
    case 'one_to_many': return '1 : N';
    case 'many_to_one': return 'N : 1';
    case 'many_to_many': return 'N : N';
    default: return c;
  }
};

const cardinalityDesc = (c: string) => {
  switch (c) {
    case 'one_to_one': return 'Each source object relates to exactly one target object';
    case 'one_to_many': return 'Each source object can relate to many target objects';
    case 'many_to_one': return 'Many source objects can relate to one target object';
    case 'many_to_many': return 'Many source objects can relate to many target objects';
    default: return '';
  }
};

export default function LinkTypeModal({ linkType, linkCount, userId, onClose }: Props) {
  const [realLinkCount, setRealLinkCount] = useState<number | null>(linkCount ?? null);

  useEffect(() => {
    if (realLinkCount !== null) return;
    // Fetch link count if not provided
    (async () => {
      try {
        const res = await fetch(`/api/model?userId=${userId}&scope=all_link_types`);
        if (res.ok) {
          const data = await res.json();
          const found = (data.linkTypes || []).find((lt: any) => lt.id === linkType.id);
          if (found) setRealLinkCount(found.link_count || 0);
        }
      } catch {}
    })();
  }, [linkType.id, userId, realLinkCount]);

  const srcColor = linkType.source_type_color || '#2d72d2';
  const tgtColor = linkType.target_type_color || '#2d72d2';

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 1000,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(0, 0, 0, 0.35)', backdropFilter: 'blur(2px)',
    }} onClick={onClose}>
      <div style={{
        width: 520, maxWidth: '92vw',
        background: 'var(--ws-bg-elevated, #ffffff)',
        border: '1px solid var(--ws-border, #d0d7de)',
        borderRadius: 10,
        boxShadow: '0 20px 60px rgba(0,0,0,0.15)',
        overflow: 'hidden',
      }} onClick={e => e.stopPropagation()}>

        {/* ── Header ── */}
        <div style={{
          padding: '18px 22px 16px',
          borderBottom: '1px solid var(--ws-border, #e1e4e8)',
          display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
        }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.8" strokeLinecap="round">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
              <span style={{ fontSize: 16, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
                {linkType.display_name || linkType.name}
              </span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' }}>
              Link type · {linkType.auto_detected ? 'Auto-detected by AI' : 'Created manually'}
            </div>
          </div>
          <button
            onClick={onClose}
            style={{
              border: 'none', background: 'none', cursor: 'pointer', padding: 6,
              color: 'var(--ws-text-tertiary, #8b949e)', borderRadius: 6,
              transition: 'background 0.1s',
            }}
            onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, #f6f8fa)')}
            onMouseLeave={e => (e.currentTarget.style.background = 'none')}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* ── Relationship visualization ── */}
        <div style={{
          padding: '24px 22px',
          background: 'var(--ws-bg-subtle, #f6f8fa)',
          borderBottom: '1px solid var(--ws-border, #e1e4e8)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12,
        }}>
          {/* Source */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '10px 16px', borderRadius: 8,
            background: 'var(--ws-bg-elevated, #fff)',
            border: `1.5px solid ${srcColor}30`,
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          }}>
            <span style={{
              width: 28, height: 28, borderRadius: 6,
              background: `${srcColor}12`, border: `1px solid ${srcColor}25`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={srcColor} strokeWidth="1.6" strokeLinecap="round">
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              </svg>
            </span>
            <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--ws-text, #24292f)' }}>
              {linkType.source_type_name || 'Source'}
            </span>
          </div>

          {/* Arrow + verb */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
            <svg width="32" height="12" viewBox="0 0 32 12" fill="none">
              <path d="M0 6h28M24 1l6 5-6 5" stroke="var(--ws-text-quaternary)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span style={{
              fontSize: 11, fontWeight: 600,
              fontFamily: "'SF Mono', 'Fira Code', monospace",
              color: '#BF5AF2', letterSpacing: '0.02em',
              padding: '2px 8px', borderRadius: 4,
              background: 'rgba(191, 90, 242, 0.06)',
            }}>
              {linkType.name}
            </span>
          </div>

          {/* Target */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '10px 16px', borderRadius: 8,
            background: 'var(--ws-bg-elevated, #fff)',
            border: `1.5px solid ${tgtColor}30`,
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          }}>
            <span style={{
              width: 28, height: 28, borderRadius: 6,
              background: `${tgtColor}12`, border: `1px solid ${tgtColor}25`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={tgtColor} strokeWidth="1.6" strokeLinecap="round">
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              </svg>
            </span>
            <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--ws-text, #24292f)' }}>
              {linkType.target_type_name || 'Target'}
            </span>
          </div>
        </div>

        {/* ── Details grid ── */}
        <div style={{ padding: '18px 22px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 24px' }}>
            {/* Cardinality */}
            <div>
              <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase' as const, letterSpacing: '0.06em', marginBottom: 4 }}>
                Cardinality
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{
                  fontSize: 13, fontWeight: 700, fontFamily: "'SF Mono', monospace",
                  color: 'var(--ws-text, #24292f)',
                  padding: '2px 8px', borderRadius: 4,
                  background: 'var(--ws-bg-subtle, #f6f8fa)',
                  border: '1px solid var(--ws-border, #e1e4e8)',
                }}>
                  {cardinalityLabel(linkType.cardinality)}
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--ws-text-quaternary, #8b949e)', marginTop: 3 }}>
                {cardinalityDesc(linkType.cardinality)}
              </div>
            </div>

            {/* Links count */}
            <div>
              <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase' as const, letterSpacing: '0.06em', marginBottom: 4 }}>
                Active links
              </div>
              <div style={{
                fontSize: 22, fontWeight: 700, fontVariantNumeric: 'tabular-nums',
                color: 'var(--ws-text, #24292f)',
              }}>
                {realLinkCount ?? '—'}
              </div>
              <div style={{ fontSize: 11, color: 'var(--ws-text-quaternary, #8b949e)', marginTop: 1 }}>
                object-to-object relationships
              </div>
            </div>

            {/* Description */}
            {linkType.description && (
              <div style={{ gridColumn: '1 / -1' }}>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase' as const, letterSpacing: '0.06em', marginBottom: 4 }}>
                  Description
                </div>
                <div style={{ fontSize: 13, color: 'var(--ws-text-secondary, #57606a)', lineHeight: 1.5 }}>
                  {linkType.description}
                </div>
              </div>
            )}

            {/* Foreign key */}
            {linkType.foreign_key_column && (
              <div>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase' as const, letterSpacing: '0.06em', marginBottom: 4 }}>
                  Foreign key
                </div>
                <code style={{
                  fontSize: 12, fontFamily: "'SF Mono', monospace",
                  padding: '2px 6px', borderRadius: 3,
                  background: 'var(--ws-bg-subtle, #f6f8fa)',
                  border: '1px solid var(--ws-border, #e1e4e8)',
                  color: 'var(--ws-text-secondary, #57606a)',
                }}>
                  {linkType.foreign_key_column}
                </code>
              </div>
            )}

            {/* Created */}
            {linkType.created_at && (
              <div>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase' as const, letterSpacing: '0.06em', marginBottom: 4 }}>
                  Created
                </div>
                <div style={{ fontSize: 12, color: 'var(--ws-text-secondary, #57606a)' }}>
                  {new Date(linkType.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}