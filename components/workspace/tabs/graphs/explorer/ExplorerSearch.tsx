// components/workspace/tabs/graphs/explorer/ExplorerSearch.tsx
// ═══════════════════════════════════════════════════════════════════
// Faceted search for Graph Explorer — Neo4j Bloom-style patterns.
//
// Unlimited chaining with per-node filters:
//   Animal [weight:>50] — (any) → Diet [isCarnivore:true] — EATS → Food
//
// Modes:
//   Simple:  Label → Property → Value  (single-node search)
//   Pattern: Label [filter?] [→ Rel → Label [filter?]]* → Execute
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { compileCypher } from '@/lib/graphs/cypher-compiler';
import styles from './explorerSearch.module.css';

// ── Types ───────────────────────────────────────────────────────

export interface SearchResult {
  id: string;
  label: string;
  datasetId: string;
  properties: Record<string, unknown>;
  display: string;
}

export interface PatternResult {
  nodes: SearchResult[];
  edges: Array<{ id: string; label: string; sourceId: string; targetId: string }>;
}

export interface SchemaLabel {
  label: string;
  datasetId: string;
  idColumns: string[];
  properties: Array<{
    name: string;
    column: string;
    dataType: string;
    isId: boolean;
    isNullable?: boolean;
    isIndexed?: boolean;
  }>;
  color: string;
}

export interface SchemaEdgeLabel {
  label: string;
  sourceLabel: string;
  targetLabel: string;
  cardinality: string;
  datasetId?: string | null;
  fromColumn?: string | null;
  toColumn?: string | null;
}

// ── Chip types ──────────────────────────────────────────────────

interface NodeFilter { column: string; propName: string; value: string; dataType?: string; operator?: string }
interface ChipNode { kind: 'node'; label: SchemaLabel; filter?: NodeFilter }
interface ChipRel  { kind: 'rel';  label: string | null }
interface ChipPath { kind: 'path'; minDepth: number; maxDepth: number }
type Chip = ChipNode | ChipRel | ChipPath;

const DEPTH_OPTIONS = [
  { min: 1, max: 2, label: '1..2 hops' },
  { min: 1, max: 3, label: '1..3 hops' },
  { min: 1, max: 4, label: '1..4 hops' },
  { min: 1, max: 5, label: '1..5 hops' },
  { min: 2, max: 3, label: '2..3 hops' },
  { min: 2, max: 4, label: '2..4 hops' },
  { min: 3, max: 5, label: '3..5 hops' },
];

type Step =
  | 'labels'       // Pick a node label
  | 'afterNode'    // Pick property (filter) or relationship (chain)
  | 'relTarget'    // Pick target label after relationship
  | 'pathTarget'   // Pick target label for variable-length path
  | 'pathDepth'    // Pick depth range
  | 'value';       // Enter filter value for current node

// Operator options per data type
interface OpOption { value: string; label: string }

function getOperatorsForType(dataType: string): OpOption[] {
  const dt = dataType.toLowerCase();
  if (['number', 'integer', 'float', 'decimal'].includes(dt)) {
    return [
      { value: 'eq', label: '=' }, { value: 'neq', label: '≠' },
      { value: 'gt', label: '>' }, { value: 'lt', label: '<' },
      { value: 'gte', label: '≥' }, { value: 'lte', label: '≤' },
      { value: 'between', label: 'between' },
      { value: 'null', label: 'is null' }, { value: 'not_null', label: 'not null' },
    ];
  }
  if (['boolean'].includes(dt)) {
    return [
      { value: 'eq', label: '=' }, { value: 'neq', label: '≠' },
    ];
  }
  if (['date', 'datetime', 'timestamp'].includes(dt)) {
    return [
      { value: 'eq', label: '=' }, { value: 'gt', label: 'after' }, { value: 'lt', label: 'before' },
      { value: 'gte', label: '≥' }, { value: 'lte', label: '≤' },
      { value: 'between', label: 'between' },
      { value: 'null', label: 'is null' }, { value: 'not_null', label: 'not null' },
    ];
  }
  // Default: string
  return [
    { value: 'contains', label: 'contains' }, { value: 'eq', label: '=' }, { value: 'neq', label: '≠' },
    { value: 'in', label: 'in' },
    { value: 'null', label: 'is null' }, { value: 'not_null', label: 'not null' },
    { value: 'regex', label: 'regex' },
  ];
}

// Human-readable step label — shown as a visual badge in the input bar
const STEP_LABELS: Record<Step, string> = {
  labels:     'Node',
  afterNode:  'Filter / Connect',
  relTarget:  'Target',
  pathTarget: 'Destination',
  pathDepth:  'Depth',
  value:      'Value',
};

interface Props {
  labels: SchemaLabel[];
  edgeLabels: SchemaEdgeLabel[];
  userId: string;
  onSelect: (node: SearchResult) => void;
  onPatternResult: (result: PatternResult) => void;
}

// ── Component ───────────────────────────────────────────────────

export default function ExplorerSearch({ labels, edgeLabels, userId, onSelect, onPatternResult }: Props) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('labels');
  const [chips, setChips] = useState<Chip[]>([]);
  const [pendingRel, setPendingRel] = useState<string | null | undefined>(undefined);

  // Temporary state while building a filter on the current node
  const [filterProp, setFilterProp] = useState<{ name: string; column: string; dataType: string } | null>(null);
  const [filterOp, setFilterOp] = useState<string>('contains');
  const [filterValue, setFilterValue] = useState('');
  const [filterValue2, setFilterValue2] = useState(''); // for 'between' operator

  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [noResults, setNoResults] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [distinctValues, setDistinctValues] = useState<Array<{ value: string; count: number }>>([]);
  const [valuesLoading, setValuesLoading] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    if (barRef.current) barRef.current.scrollLeft = barRef.current.scrollWidth;
  }, [chips]);

  // ── Derived ────────────────────────────────────────────────────

  const lastNodeChip = useMemo(() => {
    for (let i = chips.length - 1; i >= 0; i--) {
      if (chips[i].kind === 'node') return chips[i] as ChipNode;
    }
    return null;
  }, [chips]);

  const nodeChips = useMemo(() => chips.filter((c) => c.kind === 'node') as ChipNode[], [chips]);

  const availableRels = useMemo(() => {
    if (!lastNodeChip) return [];
    const lbl = lastNodeChip.label.label;
    return edgeLabels.filter((el) => el.sourceLabel === lbl || el.targetLabel === lbl);
  }, [lastNodeChip, edgeLabels]);

  const targetLabels = useMemo(() => {
    if (pendingRel === undefined || !lastNodeChip) return [];
    if (pendingRel === null) return labels;
    const lbl = lastNodeChip.label.label;
    const targets = new Set<string>();
    for (const el of edgeLabels) {
      if (el.label !== pendingRel) continue;
      if (el.sourceLabel === lbl) targets.add(el.targetLabel);
      if (el.targetLabel === lbl) targets.add(el.sourceLabel);
    }
    return labels.filter((l) => targets.has(l.label));
  }, [pendingRel, lastNodeChip, edgeLabels, labels]);

  const q = filterText.toLowerCase().trim();
  const filteredLabels = useMemo(() => q ? labels.filter((l) => l.label.toLowerCase().includes(q)) : labels, [labels, q]);
  const filteredRels = useMemo(() => q ? availableRels.filter((r) => r.label.toLowerCase().includes(q)) : availableRels, [availableRels, q]);
  const filteredTargets = useMemo(() => q ? targetLabels.filter((l) => l.label.toLowerCase().includes(q)) : targetLabels, [targetLabels, q]);
  const filteredProps = useMemo(() => {
    if (!lastNodeChip) return [];
    // Hide property already used as filter on this node
    const used = lastNodeChip.filter?.column;
    const props = lastNodeChip.label.properties.filter((p) => p.column !== used);
    return q ? props.filter((p) => p.name.toLowerCase().includes(q)) : props;
  }, [lastNodeChip, q]);

  const hasPath = chips.some((c) => c.kind === 'path');
  const canExecute =
    (nodeChips.length >= 2) ||
    (nodeChips.length === 1 && nodeChips[0].filter != null) ||
    (hasPath && nodeChips.length >= 1);

  // ── Reset ──────────────────────────────────────────────────────

  const reset = useCallback(() => {
    setStep('labels');
    setChips([]);
    setPendingRel(undefined);
    setFilterProp(null);
    setFilterOp('contains');
    setFilterValue('');
    setFilterValue2('');
    setResults([]);
    setNoResults(false);
    setFilterText('');
    setDistinctValues([]);
  }, []);

  // ── Actions ────────────────────────────────────────────────────

  const handlePickLabel = useCallback((label: SchemaLabel) => {
    setChips((prev) => [...prev, { kind: 'node', label }]);
    setPendingRel(undefined);
    setFilterProp(null);
    setFilterValue('');
    setNoResults(false);
    setFilterText('');
    setStep('afterNode');
    setTimeout(() => inputRef.current?.focus(), 50);
  }, []);

  const handlePickRel = useCallback((relLabel: string | null) => {
    setChips((prev) => [...prev, { kind: 'rel', label: relLabel }]);
    setPendingRel(relLabel);
    setFilterText('');
    setStep('relTarget');
    setTimeout(() => inputRef.current?.focus(), 50);
  }, []);

  const handlePickTarget = useCallback((label: SchemaLabel) => {
    setChips((prev) => [...prev, { kind: 'node', label }]);
    setPendingRel(undefined);
    setFilterText('');
    setStep('afterNode');
    setTimeout(() => inputRef.current?.focus(), 50);
  }, []);

  // ── Path to... ─────────────────────────────────────────────────
  const handleStartPath = useCallback(() => {
    setFilterText('');
    setStep('pathTarget');
  }, []);

  const handlePickPathTarget = useCallback((label: SchemaLabel) => {
    // Temporarily store target as a node chip — will be finalized after depth pick
    setChips((prev) => [...prev, { kind: 'path', minDepth: 1, maxDepth: 3 }, { kind: 'node', label }]);
    setFilterText('');
    setStep('pathDepth');
  }, []);

  const handlePickDepth = useCallback((min: number, max: number) => {
    setChips((prev) => {
      const next = [...prev];
      // Find the path chip and update its depth
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i].kind === 'path') {
          next[i] = { kind: 'path', minDepth: min, maxDepth: max };
          break;
        }
      }
      return next;
    });
    setFilterText('');
    setStep('afterNode');
    setTimeout(() => inputRef.current?.focus(), 50);
  }, []);

  // Pick a property → go straight to value step
  const handlePickProp = useCallback((prop: { name: string; column: string; dataType: string }) => {
    setFilterProp(prop);
    setFilterValue('');
    setFilterValue2('');
    setFilterText('');
    // Default operator based on dataType
    const dt = prop.dataType.toLowerCase();
    if (['number', 'integer', 'float', 'decimal'].includes(dt)) setFilterOp('eq');
    else if (['boolean'].includes(dt)) setFilterOp('eq');
    else if (['date', 'datetime', 'timestamp'].includes(dt)) setFilterOp('eq');
    else setFilterOp('contains');
    setStep('value');
    setTimeout(() => inputRef.current?.focus(), 50);

    if (!lastNodeChip) return;
    setValuesLoading(true);
    fetch(`/api/graphs/explorer/values?datasetId=${encodeURIComponent(lastNodeChip.label.datasetId)}&column=${encodeURIComponent(prop.column)}&limit=30`)
      .then((r) => r.json())
      .then((data: { values?: Array<{ value: string; count: number }> }) => setDistinctValues(data.values ?? []))
      .catch(() => setDistinctValues([]))
      .finally(() => setValuesLoading(false));
  }, [lastNodeChip]);

  // Confirm filter value
  const confirmFilter = useCallback(() => {
    if (!filterProp) return;
    // null/not_null don't need a value
    const needsNoValue = filterOp === 'null' || filterOp === 'not_null';
    if (!needsNoValue && !filterValue.trim()) return;

    let finalValue = filterValue.trim();
    if (filterOp === 'between') finalValue = `${filterValue.trim()},${filterValue2.trim()}`;

    const filter: NodeFilter = {
      column: filterProp.column,
      propName: filterProp.name,
      value: needsNoValue ? '' : finalValue,
      dataType: filterProp.dataType,
      operator: filterOp,
    };
    setChips((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i].kind === 'node') {
          next[i] = { ...next[i], filter } as ChipNode;
          break;
        }
      }
      return next;
    });
    setFilterProp(null);
    setFilterOp('contains');
    setFilterValue('');
    setFilterValue2('');
    setDistinctValues([]);
    setNoResults(false);
    setStep('afterNode');
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [filterProp, filterOp, filterValue, filterValue2]);

  // ── Execute ────────────────────────────────────────────────────

  const executeSearch = useCallback(async () => {
    if (nodeChips.length === 0) return;
    setLoading(true);
    setNoResults(false);
    try {
      // Serialize chips with full schema metadata for server-side routing
      const queryChips = chips.map((c) => {
        if (c.kind === 'node') return {
          kind: 'node' as const,
          label: c.label.label,
          datasetId: c.label.datasetId,
          idColumns: c.label.idColumns,
          properties: c.label.properties,
          filter: c.filter,
        };
        if (c.kind === 'path') return { kind: 'path' as const, minDepth: c.minDepth, maxDepth: c.maxDepth };
        return { kind: 'rel' as const, label: c.label };
      });

      const queryEdges = edgeLabels.map((el) => ({
        label: el.label,
        sourceLabel: el.sourceLabel,
        targetLabel: el.targetLabel,
        datasetId: el.datasetId ?? null,
        fromColumn: el.fromColumn ?? null,
        toColumn: el.toColumn ?? null,
      }));

      const res = await fetch('/api/graphs/explorer/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, chips: queryChips, edgeLabels: queryEdges, limit: 30 }),
      });
      const data = await res.json();

      if (data.error) {
        // Fallback: compile to Cypher → KuZu direct
        const compilerChips = chips.map((c) => {
          if (c.kind === 'node') return { kind: 'node' as const, label: c.label.label, filter: c.filter };
          if (c.kind === 'path') return { kind: 'path' as const, minDepth: c.minDepth, maxDepth: c.maxDepth };
          return { kind: 'rel' as const, label: c.label };
        });
        const cypher = compileCypher(compilerChips, 30);

        if (cypher) {
          const cypherRes = await fetch('/api/graphs/explorer/cypher', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, cypher }),
          });
          const cypherData = await cypherRes.json();

          if (!cypherData.error && (cypherData.nodes?.length > 0)) {
            const nodes: SearchResult[] = cypherData.nodes.map((n: any) => ({
              id: n.id, label: n.label, datasetId: '', properties: n.properties ?? {}, display: n.display ?? n.id,
            }));
            onPatternResult({ nodes, edges: cypherData.edges ?? [] });
            reset(); setOpen(false);
            return;
          }
        }

        // Final fallback: legacy search for single-node
        if (nodeChips.length === 1) {
          const label = nodeChips[0].label;
          const f = nodeChips[0].filter;
          const params = new URLSearchParams({
            datasetId: label.datasetId, label: label.label,
            idColumns: JSON.stringify(label.idColumns), properties: JSON.stringify(label.properties),
            limit: '20',
          });
          if (f) { params.set('column', f.column); params.set('value', f.value); }
          const fallbackRes = await fetch(`/api/graphs/explorer/search?${params}`);
          const fallbackData = await fallbackRes.json();
          const found: SearchResult[] = fallbackData.results ?? [];
          if (found.length > 0) {
            for (const r of found) onSelect(r);
            reset(); setOpen(false);
            return;
          }
        }

        setNoResults(true); setOpen(true);
        return;
      }

      const nodes: SearchResult[] = (data.nodes ?? []).map((n: any) => ({
        id: n.id,
        label: n.label,
        datasetId: n.datasetId ?? '',
        properties: n.properties ?? {},
        display: n.display ?? n.id,
      }));

      if (nodes.length > 0) {
        onPatternResult({ nodes, edges: data.edges ?? [] });
        reset(); setOpen(false);
      } else {
        setNoResults(true); setOpen(true);
      }
    } catch {
      setNoResults(true); setOpen(true);
    } finally {
      setLoading(false);
    }
  }, [nodeChips, chips, edgeLabels, userId, onSelect, onPatternResult, reset]);

  // ── Keyboard ───────────────────────────────────────────────────

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      if (step === 'value') {
        // Always confirm the filter — never accidentally execute from here
        if (filterProp && filterValue.trim()) confirmFilter();
      } else if (canExecute) {
        executeSearch();
      }
      return;
    }
    if (e.key === 'Escape') { reset(); setOpen(false); return; }
    if (e.key === 'Backspace') {
      const inputVal = step === 'value' ? filterValue : filterText;
      if (inputVal) return;
      if (step === 'value') {
        setFilterProp(null); setFilterValue(''); setDistinctValues([]);
        setStep('afterNode');
      } else if (step === 'afterNode') {
        // If last node has a filter, remove the filter first
        const last = chips[chips.length - 1];
        if (last?.kind === 'node' && (last as ChipNode).filter) {
          setChips((prev) => {
            const next = [...prev];
            const idx = next.length - 1;
            next[idx] = { kind: 'node', label: (next[idx] as ChipNode).label };
            return next;
          });
          return;
        }
        // Otherwise remove last chip
        setChips((prev) => prev.slice(0, -1));
        setPendingRel(undefined);
        setFilterText('');
        if (chips.length <= 1) setStep('labels');
        else {
          const prev = chips[chips.length - 2];
          setStep(prev?.kind === 'rel' ? 'relTarget' : 'afterNode');
        }
      } else if (step === 'relTarget') {
        setChips((prev) => prev.slice(0, -1));
        setPendingRel(undefined);
        setFilterText('');
        setStep('afterNode');
      }
    }
  }, [executeSearch, confirmFilter, reset, filterValue, filterText, step, chips, filterProp]);

  const handleSelectResult = useCallback((r: SearchResult) => {
    onSelect(r); reset(); setOpen(false);
  }, [onSelect, reset]);

  // ── Render chips ───────────────────────────────────────────────

  const renderChips = () => chips.map((chip, i) => {
    if (chip.kind === 'node') {
      const nc = chip as ChipNode;
      return (
        <span key={i} className={styles.chip} style={{ backgroundColor: nc.label.color }}>
          {nc.label.label}
          {nc.filter && (
            <span className={styles.chipFilter}>
              {nc.filter.propName}{nc.filter.operator ? ` ${nc.filter.operator}` : ':'} {nc.filter.value}
            </span>
          )}
        </span>
      );
    }
    if (chip.kind === 'path') {
      return (
        <React.Fragment key={i}>
          <span className={styles.chipConnector}>—</span>
          <span className={`${styles.chip} ${styles.chipPath}`}>
            *{chip.minDepth}..{chip.maxDepth}
          </span>
          <span className={styles.chipConnector}>→</span>
        </React.Fragment>
      );
    }
    return (
      <React.Fragment key={i}>
        <span className={styles.chipConnector}>—</span>
        <span className={`${styles.chip} ${styles.chipRel}`}>
          {chip.label ?? '(any)'}
        </span>
        <span className={styles.chipConnector}>→</span>
      </React.Fragment>
    );
  });

  // ── Render ─────────────────────────────────────────────────────

  return (
    <div ref={wrapRef} className={styles.wrap}>
      <div ref={barRef} className={styles.inputBar} onClick={() => setOpen(true)}>
        <svg className={styles.icon} width="15" height="15" viewBox="0 0 16 16" fill="none"
          stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="6.5" cy="6.5" r="5" />
          <path d="M14 14l-3.5-3.5" />
        </svg>

        {renderChips()}

        {/* Visual step badge — shows what the input is expecting */}
        {chips.length > 0 && (
          <span className={styles.stepBadge}>{STEP_LABELS[step]}</span>
        )}

        {/* Active filter prop + operator chip (while typing value) */}
        {filterProp && step === 'value' && (
          <span className={styles.chipProp}>{filterProp.name} {filterOp}:</span>
        )}

        <input
          ref={inputRef}
          className={styles.input}
          type="text"
          placeholder={
            step === 'labels' ? 'Search nodes or start building a pattern…'
              : step === 'afterNode' ? 'Filter by property or chain a relationship…'
              : step === 'relTarget' ? 'Pick a target node label…'
              : step === 'pathTarget' ? 'Pick destination label…'
              : step === 'pathDepth' ? 'Choose traversal depth…'
              : 'Type value then Enter to confirm'
          }
          value={step === 'value' ? filterValue : filterText}
          onChange={(e) => {
            if (step === 'value') setFilterValue(e.target.value);
            else setFilterText(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          onFocus={() => setOpen(true)}
        />

        {loading && <span className={styles.spinner} />}

        {chips.length > 0 && (
          <button type="button" className={styles.clearBtn} onClick={() => { reset(); setOpen(false); }}>
            <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M2 2l10 10M12 2L2 12" />
            </svg>
          </button>
        )}

        <button
          type="button"
          className={styles.playBtn}
          disabled={chips.length === 0}
          onClick={executeSearch}
          title="Run search"
        >
          {loading ? (
            <span className={styles.spinner} style={{ borderTopColor: '#fff' }} />
          ) : (
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
              <path d="M4 2.5v11l9-5.5L4 2.5z" />
            </svg>
          )}
        </button>
      </div>

      {/* ── Dropdown ── */}
      {open && (
        <div className={styles.dropdown}>
          {noResults && (
            <div className={styles.noResultsBanner}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0 }}>
                <circle cx="8" cy="8" r="7" stroke="#e8a848" strokeWidth="1.5" />
                <path d="M8 4.5v4" stroke="#e8a848" strokeWidth="1.5" strokeLinecap="round" />
                <circle cx="8" cy="11.5" r="0.75" fill="#e8a848" />
              </svg>
              Sorry, we couldn&apos;t find any results.
            </div>
          )}

          {/* Labels (initial or target) */}
          {(step === 'labels' || step === 'relTarget') && (
            <>
              <div className={styles.dropdownHeader}>
                {step === 'relTarget' ? 'Target node' : 'Nodes'}
              </div>
              {(step === 'relTarget' ? filteredTargets : filteredLabels).map((l) => (
                <button key={l.label} type="button" className={styles.labelItem}
                  onClick={() => step === 'relTarget' ? handlePickTarget(l) : handlePickLabel(l)}>
                  <span className={styles.labelDot} style={{ backgroundColor: l.color }} />
                  <span className={styles.labelName}>{l.label}</span>
                </button>
              ))}
              {(step === 'relTarget' ? filteredTargets : filteredLabels).length === 0 && (
                <div className={styles.noResults}>No labels match</div>
              )}
            </>
          )}

          {/* After node: properties + relationships */}
          {step === 'afterNode' && lastNodeChip && (
            <>
              <div className={styles.dropdownHeader}>
                <span className={styles.chip} style={{ backgroundColor: lastNodeChip.label.color }}>
                  {lastNodeChip.label.label}
                </span>
                Properties
              </div>
              {filteredProps.map((p) => (
                <button key={p.name} type="button" className={styles.propItem} onClick={() => handlePickProp(p)}>
                  <span className={styles.propName}>{p.name}</span>
                  <span className={styles.propType}>{p.dataType}</span>
                </button>
              ))}
              {filteredProps.length === 0 && <div className={styles.noResults}>No properties match</div>}

              {(availableRels.length > 0 || !q) && (
                <>
                  <div className={styles.dropdownHeader}>Relationships</div>
                  {(!q || '(any)'.includes(q)) && (
                    <button type="button" className={styles.labelItem} onClick={() => handlePickRel(null)}>
                      <span className={styles.relLine} />
                      <span className={styles.labelName} style={{ fontStyle: 'italic', opacity: 0.7 }}>(any)</span>
                    </button>
                  )}
                  {filteredRels.map((r) => {
                    const other = r.sourceLabel === lastNodeChip.label.label ? r.targetLabel : r.sourceLabel;
                    const otherDef = labels.find((l) => l.label === other);
                    return (
                      <button key={`${r.label}::${r.sourceLabel}::${r.targetLabel}`} type="button" className={styles.labelItem}
                        onClick={() => handlePickRel(r.label)}>
                        <span className={styles.relLine} />
                        <span className={styles.labelName}>{r.label}</span>
                        <span className={styles.relTarget}>
                          → {other}
                          {otherDef && <span className={styles.labelDot} style={{ backgroundColor: otherDef.color, marginLeft: 4 }} />}
                        </span>
                      </button>
                    );
                  })}
                </>
              )}

              {/* Path to... */}
              <div className={styles.dropdownHeader}>Traverse</div>
              <button type="button" className={styles.labelItem} onClick={handleStartPath}>
                <span className={styles.pathIcon}>*</span>
                <span className={styles.labelName}>Path to…</span>
                <span className={styles.relTarget}>variable-length</span>
              </button>
            </>
          )}

          {/* Path target — pick destination label */}
          {step === 'pathTarget' && (
            <>
              <div className={styles.dropdownHeader}>Path destination</div>
              {filteredLabels.map((l) => (
                <button key={l.label} type="button" className={styles.labelItem}
                  onClick={() => handlePickPathTarget(l)}>
                  <span className={styles.labelDot} style={{ backgroundColor: l.color }} />
                  <span className={styles.labelName}>{l.label}</span>
                </button>
              ))}
              {filteredLabels.length === 0 && <div className={styles.noResults}>No labels match</div>}
            </>
          )}

          {/* Path depth — pick range */}
          {step === 'pathDepth' && (
            <>
              <div className={styles.dropdownHeader}>Max traversal depth</div>
              {DEPTH_OPTIONS.map((d) => (
                <button key={`${d.min}-${d.max}`} type="button" className={styles.propItem}
                  onClick={() => handlePickDepth(d.min, d.max)}>
                  <span className={styles.pathIcon}>*{d.min}..{d.max}</span>
                  <span className={styles.propName}>{d.label}</span>
                </button>
              ))}
            </>
          )}

          {/* Value step — operator selector + distinct values + type hint */}
          {step === 'value' && (
            <>
              {/* Operator selector */}
              {filterProp && (
                <>
                  <div className={styles.dropdownHeader}>Operator</div>
                  <div className={styles.operatorRow}>
                    {getOperatorsForType(filterProp.dataType).map(op => (
                      <button
                        key={op.value}
                        type="button"
                        className={`${styles.operatorBtn} ${filterOp === op.value ? styles.operatorBtnActive : ''}`}
                        onClick={() => {
                          setFilterOp(op.value);
                          // Auto-confirm for null/not_null
                          if (op.value === 'null' || op.value === 'not_null') {
                            const filter: NodeFilter = {
                              column: filterProp.column, propName: filterProp.name,
                              value: '', dataType: filterProp.dataType, operator: op.value,
                            };
                            setChips(prev => {
                              const next = [...prev];
                              for (let i = next.length - 1; i >= 0; i--) {
                                if (next[i].kind === 'node') { next[i] = { ...next[i], filter } as ChipNode; break; }
                              }
                              return next;
                            });
                            setFilterProp(null); setFilterOp('contains');
                            setFilterValue(''); setFilterValue2('');
                            setDistinctValues([]); setNoResults(false);
                            setStep('afterNode');
                            setTimeout(() => inputRef.current?.focus(), 50);
                          }
                        }}
                      >
                        {op.label}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {/* Between: second value hint */}
              {filterOp === 'between' && (
                <div className={styles.betweenRow}>
                  <input
                    className={styles.betweenInput}
                    type="text"
                    placeholder="Min value"
                    value={filterValue}
                    onChange={e => setFilterValue(e.target.value)}
                  />
                  <span className={styles.betweenSep}>to</span>
                  <input
                    className={styles.betweenInput}
                    type="text"
                    placeholder="Max value"
                    value={filterValue2}
                    onChange={e => setFilterValue2(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); confirmFilter(); } }}
                  />
                  <button type="button" className={styles.operatorBtn} onClick={confirmFilter}>Apply</button>
                </div>
              )}

              {filterOp !== 'null' && filterOp !== 'not_null' && filterOp !== 'between' && (
                <>
                  {valuesLoading ? (
                    <div className={styles.noResults}>Loading values…</div>
                  ) : distinctValues.length > 0 ? (
                    <>
                      <div className={styles.dropdownHeader}>Values</div>
                      {distinctValues
                        .filter((dv) => !filterValue.trim() || dv.value.toLowerCase().includes(filterValue.toLowerCase()))
                        .map((dv) => (
                          <button key={dv.value} type="button" className={styles.valueItem}
                            onClick={() => {
                              if (filterProp) {
                                const filter: NodeFilter = {
                                  column: filterProp.column, propName: filterProp.name,
                                  value: dv.value, dataType: filterProp.dataType, operator: filterOp,
                                };
                                setChips((prev) => {
                                  const next = [...prev];
                                  for (let i = next.length - 1; i >= 0; i--) {
                                    if (next[i].kind === 'node') {
                                      next[i] = { ...next[i], filter } as ChipNode;
                                      break;
                                    }
                                  }
                                  return next;
                                });
                                setFilterProp(null); setFilterOp('contains');
                                setFilterValue(''); setFilterValue2('');
                                setDistinctValues([]); setNoResults(false);
                                setStep('afterNode');
                                setTimeout(() => inputRef.current?.focus(), 50);
                              }
                            }}>
                            <span className={styles.valueName}>{dv.value}</span>
                            <span className={styles.valueCount}>{dv.count}</span>
                          </button>
                        ))}
                    </>
                  ) : (
                    <div className={styles.noResults}>
                      {filterOp === 'in' ? 'Type comma-separated values, then Enter' : 'Type a value and press Enter'}
                    </div>
                  )}
                </>
              )}

              {/* Results for simple single-node search */}
              {results.length > 0 && (
                <>
                  <div className={styles.dropdownHeader}>Results · {results.length}</div>
                  {results.map((r) => (
                    <button key={r.id} type="button" className={styles.resultItem} onClick={() => handleSelectResult(r)}>
                      <span className={styles.labelDot} style={{ backgroundColor: lastNodeChip?.label.color }} />
                      <span className={styles.resultDisplay}>{r.display}</span>
                    </button>
                  ))}
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
