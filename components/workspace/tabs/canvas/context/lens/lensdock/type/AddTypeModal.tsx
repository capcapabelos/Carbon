// ═══════════════════════════════════════════════════════════════════
// lensdock/type/AddTypeModal.tsx — Configure depth when adding a type
//
// Reuses the orbital visualization + depth picker from the
// LensCommandCenter onboarding (Step 2). Shows:
//   - Type info (name, objects, health, risk, hubScore)
//   - Orbital viz with concentric rings
//   - 3 depth cards (focused / connected / ecosystem)
//   - "Use lens default" toggle
//   - Add to lens button
//
// The user picks how deeply they want to observe this type.
// depth=null → use the lens global default (hybrid approach).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import styles from './AddTypeModal.module.css';

// ── Types ──

export type LensDepth = 'focused' | 'connected' | 'ecosystem';

interface TwinType {
  id: string;
  name: string;
  objects: number;
  healthScore: number;
  riskCategory: string;
  hubScore: number;
  flowRole: string;
  community: number;
}

interface AddTypeModalProps {
  isOpen: boolean;
  type: TwinType;
  lensDefaultDepth: string;
  /** Other types already in the twin (for satellites) */
  allTypes: TwinType[];
  onConfirm: (typeId: string, depth: LensDepth | null) => void;
  onClose: () => void;
}

// ── Depth metadata (same as LensCommandCenter) ──

const DEPTH_META: Record<LensDepth, {
  label: string;
  desc: string;
  icon: string;
  rings: number;
}> = {
  focused: {
    label: 'Focused',
    desc: 'Just this type with its segments, properties, and anomalies. For precise actions.',
    icon: '◎',
    rings: 0,
  },
  connected: {
    label: 'Connected',
    desc: 'Type + direct dependencies, FKs, and related types. For building workflows.',
    icon: '◉',
    rings: 1,
  },
  ecosystem: {
    label: 'Ecosystem',
    desc: 'Full community + transitive dependencies + bridge nodes. For strategic analysis.',
    icon: '✦',
    rings: 2,
  },
};

// ═══════════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════════

export default function AddTypeModal({
  isOpen,
  type,
  lensDefaultDepth,
  allTypes,
  onConfirm,
  onClose,
}: AddTypeModalProps) {
  const [depth, setDepth] = useState<LensDepth>((lensDefaultDepth as LensDepth) || 'connected');
  const [useDefault, setUseDefault] = useState(true);
  const [adding, setAdding] = useState(false);

  // Reset state when modal opens with a new type
  useEffect(() => {
    if (isOpen) {
      setDepth((lensDefaultDepth as LensDepth) || 'connected');
      setUseDefault(true);
      setAdding(false);
    }
  }, [isOpen, type?.id, lensDefaultDepth]);

  // ESC to close
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const handleConfirm = useCallback(async () => {
    setAdding(true);
    // depth=null means "use lens default"
    await onConfirm(type.id, useDefault ? null : depth);
    setAdding(false);
  }, [type, depth, useDefault, onConfirm]);

  if (!isOpen || !type) return null;

  // Effective depth (what's actually shown in the viz)
  const effectiveDepth = useDefault ? (lensDefaultDepth as LensDepth) || 'connected' : depth;

  // Satellites from same community (inner ring)
  const communitySiblings = allTypes
    .filter(t => t.id !== type.id && t.community === type.community)
    .slice(0, 4);

  // Satellites from other communities (outer ring)
  const outerTypes = allTypes
    .filter(t => t.id !== type.id && t.community !== type.community)
    .slice(0, 6);

  return (
    <div className={styles.backdrop} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        {/* ── HEADER ── */}
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <div className={styles.headerTag}>
              <span className={styles.headerTagDot} />
              Add to Lens
            </div>
            <h3 className={styles.headerTitle}>Configure depth for {type.name}</h3>
            <p className={styles.headerSub}>
              Choose how deeply the lens should observe this type. You can change this later.
            </p>
          </div>
          <button className={styles.closeBtn} onClick={onClose}>
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        {/* ── TYPE INFO BAR ── */}
        <div className={styles.typeBar}>
          <span className={styles.typeName}>{type.name}</span>
          <span className={styles.typeMeta}>{type.objects.toLocaleString()} objects</span>
          <span className={styles.typeMeta}>{type.flowRole}</span>
          <span className={styles.typeHealth} style={{
            color: type.healthScore > 0.7 ? '#34d399' :
                   type.healthScore > 0.4 ? '#fbbf24' : '#f87171',
          }}>
            {(type.healthScore * 100).toFixed(0)}% health
          </span>
          <span className={`${styles.typeRisk} ${
            type.riskCategory === 'critical' ? styles.riskCritical :
            type.riskCategory === 'warning' ? styles.riskWarning :
            styles.riskHealthy
          }`}>
            {type.riskCategory}
          </span>
        </div>

        {/* ── MAIN LAYOUT: Orbital Viz + Depth Picker ── */}
        <div className={styles.layout}>
          {/* Left: Orbital */}
          <div className={styles.vizWrap}>
            <div className={styles.rings}>
              {/* Ring 1: connected */}
              <div className={`${styles.ring} ${styles.ring1} ${
                (effectiveDepth === 'connected' || effectiveDepth === 'ecosystem') ? styles.ringActive : ''
              }`} />
              {/* Ring 2: ecosystem */}
              <div className={`${styles.ring} ${styles.ring2} ${
                effectiveDepth === 'ecosystem' ? styles.ringActive : ''
              }`} />
              {/* Ring 3: outer boundary */}
              <div className={`${styles.ring} ${styles.ring3}`} />

              {/* Focus node (center) */}
              <div className={styles.focusNode}>
                {type.name}
              </div>

              {/* Connected satellites (inner ring) */}
              {(effectiveDepth === 'connected' || effectiveDepth === 'ecosystem') &&
                communitySiblings.map((t, i) => {
                  const angle = (i * (360 / Math.max(communitySiblings.length, 1))) * (Math.PI / 180) - Math.PI / 2;
                  const radius = 65;
                  const cx = 130; // half of 260
                  const x = cx + Math.cos(angle) * radius - 18;
                  const y = cx + Math.sin(angle) * radius - 14;
                  return (
                    <div
                      key={t.id}
                      className={`${styles.satellite} ${styles.satDep}`}
                      style={{ left: x, top: y }}
                    >
                      {t.name}
                    </div>
                  );
                })
              }

              {/* Ecosystem satellites (outer ring) */}
              {effectiveDepth === 'ecosystem' &&
                outerTypes.map((t, i) => {
                  const angle = (i * (360 / Math.max(outerTypes.length, 1)) + 30) * (Math.PI / 180) - Math.PI / 2;
                  const radius = 105;
                  const cx = 130;
                  const x = cx + Math.cos(angle) * radius - 18;
                  const y = cx + Math.sin(angle) * radius - 14;
                  return (
                    <div
                      key={t.id}
                      className={`${styles.satellite} ${styles.satCommunity}`}
                      style={{ left: x, top: y }}
                    >
                      {t.name}
                    </div>
                  );
                })
              }
            </div>
          </div>

          {/* Right: Depth picker */}
          <div className={styles.depthPanel}>
            {/* Use default toggle */}
            <label className={styles.defaultToggle}>
              <input
                type="checkbox"
                checked={useDefault}
                onChange={(e) => setUseDefault(e.target.checked)}
              />
              <span className={styles.toggleTrack}>
                <span className={styles.toggleThumb} />
              </span>
              <span className={styles.toggleLabel}>
                Use lens default
                <span className={styles.toggleHint}>
                  ({DEPTH_META[(lensDefaultDepth as LensDepth) || 'connected']?.icon}{' '}
                  {DEPTH_META[(lensDefaultDepth as LensDepth) || 'connected']?.label})
                </span>
              </span>
            </label>

            {/* Depth cards */}
            <div className={`${styles.depthCards} ${useDefault ? styles.depthCardsDisabled : ''}`}>
              {(['focused', 'connected', 'ecosystem'] as LensDepth[]).map(d => (
                <button
                  key={d}
                  className={`${styles.depthCard} ${
                    effectiveDepth === d ? styles.depthCardActive : ''
                  }`}
                  onClick={() => {
                    setUseDefault(false);
                    setDepth(d);
                  }}
                  disabled={useDefault}
                >
                  <div className={styles.depthCardHeader}>
                    <div className={styles.depthDot} />
                    <span className={styles.depthLabel}>
                      {DEPTH_META[d].icon} {DEPTH_META[d].label}
                    </span>
                  </div>
                  <div className={styles.depthDesc}>{DEPTH_META[d].desc}</div>
                  <div className={styles.depthHops}>
                    {DEPTH_META[d].rings} hop{DEPTH_META[d].rings !== 1 ? 's' : ''}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ── FOOTER ── */}
        <div className={styles.footer}>
          <button className={styles.cancelBtn} onClick={onClose}>Cancel</button>
          <button
            className={styles.confirmBtn}
            onClick={handleConfirm}
            disabled={adding}
          >
            {adding ? (
              <>
                <span className={styles.btnSpinner} />
                Adding...
              </>
            ) : (
              <>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <circle cx="8" cy="8" r="6" />
                  <path d="M8 5.5v5M5.5 8h5" />
                </svg>
                Add {type.name} to lens
                {!useDefault && (
                  <span className={styles.depthBadge}>
                    {DEPTH_META[depth].icon} {depth}
                  </span>
                )}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}