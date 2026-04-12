// components/workspace/tabs/graphs/explorer/ExplorerSearch.tsx
// ═══════════════════════════════════════════════════════════════════
// Faceted search for Graph Explorer.
//
// Flow: click → pick label → pick property → type value → search.
// Mirrors the Neo4j Bloom search UX: label badges with colours,
// property drill-down, operator selection.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styles from './explorerSearch.module.css';

// ── Types ───────────────────────────────────────────────────────

export interface SearchResult {
  id: string;
  label: string;
  datasetId: string;
  properties: Record<string, unknown>;
  display: string;
}

export interface SchemaLabel {
  label: string;
  datasetId: string;
  idColumns: string[];
  properties: Array<{ name: string; column: string; dataType: string; isId: boolean }>;
  color: string;
}

type Step = 'labels' | 'properties' | 'value';

interface Props {
  /** Available labels with their properties and colours */
  labels: SchemaLabel[];
  onSelect: (node: SearchResult) => void;
}

// ── Component ───────────────────────────────────────────────────

export default function ExplorerSearch({ labels, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('labels');
  const [pickedLabel, setPickedLabel] = useState<SchemaLabel | null>(null);
  const [pickedProp, setPickedProp] = useState<{ name: string; column: string; dataType: string } | null>(null);
  const [value, setValue] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [filterText, setFilterText] = useState('');

  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // ── Reset flow ──────────────────────────────────────────────
  const reset = useCallback(() => {
    setStep('labels');
    setPickedLabel(null);
    setPickedProp(null);
    setValue('');
    setResults([]);
    setFilterText('');
  }, []);

  // ── Pick a label ────────────────────────────────────────────
  const handlePickLabel = useCallback((label: SchemaLabel) => {
    setPickedLabel(label);
    setPickedProp(null);
    setValue('');
    setResults([]);
    setFilterText('');
    setStep('properties');
  }, []);

  // Distinct values for the selected property
  const [distinctValues, setDistinctValues] = useState<Array<{ value: string; count: number }>>([]);
  const [valuesLoading, setValuesLoading] = useState(false);

  // ── Pick a property ─────────────────────────────────────────
  const handlePickProp = useCallback((prop: { name: string; column: string; dataType: string }) => {
    setPickedProp(prop);
    setValue('');
    setResults([]);
    setFilterText('');
    setStep('value');
    setTimeout(() => inputRef.current?.focus(), 50);

    // Load distinct values for this column
    if (!pickedLabel) return;
    setValuesLoading(true);
    fetch(
      `/api/graphs/explorer/values?datasetId=${encodeURIComponent(pickedLabel.datasetId)}&column=${encodeURIComponent(prop.column)}&limit=30`,
    )
      .then((r) => r.json())
      .then((data: { values?: Array<{ value: string; count: number }> }) => {
        setDistinctValues(data.values ?? []);
      })
      .catch(() => setDistinctValues([]))
      .finally(() => setValuesLoading(false));
  }, [pickedLabel]);

  // ── Pick a value from distinct list → just set the value ─────
  const handlePickValue = useCallback(
    (val: string) => {
      setValue(val);
    },
    [],
  );

  // ── Execute search → add ALL results to canvas ──────────────
  const executeSearch = useCallback(async () => {
    if (!pickedLabel || !pickedProp || !value.trim()) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        datasetId: pickedLabel.datasetId,
        column: pickedProp.column,
        value: value.trim(),
        label: pickedLabel.label,
        idColumns: JSON.stringify(pickedLabel.idColumns),
        properties: JSON.stringify(pickedLabel.properties),
        limit: '20',
      });
      const res = await fetch(`/api/graphs/explorer/search?${params}`);
      const data = await res.json();
      const found: SearchResult[] = data.results ?? [];
      setResults(found);

      // Push all results to canvas
      for (const r of found) onSelect(r);

      if (found.length > 0) {
        reset();
        setOpen(false);
      }
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, [pickedLabel, pickedProp, value, onSelect, reset]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') executeSearch();
      if (e.key === 'Escape') { reset(); setOpen(false); }
      if (e.key === 'Backspace') {
        const inputVal = step === 'value' ? value : filterText;
        if (inputVal) return; // let browser handle normal delete
        // Empty input — go back one step
        if (step === 'value') {
          setPickedProp(null);
          setResults([]);
          setDistinctValues([]);
          setStep('properties');
        } else if (step === 'properties') {
          setPickedLabel(null);
          setStep('labels');
        }
      }
    },
    [executeSearch, reset, value, filterText, step],
  );

  // ── Select a result ─────────────────────────────────────────
  const handleSelectResult = useCallback(
    (r: SearchResult) => {
      onSelect(r);
      reset();
      setOpen(false);
    },
    [onSelect, reset],
  );

  // ── Filtered labels/properties ──────────────────────────────
  const filteredLabels = useMemo(() => {
    if (!filterText.trim()) return labels;
    const q = filterText.toLowerCase();
    return labels.filter((l) => l.label.toLowerCase().includes(q));
  }, [labels, filterText]);

  const filteredProps = useMemo(() => {
    if (!pickedLabel) return [];
    if (!filterText.trim()) return pickedLabel.properties;
    const q = filterText.toLowerCase();
    return pickedLabel.properties.filter((p) => p.name.toLowerCase().includes(q));
  }, [pickedLabel, filterText]);

  const canExecute = step === 'value' && pickedLabel && pickedProp && value.trim().length > 0;

  return (
    <div ref={wrapRef} className={styles.wrap}>
      {/* ── Input bar ── */}
      <div className={styles.inputBar} onClick={() => setOpen(true)}>
        <svg className={styles.icon} width="15" height="15" viewBox="0 0 16 16" fill="none"
          stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="6.5" cy="6.5" r="5" />
          <path d="M14 14l-3.5-3.5" />
        </svg>

        {/* Label chip */}
        {pickedLabel && (
          <span className={styles.chip} style={{ backgroundColor: pickedLabel.color }}>
            {pickedLabel.label}
          </span>
        )}

        {/* Property chip */}
        {pickedProp && (
          <>
            <span className={styles.chipProp}>
              {pickedProp.name}:
            </span>
          </>
        )}

        {/* Single input — always the same element */}
        <input
          ref={inputRef}
          className={styles.input}
          type="text"
          placeholder={
            step === 'labels' ? 'Search nodes…'
              : step === 'properties' ? 'Select a property…'
              : 'value'
          }
          value={step === 'value' ? value : filterText}
          onChange={(e) => {
            if (step === 'value') setValue(e.target.value);
            else setFilterText(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          onFocus={() => setOpen(true)}
        />

        {loading && <span className={styles.spinner} />}

        {(pickedLabel || pickedProp || value || filterText) && (
          <button type="button" className={styles.clearBtn} onClick={() => { reset(); setOpen(false); }}>
            <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M2 2l10 10M12 2L2 12" />
            </svg>
          </button>
        )}

        {/* Play button */}
        <button
          type="button"
          className={styles.playBtn}
          disabled={!canExecute && !loading}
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
          {/* Step 1: Labels */}
          {step === 'labels' && (
            <>
              <div className={styles.dropdownHeader}>Nodes</div>
              {filteredLabels.map((l) => (
                <button key={l.label} type="button" className={styles.labelItem}
                  onClick={() => handlePickLabel(l)}>
                  <span className={styles.labelDot} style={{ backgroundColor: l.color }} />
                  <span className={styles.labelName}>{l.label}</span>
                </button>
              ))}
              {filteredLabels.length === 0 && (
                <div className={styles.noResults}>No labels match</div>
              )}
            </>
          )}

          {/* Step 2: Properties */}
          {step === 'properties' && pickedLabel && (
            <>
              <div className={styles.dropdownHeader}>
                <span className={styles.chip} style={{ backgroundColor: pickedLabel.color }}>
                  {pickedLabel.label}
                </span>
                Properties
              </div>
              {filteredProps.map((p) => (
                <button key={p.name} type="button" className={styles.propItem}
                  onClick={() => handlePickProp(p)}>
                  <span className={styles.propName}>{p.name}</span>
                  <span className={styles.propType}>{p.dataType}</span>
                </button>
              ))}
              {filteredProps.length === 0 && (
                <div className={styles.noResults}>No properties match</div>
              )}
            </>
          )}

          {/* Step 3: Values + Results */}
          {step === 'value' && results.length > 0 && (
            <>
              <div className={styles.dropdownHeader}>
                Results · {results.length}
              </div>
              {results.map((r) => (
                <button key={r.id} type="button" className={styles.resultItem}
                  onClick={() => handleSelectResult(r)}>
                  <span className={styles.labelDot} style={{ backgroundColor: pickedLabel?.color }} />
                  <span className={styles.resultDisplay}>{r.display}</span>
                </button>
              ))}
            </>
          )}

          {step === 'value' && results.length === 0 && !loading && (
            <>
              {/* Distinct values for this property */}
              {valuesLoading ? (
                <div className={styles.noResults}>Loading values…</div>
              ) : distinctValues.length > 0 ? (
                <>
                  <div className={styles.dropdownHeader}>Values</div>
                  {distinctValues
                    .filter((dv) => !value.trim() || dv.value.toLowerCase().includes(value.toLowerCase()))
                    .map((dv) => (
                      <button key={dv.value} type="button" className={styles.valueItem}
                        onClick={() => handlePickValue(dv.value)}>
                        <span className={styles.valueName}>{dv.value}</span>
                        <span className={styles.valueCount}>{dv.count}</span>
                      </button>
                    ))}
                </>
              ) : (
                <div className={styles.noResults}>
                  Type a value and press Enter
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
