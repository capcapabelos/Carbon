// ═══════════════════════════════════════════════════════════════════
// ExpressionHealthBanner.tsx
//
// Fase 5.6 — Banner condicional en ActionTypeDetailView. Aparece
// SOLO cuando el action_type tiene expresiones inválidas según el
// expression_cache (Fase 5.4). Nada intrusivo para action_types sin
// exprs.
//
// Paleta roja suave consistente con DenialBadge. CTA invita al user
// a ir al tab Mapping (o Submission si la broken es una condition).
//
// Shape que consume del expression_cache:
//   {
//     brokenCount: N,
//     entries: [{ status, scope, rowId, expression, error, location }]
//   }
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { renderIconByName } from '../../objecttype/IconColorPicker';

interface BrokenEntry {
  rowId?:      string;
  scope?:      string;
  expression?: string;
  error?:      string;
  location?:   string;
  status?:     string;
}

interface Props {
  expressionCache: Record<string, any> | null | undefined;
  /** Callback para navegar al tab relevante (mapping | submission). */
  onJumpToTab?: (tab: 'mapping' | 'submission') => void;
}

export default function ExpressionHealthBanner({ expressionCache, onJumpToTab }: Props) {
  if (!expressionCache) return null;
  const brokenCount = Number(expressionCache.brokenCount ?? 0);
  if (brokenCount === 0) return null;

  const entries: BrokenEntry[] = Array.isArray(expressionCache.entries)
    ? expressionCache.entries.filter((e: BrokenEntry) => e.status === 'broken')
    : [];

  const firstEntry = entries[0];
  const jumpTarget: 'mapping' | 'submission' =
    firstEntry?.scope === 'condition' ? 'submission' : 'mapping';

  return (
    <div style={styles.banner}>
      <div style={styles.bannerHead}>
        <span style={styles.bannerTitle}>
          {renderIconByName('warning-sign', 14, '#a3282b')}
          <span>
            {brokenCount} broken expression{brokenCount > 1 ? 's' : ''}
          </span>
        </span>
        {onJumpToTab && (
          <button
            style={styles.ctaBtn}
            onClick={() => onJumpToTab(jumpTarget)}
          >
            {renderIconByName('wrench', 11, '#a3282b')}
            <span>Fix in {jumpTarget}</span>
          </button>
        )}
      </div>

      <div style={styles.bannerBody}>
        <span style={styles.bannerDesc}>
          Expressions below failed validation and will be treated as unmapped at runtime. Fix them to restore real evaluation.
        </span>
        <ul style={styles.list}>
          {entries.slice(0, 5).map((e, i) => (
            <li key={`${e.rowId ?? i}`} style={styles.listItem}>
              <span style={styles.scope}>{e.scope}</span>
              <code style={styles.expression}>{truncate(e.expression ?? '', 60)}</code>
              <span style={styles.arrow}>→</span>
              <span style={styles.error}>{truncate(e.error ?? 'parse error', 80)}</span>
              {e.location && <span style={styles.location}>{e.location}</span>}
            </li>
          ))}
          {entries.length > 5 && (
            <li style={{ ...styles.listItem, color: 'var(--ws-text-tertiary, #8b949e)', fontStyle: 'italic' }}>
              …and {entries.length - 5} more
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}

function truncate(s: string, max: number): string {
  if (!s) return '';
  return s.length > max ? s.slice(0, max) + '…' : s;
}

const styles: Record<string, React.CSSProperties> = {
  banner: {
    margin:       '16px 32px 0',
    border:       '1px solid rgba(205,66,70,0.22)',
    background:   'rgba(205,66,70,0.05)',
    borderRadius: 8,
    overflow:     'hidden',
  },
  bannerHead: {
    display:        'flex',
    alignItems:     'center',
    justifyContent: 'space-between',
    padding:        '10px 14px',
    borderBottom:   '1px solid rgba(205,66,70,0.15)',
    background:     'rgba(205,66,70,0.04)',
  },
  bannerTitle: {
    display:    'inline-flex',
    alignItems: 'center',
    gap:        7,
    fontSize:   13,
    fontWeight: 600,
    color:      '#a3282b',
  },
  ctaBtn: {
    display:      'inline-flex',
    alignItems:   'center',
    gap:          5,
    padding:      '4px 10px',
    fontSize:     11.5,
    fontWeight:   600,
    color:        '#a3282b',
    background:   'rgba(205,66,70,0.10)',
    border:       '1px solid rgba(205,66,70,0.22)',
    borderRadius: 5,
    cursor:       'pointer',
  },
  bannerBody: {
    padding: '10px 14px',
  },
  bannerDesc: {
    display:    'block',
    fontSize:   12,
    color:      '#8a3a3d',
    marginBottom: 8,
  },
  list: {
    listStyle: 'none',
    margin:    0,
    padding:   0,
    display:   'flex',
    flexDirection: 'column',
    gap:       4,
  },
  listItem: {
    display:    'flex',
    alignItems: 'baseline',
    gap:        7,
    padding:    '4px 0',
    borderTop:  '1px solid rgba(205,66,70,0.08)',
    fontSize:   11.5,
    lineHeight: 1.4,
    flexWrap:   'wrap' as const,
  },
  scope: {
    fontSize:      9.5,
    fontWeight:    700,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.04em',
    color:         '#a3282b',
    padding:       '1px 6px',
    borderRadius:  10,
    background:    'rgba(205,66,70,0.10)',
    border:        '1px solid rgba(205,66,70,0.18)',
  },
  expression: {
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    fontSize:   11,
    color:      'var(--ws-text, #24292f)',
    background: 'rgba(0,0,0,0.04)',
    padding:    '1px 6px',
    borderRadius: 4,
  },
  arrow: {
    color: 'var(--ws-text-quaternary, #b0b8c4)',
    fontSize: 11,
  },
  error: {
    color: '#8a3a3d',
    fontSize: 11.5,
    flex:    1,
  },
  location: {
    fontSize:   10,
    fontStyle:  'italic',
    color:      'var(--ws-text-tertiary, #8b949e)',
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
  },
};
