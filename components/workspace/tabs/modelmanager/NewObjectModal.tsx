// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/NewObjectModal.tsx
// ═══════════════════════════════════════════════════════════════════
// Gateway modal — user picks between manual creation or AI auto-detect.
// Foundry-inspired: clean, structural, dark-mode aware via CSS vars.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderIconByName } from './objecttype';

// ============================================================================
// TYPES
// ============================================================================

interface NewObjectModalProps {
  onClose: () => void;
  onManual: () => void;
  onAutoDetect: () => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function NewObjectModal({ onClose, onManual, onAutoDetect }: NewObjectModalProps) {
  const { darkMode } = useDarkMode();

  const handleOverlayClick = useCallback(
    (e: React.MouseEvent) => { if (e.target === e.currentTarget) onClose(); },
    [onClose],
  );

  const cardBase: React.CSSProperties = {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: 14,
    padding: '16px 18px',
    borderRadius: 10,
    border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
    background: 'var(--ws-bg-elevated, #fff)',
    cursor: 'pointer',
    textAlign: 'left',
    transition: 'all 0.18s ease',
    boxShadow: 'none',
    fontFamily: 'inherit',
    width: '100%',
  };

  const resetCard = () => ({
    borderColor: 'var(--ws-border, rgba(0,0,0,0.08))',
    background: 'var(--ws-bg-elevated, #fff)',
    boxShadow: 'none',
  });

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9000,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--ws-overlay, rgba(0,0,0,0.45))',
      backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)',
    }} onClick={handleOverlayClick}>
      <div style={{
        width: 520, maxWidth: 'calc(100vw - 48px)',
        background: 'var(--ws-bg-elevated, #fff)',
        borderRadius: 12,
        border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
        boxShadow: darkMode
          ? '0 20px 60px rgba(0,0,0,0.45), 0 1px 3px rgba(0,0,0,0.2)'
          : '0 20px 60px rgba(0,0,0,0.12), 0 1px 3px rgba(0,0,0,0.06)',
        overflow: 'hidden',
      }}>
        {/* Header */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '16px 20px',
          borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {renderIconByName('cube', 18, '#E07B39')}
            <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text, #1a1a2e)', letterSpacing: '-0.01em' }}>
              New object type
            </span>
          </div>
          <button style={{
            width: 30, height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: 'none', background: 'transparent', borderRadius: 6, cursor: 'pointer',
            color: 'var(--ws-text-tertiary, #9ca3af)', transition: 'all 0.15s',
          }} onClick={onClose}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '20px 20px 24px' }}>
          <p style={{ fontSize: 13, color: 'var(--ws-text-secondary, #6b7280)', lineHeight: 1.5, margin: '0 0 18px' }}>
            Choose how you want to create your object type.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {/* AI Auto-detect card */}
            <button
              style={cardBase}
              onClick={onAutoDetect}
              onMouseEnter={e => {
                Object.assign(e.currentTarget.style, {
                  borderColor: 'rgba(35, 133, 81, 0.35)',
                  background: 'rgba(35, 133, 81, 0.04)',
                  boxShadow: '0 0 0 3px rgba(35, 133, 81, 0.06)',
                });
              }}
              onMouseLeave={e => { Object.assign(e.currentTarget.style, resetCard()); }}
            >
              <div style={{ flexShrink: 0 }}>
                <div style={{
                  width: 44, height: 44, borderRadius: 10,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: 'rgba(35, 133, 81, 0.07)', border: '1px solid rgba(35, 133, 81, 0.14)',
                }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="1.6" strokeLinecap="round">
                    <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
                  </svg>
                </div>
              </div>
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text, #1a1a2e)', letterSpacing: '-0.005em' }}>
                  Auto-detect with AI
                </span>
                <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #9ca3af)', lineHeight: 1.45 }}>
                  Select one or more datasets and let the AI analyze their schemas
                  to automatically propose object types, properties, and relationships.
                </span>
              </div>
              <div style={{ position: 'absolute', top: 10, right: 40 }}>
                <span style={{
                  fontSize: 10, fontWeight: 600, letterSpacing: '0.03em', textTransform: 'uppercase',
                  padding: '2px 7px', borderRadius: 4,
                  background: 'rgba(35, 133, 81, 0.09)', color: '#238551',
                  border: '1px solid rgba(35, 133, 81, 0.15)',
                }}>Recommended</span>
              </div>
              <svg style={{ flexShrink: 0, color: 'var(--ws-text-quaternary, #d1d5db)', transition: 'color 0.15s' }} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
              </svg>
            </button>

            {/* Manual creation card */}
            <button
              style={cardBase}
              onClick={onManual}
              onMouseEnter={e => {
                Object.assign(e.currentTarget.style, {
                  borderColor: 'rgba(45, 114, 210, 0.35)',
                  background: 'rgba(45, 114, 210, 0.04)',
                  boxShadow: '0 0 0 3px rgba(45, 114, 210, 0.06)',
                });
              }}
              onMouseLeave={e => { Object.assign(e.currentTarget.style, resetCard()); }}
            >
              <div style={{ flexShrink: 0 }}>
                <div style={{
                  width: 44, height: 44, borderRadius: 10,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: 'rgba(45, 114, 210, 0.07)', border: '1px solid rgba(45, 114, 210, 0.14)',
                }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="1.6" strokeLinecap="round">
                    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                    <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
                    <line x1="12" y1="22.08" x2="12" y2="12" />
                  </svg>
                </div>
              </div>
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text, #1a1a2e)', letterSpacing: '-0.005em' }}>
                  Create manually
                </span>
                <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #9ca3af)', lineHeight: 1.45 }}>
                  Build an object type step by step — choose a datasource, define metadata,
                  map properties, and configure actions with full control.
                </span>
              </div>
              <svg style={{ flexShrink: 0, color: 'var(--ws-text-quaternary, #d1d5db)', transition: 'color 0.15s' }} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
