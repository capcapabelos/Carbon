// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/canvas/context/lens/LensCommandCenter.tsx
//
// THE LENS COMMAND CENTER — Digital Twin Observatory
//
// A 3-step interface that lets the user navigate their digital twin
// and create a Lens projection to power their canvas instance.
//
// Step 1: DISCOVER — Smart suggestions + full type picker
// Step 2: CONFIGURE — Depth selector with orbital visualization + purpose
// Step 3: CONFIRM — Full projection preview with metrics
//
// Replaces the old ContextOnboardingModal entirely.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import styles from './LensCommandCenter.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface TwinOverview {
  alive: boolean;
  status: string;
  synthesis: string | null;
  vitals: {
    typeCount: number;
    totalObjects: number;
    totalLinks: number;
    segmentCount: number;
    anomalyCount: number;
    communityCount: number;
    avgHealth: number;
    avgRisk: number;
    graphDensity: number;
    criticalTypes: number;
    warningTypes: number;
  };
  types: Array<{
    id: string;
    name: string;
    objects: number;
    hubScore: number;
    healthScore: number;
    riskCategory: string;
    community: number;
    flowRole: string;
  }>;
}

interface LensSuggestion {
  suggestion: string;
  focusTypeId: string;
  focusTypeName: string;
  depth: 'focused' | 'connected' | 'ecosystem';
  reason: string;
}

interface LensProjection {
  lensId: string;
  name: string;
  depth: string;
  purpose: string;
  focus: LensTypeProj[];
  context: LensTypeProj[];
  segments: Array<{ parentTypeName: string; name: string; percentage: number }>;
  anomalies: Array<{ parentTypeName: string; anomalyType: string; severity: string }>;
  connections: Array<{ fromType: string; toType: string; relType: string; weight: number }>;
  metrics: {
    totalTypes: number;
    totalObjects: number;
    totalLinks: number;
    avgHealth: number;
    avgRisk: number;
    communityIds: number[];
    criticalRisks: number;
    totalSegments: number;
    totalAnomalies: number;
  };
  narrative: string | null;
}

interface LensTypeProj {
  id: string;
  name: string;
  objectCount: number;
  hubScore: number;
  healthScore: number;
  riskCategory: string;
  influenceScore: number;
  flowRole: string;
  role: string;
  relationToFocus: string;
  hopDistance: number;
}

type LensDepth = 'focused' | 'connected' | 'ecosystem';
type Step = 1 | 2 | 3;

interface LensCommandCenterProps {
  userId: string;
  isOpen: boolean;
  onClose: () => void;
  onActivate: (lensId: string, projection: LensProjection) => void;
  canvasId?: string;
}

// ============================================================================
// DEPTH METADATA
// ============================================================================

const DEPTH_META: Record<LensDepth, {
  label: string;
  desc: string;
  icon: string;
  rings: number;
}> = {
  focused: {
    label: 'Focused',
    desc: 'Just the selected type with its segments, properties, and anomalies. For precise actions.',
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

const SUGGESTION_ICONS: Record<string, { emoji: string; bg: string }> = {
  hub: { emoji: '⬡', bg: 'var(--lens-accent-soft)' },
  risk: { emoji: '◈', bg: 'var(--lens-risk-soft)' },
  bridge: { emoji: '◇', bg: 'var(--lens-purple-soft)' },
  source: { emoji: '▷', bg: 'var(--lens-teal-soft)' },
};

// ============================================================================
// COMPONENT
// ============================================================================

export default function LensCommandCenter({
  userId,
  isOpen,
  onClose,
  onActivate,
  canvasId,
}: LensCommandCenterProps) {
  // ── State ──
  const [step, setStep] = useState<Step>(1);
  const [twin, setTwin] = useState<TwinOverview | null>(null);
  const [suggestions, setSuggestions] = useState<LensSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Step 1
  const [selectedTypeId, setSelectedTypeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Step 2
  const [depth, setDepth] = useState<LensDepth>('connected');
  const [purpose, setPurpose] = useState('');

  // Step 3
  const [projection, setProjection] = useState<LensProjection | null>(null);
  const [isProjecting, setIsProjecting] = useState(false);

  const modalRef = useRef<HTMLDivElement>(null);

  // ── Load twin data + suggestions ──
  useEffect(() => {
    if (!isOpen || !userId) return;
    let cancelled = false;

    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        // Parallel fetch — cache-busted
        const cacheBust = Date.now();
        const [twinRes, suggestRes] = await Promise.all([
          fetch(`/api/model/twin?userId=${userId}&_t=${cacheBust}`, {
            cache: 'no-store',
          }),
          fetch('/api/model/lens', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, action: 'suggest' }),
          }),
        ]);

        const twinData = await twinRes.json();
        const suggestData = await suggestRes.json();

        if (cancelled) return;

        // Reconcile: live types[] is always authoritative over cached vitals
        if (twinData.types && twinData.vitals) {
          twinData.vitals.typeCount = twinData.types.length;
          // Recompute totalObjects from live types if vitals seem stale
          const liveTotal = twinData.types.reduce((s: number, t: any) => s + (t.objects || 0), 0);
          if (liveTotal > 0 && twinData.vitals.totalObjects === 0) {
            twinData.vitals.totalObjects = liveTotal;
          }
        }
        console.log('[LensCommandCenter] Twin API response:', JSON.stringify({
          alive: twinData.alive,
          status: twinData.status,
          vitals_typeCount: twinData.vitals?.typeCount,
          types_length: twinData.types?.length,
          types: twinData.types,
          suggestions: suggestData.suggestions?.length,
        }, null, 2));
        setTwin(twinData);
        setSuggestions(suggestData.suggestions || []);
      } catch (err: any) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    load();
    return () => { cancelled = true; };
  }, [isOpen, userId]);

  // ── Reset on close ──
  useEffect(() => {
    if (!isOpen) {
      setStep(1);
      setSelectedTypeId(null);
      setDepth('connected');
      setPurpose('');
      setProjection(null);
      setSearchQuery('');
    }
  }, [isOpen]);

  // ── Project lens when entering step 3 ──
  const handleProject = useCallback(async () => {
    if (!selectedTypeId || !userId) return;
    setIsProjecting(true);
    setError(null);
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          action: 'quick',
          focusTypeId: selectedTypeId,
          depth,
          purpose: purpose || undefined,
        }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setProjection(data);
      setStep(3);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsProjecting(false);
    }
  }, [selectedTypeId, userId, depth, purpose]);

  // ── Suggestion quick-pick ──
  const handleSuggestionPick = useCallback((s: LensSuggestion) => {
    setSelectedTypeId(s.focusTypeId);
    setDepth(s.depth);
    setStep(2);
  }, []);

  // ── Activate lens ──
  const handleActivate = useCallback(() => {
    if (projection?.lensId) {
      onActivate(projection.lensId, projection);
    }
  }, [projection, onActivate]);

  // ── Filtered types ──
  const filteredTypes = useMemo(() => {
    if (!twin?.types) return [];
    if (!searchQuery) return twin.types;
    const q = searchQuery.toLowerCase();
    return twin.types.filter(t =>
      t.name.toLowerCase().includes(q) ||
      t.flowRole.toLowerCase().includes(q)
    );
  }, [twin, searchQuery]);

  // ── Selected type info ──
  const selectedType = useMemo(() => {
    if (!selectedTypeId || !twin) return null;
    return twin.types.find(t => t.id === selectedTypeId) || null;
  }, [selectedTypeId, twin]);

  // ── ESC to close ──
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    if (isOpen) window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  // ════════════════════════════════════════════════════════════════
  // RENDER
  // ════════════════════════════════════════════════════════════════

  return (
    <AnimatePresence>
      <motion.div
        className={styles.backdrop}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        <motion.div
          ref={modalRef}
          className={styles.modal}
          initial={{ opacity: 0, y: 30, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 15, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* ── HEADER ── */}
          <div className={styles.header}>
            <div className={styles.headerLeft}>
              <div className={styles.headerTag}>
                <span className={styles.headerTagDot} />
                Digital Twin Lens
              </div>
              <h2 className={styles.headerTitle}>
                {step === 1 && 'Choose your focus'}
                {step === 2 && 'Configure your lens'}
                {step === 3 && 'Your lens is ready'}
              </h2>
              <p className={styles.headerSub}>
                {step === 1 && 'Select which part of your data ecosystem this canvas will operate on. The AI recommendations are based on your graph topology.'}
                {step === 2 && 'Set the depth and purpose of your lens. Watch the projection expand as you increase depth.'}
                {step === 3 && 'Review your lens projection before activating it. Everything here is live from your digital twin.'}
              </p>
            </div>
            <button className={styles.closeBtn} onClick={onClose}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>

          {/* ── VITALS BAR ── */}
          {twin?.alive && (
            <div className={styles.vitals}>
              <div className={styles.vital}>
                <span className={styles.vitalValue}>{twin.vitals.typeCount}</span>
                <span className={styles.vitalLabel}>Types</span>
              </div>
              <div className={styles.vital}>
                <span className={styles.vitalValue}>{formatNum(twin.vitals.totalObjects)}</span>
                <span className={styles.vitalLabel}>Objects</span>
              </div>
              <div className={styles.vital}>
                <span className={`${styles.vitalValue} ${
                  twin.vitals.avgHealth > 0.7 ? styles.vitalGood :
                  twin.vitals.avgHealth > 0.4 ? styles.vitalWarn : styles.vitalBad
                }`}>
                  {(twin.vitals.avgHealth * 100).toFixed(0)}%
                </span>
                <span className={styles.vitalLabel}>Avg Health</span>
              </div>
              <div className={styles.vital}>
                <span className={styles.vitalValue}>{twin.vitals.communityCount}</span>
                <span className={styles.vitalLabel}>Communities</span>
              </div>
              <div className={styles.vital}>
                <span className={styles.vitalValue}>{twin.vitals.segmentCount}</span>
                <span className={styles.vitalLabel}>Segments</span>
              </div>
              {twin.vitals.criticalTypes > 0 && (
                <div className={styles.vital}>
                  <span className={`${styles.vitalValue} ${styles.vitalBad}`}>{twin.vitals.criticalTypes}</span>
                  <span className={styles.vitalLabel}>Critical</span>
                </div>
              )}
            </div>
          )}

          {/* ── STEP INDICATOR ── */}
          <div className={styles.steps}>
            <div className={`${styles.step} ${step >= 1 ? styles.stepActive : ''} ${step > 1 ? styles.stepDone : ''}`}
                 onClick={() => step > 1 && setStep(1)}>
              <span className={styles.stepNum}>{step > 1 ? '✓' : '1'}</span>
              Focus
            </div>
            <div className={`${styles.stepDivider} ${step > 1 ? styles.stepDividerActive : ''}`} />
            <div className={`${styles.step} ${step >= 2 ? styles.stepActive : ''} ${step > 2 ? styles.stepDone : ''}`}
                 onClick={() => step > 2 && setStep(2)}>
              <span className={styles.stepNum}>{step > 2 ? '✓' : '2'}</span>
              Depth
            </div>
            <div className={`${styles.stepDivider} ${step > 2 ? styles.stepDividerActive : ''}`} />
            <div className={`${styles.step} ${step >= 3 ? styles.stepActive : ''}`}>
              <span className={styles.stepNum}>3</span>
              Confirm
            </div>
          </div>

          {/* ── BODY ── */}
          <div className={styles.body}>
            {isLoading ? (
              <div className={styles.loadingState}>
                <div className={styles.spinner} />
                <span className={styles.loadingText}>Loading your digital twin...</span>
              </div>
            ) : error ? (
              <div className={styles.errorState}>
                <p>⚠️ {error}</p>
              </div>
            ) : !twin || (!twin.alive && (!twin.types || twin.types.length === 0)) ? (
              <div className={styles.emptyState}>
                <p className={styles.emptyStateTitle}>Digital twin not ready</p>
                <p className={styles.emptyStateDesc}>
                  Your digital twin hasn't been generated yet. Run the twin pipeline first,
                  then come back to create a lens.
                </p>
              </div>
            ) : (
              <>
                {/* ═══════ STEP 1: DISCOVER ═══════ */}
                {step === 1 && (
                  <motion.div
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    {/* Suggestions */}
                    {suggestions.length > 0 && (
                      <>
                        <div className={styles.sectionLabel}>AI-free recommendations</div>
                        <div className={styles.suggestionsGrid}>
                          {suggestions.map((s, i) => {
                            const iconKey = s.suggestion.toLowerCase().includes('hub') ? 'hub' :
                                            s.suggestion.toLowerCase().includes('risk') ? 'risk' :
                                            s.suggestion.toLowerCase().includes('bridge') ? 'bridge' : 'source';
                            const meta = SUGGESTION_ICONS[iconKey];
                            return (
                              <motion.div
                                key={i}
                                className={styles.suggestionCard}
                                onClick={() => handleSuggestionPick(s)}
                                whileHover={{ scale: 1.01 }}
                                whileTap={{ scale: 0.99 }}
                              >
                                <div className={styles.suggestionIcon} style={{ background: meta.bg }}>
                                  {meta.emoji}
                                </div>
                                <div className={styles.suggestionTitle}>{s.suggestion}</div>
                                <div className={styles.suggestionType}>{s.focusTypeName}</div>
                                <div className={styles.suggestionReason}>{s.reason}</div>
                                <div className={styles.suggestionDepth}>
                                  {DEPTH_META[s.depth].icon} {s.depth}
                                </div>
                              </motion.div>
                            );
                          })}
                        </div>
                      </>
                    )}

                    {/* All types */}
                    <div className={styles.sectionLabel}>All types in your twin</div>

                    <div className={styles.searchWrap}>
                      <svg className={styles.searchIcon} width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
                        <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
                      </svg>
                      <input
                        className={styles.searchInput}
                        placeholder="Filter types..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                    </div>

                    <div className={styles.typeGrid}>
                      {filteredTypes.map(t => (
                        <motion.div
                          key={t.id}
                          className={`${styles.typeCard} ${selectedTypeId === t.id ? styles.typeCardSelected : ''}`}
                          onClick={() => { setSelectedTypeId(t.id); setStep(2); }}
                          whileHover={{ scale: 1.01 }}
                          whileTap={{ scale: 0.99 }}
                        >
                          <div className={styles.typeHeader}>
                            <span className={styles.typeName}>{t.name}</span>
                            <span className={`${styles.typeRisk} ${
                              t.riskCategory === 'critical' ? styles.typeRiskCritical :
                              t.riskCategory === 'warning' ? styles.typeRiskWarning :
                              styles.typeRiskHealthy
                            }`}>
                              {t.riskCategory}
                            </span>
                          </div>
                          <div className={styles.typeMetrics}>
                            <span className={styles.typeMetric}>{formatNum(t.objects)} obj</span>
                            <span className={styles.typeMetric}>{t.flowRole}</span>
                          </div>
                          <div className={styles.typeHubBar}>
                            <div className={styles.typeHubFill} style={{ width: `${(t.hubScore || 0) * 100}%` }} />
                          </div>
                        </motion.div>
                      ))}
                    </div>
                  </motion.div>
                )}

                {/* ═══════ STEP 2: CONFIGURE ═══════ */}
                {step === 2 && selectedType && (
                  <motion.div
                    className={styles.depthLayout}
                    initial={{ opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    {/* Left: Orbital visualization */}
                    <div className={styles.depthViz}>
                      <div className={styles.rings}>
                        {/* Ring 1: connected */}
                        <div className={`${styles.ring} ${styles.ring1} ${
                          (depth === 'connected' || depth === 'ecosystem') ? styles.ringActive : ''
                        }`} />
                        {/* Ring 2: ecosystem */}
                        <div className={`${styles.ring} ${styles.ring2} ${
                          depth === 'ecosystem' ? styles.ringActive : ''
                        }`} />
                        {/* Ring 3: outer boundary */}
                        <div className={`${styles.ring} ${styles.ring3}`} />

                        {/* Focus node */}
                        <div className={styles.focusNode}>
                          {selectedType.name}
                        </div>

                        {/* Satellite nodes for connected depth */}
                        {(depth === 'connected' || depth === 'ecosystem') &&
                          twin?.types
                            .filter(t => t.id !== selectedTypeId && t.community === selectedType.community)
                            .slice(0, 4)
                            .map((t, i) => {
                              const angle = (i * (360 / 4)) * (Math.PI / 180) - Math.PI / 2;
                              const radius = 80;
                              const x = 160 + Math.cos(angle) * radius - 21;
                              const y = 160 + Math.sin(angle) * radius - 21;
                              return (
                                <motion.div
                                  key={t.id}
                                  className={`${styles.satellite} ${styles.satelliteDep} ${styles.satelliteVisible}`}
                                  style={{ left: x, top: y }}
                                  initial={{ opacity: 0, scale: 0.5 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  transition={{ delay: i * 0.08, duration: 0.3 }}
                                >
                                  {t.name}
                                </motion.div>
                              );
                            })
                        }

                        {/* Outer satellites for ecosystem */}
                        {depth === 'ecosystem' &&
                          twin?.types
                            .filter(t => t.id !== selectedTypeId && t.community !== selectedType.community)
                            .slice(0, 6)
                            .map((t, i) => {
                              const angle = (i * (360 / 6) + 30) * (Math.PI / 180) - Math.PI / 2;
                              const radius = 130;
                              const x = 160 + Math.cos(angle) * radius - 21;
                              const y = 160 + Math.sin(angle) * radius - 21;
                              return (
                                <motion.div
                                  key={t.id}
                                  className={`${styles.satellite} ${styles.satelliteCommunity} ${styles.satelliteVisible}`}
                                  style={{ left: x, top: y }}
                                  initial={{ opacity: 0, scale: 0.5 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  transition={{ delay: 0.3 + i * 0.06, duration: 0.3 }}
                                >
                                  {t.name}
                                </motion.div>
                              );
                            })
                        }
                      </div>
                    </div>

                    {/* Right: Depth options + purpose */}
                    <div className={styles.depthOptions}>
                      {(['focused', 'connected', 'ecosystem'] as LensDepth[]).map(d => (
                        <motion.div
                          key={d}
                          className={`${styles.depthCard} ${depth === d ? styles.depthCardActive : ''}`}
                          onClick={() => setDepth(d)}
                          whileTap={{ scale: 0.99 }}
                        >
                          <div className={styles.depthCardHeader}>
                            <div className={styles.depthDot} />
                            <span className={styles.depthName}>
                              {DEPTH_META[d].icon} {DEPTH_META[d].label}
                            </span>
                          </div>
                          <div className={styles.depthDesc}>{DEPTH_META[d].desc}</div>
                          <div className={styles.depthStats}>
                            <span className={styles.depthStat}>
                              <b>{d === 'focused' ? 1 : d === 'connected' ? '~' + Math.min(5, twin?.types?.length || 0) : '~' + Math.min(12, twin?.types?.length || 0)}</b> types
                            </span>
                            <span className={styles.depthStat}>
                              <b>{DEPTH_META[d].rings}</b> hop{DEPTH_META[d].rings !== 1 ? 's' : ''}
                            </span>
                          </div>
                        </motion.div>
                      ))}

                      {/* Purpose */}
                      <div className={styles.purposeWrap}>
                        <div className={styles.purposeLabel}>Purpose (optional)</div>
                        <input
                          className={styles.purposeInput}
                          placeholder="e.g., Monitor order health, Automate invoicing..."
                          value={purpose}
                          onChange={(e) => setPurpose(e.target.value)}
                        />
                      </div>
                    </div>
                  </motion.div>
                )}

                {/* ═══════ STEP 3: PROJECTION PREVIEW ═══════ */}
                {step === 3 && projection && (
                  <motion.div
                    initial={{ opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    {/* Aggregate metrics */}
                    <div className={styles.projMetrics}>
                      <div className={styles.projMetric}>
                        <span className={styles.projMetricValue}>{projection.metrics.totalTypes}</span>
                        <span className={styles.projMetricLabel}>Types</span>
                      </div>
                      <div className={styles.projMetric}>
                        <span className={styles.projMetricValue}>{formatNum(projection.metrics.totalObjects)}</span>
                        <span className={styles.projMetricLabel}>Objects</span>
                      </div>
                      <div className={styles.projMetric}>
                        <span className={`${styles.projMetricValue} ${
                          projection.metrics.avgHealth > 0.7 ? styles.vitalGood : styles.vitalWarn
                        }`}>
                          {(projection.metrics.avgHealth * 100).toFixed(0)}%
                        </span>
                        <span className={styles.projMetricLabel}>Avg Health</span>
                      </div>
                      <div className={styles.projMetric}>
                        <span className={styles.projMetricValue}>{projection.metrics.totalSegments}</span>
                        <span className={styles.projMetricLabel}>Segments</span>
                      </div>
                    </div>

                    <div className={styles.projectionLayout}>
                      {/* Left: Types */}
                      <div>
                        {/* Focus types */}
                        <div className={styles.projSection}>
                          <div className={styles.projSectionTitle}>
                            Focus
                            <span className={styles.projSectionCount}>{projection.focus.length}</span>
                          </div>
                          <div className={styles.projTypeList}>
                            {projection.focus.map(t => (
                              <div key={t.id} className={styles.projType}>
                                <div className={`${styles.projTypeDot} ${styles.projTypeDotFocus}`} />
                                <span className={styles.projTypeName}>{t.name}</span>
                                <span className={styles.projTypeRole}>{t.flowRole}</span>
                                <span className={`${styles.projTypeHealth} ${
                                  t.healthScore > 0.7 ? styles.vitalGood :
                                  t.healthScore > 0.4 ? styles.vitalWarn : styles.vitalBad
                                }`}>
                                  {(t.healthScore * 100).toFixed(0)}%
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Context types */}
                        {projection.context.length > 0 && (
                          <div className={styles.projSection}>
                            <div className={styles.projSectionTitle}>
                              Context
                              <span className={styles.projSectionCount}>{projection.context.length}</span>
                            </div>
                            <div className={styles.projTypeList}>
                              {projection.context.map(t => (
                                <div key={t.id} className={styles.projType}>
                                  <div className={`${styles.projTypeDot} ${
                                    t.role === 'dependency' ? styles.projTypeDotDep :
                                    t.role === 'community_member' ? styles.projTypeDotCommunity :
                                    styles.projTypeDotSibling
                                  }`} />
                                  <span className={styles.projTypeName}>{t.name}</span>
                                  <span className={styles.projTypeRole}>{t.role}</span>
                                  <span className={`${styles.projTypeHealth} ${
                                    t.healthScore > 0.7 ? styles.vitalGood :
                                    t.healthScore > 0.4 ? styles.vitalWarn : styles.vitalBad
                                  }`}>
                                    {(t.healthScore * 100).toFixed(0)}%
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Right: Segments + Anomalies + Narrative */}
                      <div>
                        {/* Segments */}
                        {projection.segments.length > 0 && (
                          <div className={styles.projSection}>
                            <div className={styles.projSectionTitle}>
                              Segments
                              <span className={styles.projSectionCount}>{projection.segments.length}</span>
                            </div>
                            <div className={styles.chipGrid}>
                              {projection.segments.slice(0, 8).map((s, i) => (
                                <span key={i} className={`${styles.chip} ${styles.chipSegment}`}>
                                  {s.parentTypeName}: {s.name} ({s.percentage.toFixed(0)}%)
                                </span>
                              ))}
                              {projection.segments.length > 8 && (
                                <span className={styles.chip}>+{projection.segments.length - 8} more</span>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Anomalies */}
                        {projection.anomalies.length > 0 && (
                          <div className={styles.projSection}>
                            <div className={styles.projSectionTitle}>
                              Anomalies
                              <span className={styles.projSectionCount}>{projection.anomalies.length}</span>
                            </div>
                            <div className={styles.chipGrid}>
                              {projection.anomalies.slice(0, 5).map((a, i) => (
                                <span key={i} className={`${styles.chip} ${styles.chipAnomaly}`}>
                                  {a.parentTypeName}: {a.anomalyType} ({a.severity})
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Narrative */}
                        {projection.narrative && (
                          <div className={styles.projSection}>
                            <div className={styles.projSectionTitle}>Lens intelligence</div>
                            <div className={styles.narrative}>
                              {projection.narrative.split('\n\n').map((paragraph, i) => (
                                <p key={i} style={{ marginBottom: paragraph.startsWith('[Global') ? '12px' : '8px', opacity: paragraph.startsWith('[Global') ? 0.7 : 1 }}>
                                  {paragraph.startsWith('[Global twin context]') ? (
                                    <><span style={{ fontSize: '9px', textTransform: 'uppercase', letterSpacing: '0.05em', opacity: 0.6 }}>Global context</span><br />{paragraph.replace('[Global twin context] ', '')}</>
                                  ) : paragraph}
                                </p>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </motion.div>
                )}
              </>
            )}
          </div>

          {/* ── FOOTER ── */}
          <div className={styles.footer}>
            <div className={styles.footerHint}>
              {step === 1 && selectedTypeId && (
                <span>Selected: {selectedType?.name}</span>
              )}
              {step === 2 && (
                <span>{DEPTH_META[depth].icon} {DEPTH_META[depth].label} depth → {selectedType?.name}</span>
              )}
              {step === 3 && projection && (
                <span>{projection.metrics.totalTypes} types · {formatNum(projection.metrics.totalObjects)} objects</span>
              )}
            </div>
            <div className={styles.footerActions}>
              {step > 1 && (
                <button className={styles.btnSecondary} onClick={() => setStep((step - 1) as Step)}>
                  Back
                </button>
              )}
              {step === 1 && (
                <button className={styles.btnSecondary} onClick={onClose}>
                  Skip
                </button>
              )}
              {step === 1 && (
                <button
                  className={styles.btnPrimary}
                  disabled={!selectedTypeId}
                  onClick={() => setStep(2)}
                >
                  Configure lens
                </button>
              )}
              {step === 2 && (
                <button
                  className={styles.btnPrimary}
                  disabled={isProjecting}
                  onClick={handleProject}
                >
                  {isProjecting ? (
                    <><div className={styles.spinner} style={{ width: 14, height: 14, borderWidth: 2 }} /> Projecting...</>
                  ) : (
                    <>Project lens</>
                  )}
                </button>
              )}
              {step === 3 && (
                <button className={styles.btnPrimary} onClick={handleActivate}>
                  Activate lens
                  <span className={styles.btnPrimaryCount}>{projection?.metrics.totalTypes}</span>
                </button>
              )}
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

// ============================================================================
// HELPERS
// ============================================================================

function formatNum(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
  return n.toLocaleString();
}