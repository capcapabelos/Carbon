// components/dashboard/canvas/NodePropertiesPanel/components/InputPanel.tsx
// Input & Output panels — n8n-style with execution context
// v4.0: Correct section order — source data first, trigger branch, then variables

'use client';

import React, { useState, useMemo } from 'react';
import {
  Database, Loader2,
  ChevronLeft, ChevronRight, AlertTriangle,
  ChevronDown, ChevronRight as ChevronRightIcon,
  Play, Clock, Calendar, Variable, Cpu, Workflow, Zap,
  ArrowRightToLine,
} from 'lucide-react';
import styles from './DataPanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

type DisplayMode = 'schema' | 'table' | 'json';

export interface WorkflowContext {
  workflowId: string;
  workflowName: string;
  isActive: boolean;
}

/** A single link in the upstream node chain (trigger → ... → previous node) */
export interface InputChainEntry {
  nodeId: string;
  label: string;
  data: any[];
}

interface InputPanelProps {
  data: any[];
  isRunning?: boolean;
  darkMode?: boolean;
  /** Workflow-level context for execution variables */
  workflowContext?: WorkflowContext;
  /** Whether this node is a trigger */
  isTriggerNode?: boolean;
  /** Display name of the direct source node feeding this one (e.g. "Get many rows") */
  triggerSourceLabel?: string;
  /** Display name of the workflow's trigger node (e.g. "Schedule Trigger", "Webhook") */
  workflowTriggerLabel?: string;
  /** Callback to request execution of previous nodes */
  onExecutePrevious?: () => void;
  /** Full chain of upstream node outputs, ordered trigger → previous node */
  inputChain?: InputChainEntry[];
}

interface OutputPanelProps {
  data: any[];
  status: 'idle' | 'running' | 'success' | 'error';
  error?: string;
  darkMode?: boolean;
}

// ============================================================================
// TYPE TAG HELPER — determines the n8n-style type indicator for a value
// ============================================================================

function getTypeTag(value: any): { tag: string; label: string } {
  if (value === null || value === undefined) return { tag: '☐', label: 'null' };
  if (typeof value === 'boolean') return { tag: '☐', label: 'boolean' };
  if (typeof value === 'number') return { tag: '#', label: 'number' };
  if (typeof value === 'string') return { tag: 'T', label: 'string' };
  if (Array.isArray(value)) return { tag: '[ ]', label: 'array' };
  if (typeof value === 'object') return { tag: '⊙', label: 'object' };
  return { tag: 'T', label: 'unknown' };
}

// ============================================================================
// RECURSIVE SCHEMA FIELD — renders a single field, supports nested objects
// ============================================================================

function SchemaField({
  fieldKey,
  value,
  depth = 0,
}: {
  fieldKey: string;
  value: any;
  depth?: number;
}) {
  const [isOpen, setIsOpen] = useState(depth < 1); // auto-expand first level
  const typeInfo = getTypeTag(value);
  const isExpandable = typeof value === 'object' && value !== null && !Array.isArray(value);
  const isArray = Array.isArray(value);

  return (
    <div className={styles.schemaFieldGroup}>
      <div
        className={styles.schemaFieldRow}
        style={{ paddingLeft: `${depth * 16 + 8}px` }}
      >
        {/* Expand chevron for objects */}
        {isExpandable ? (
          <button
            className={styles.schemaExpandBtn}
            onClick={() => setIsOpen(!isOpen)}
          >
            {isOpen ? <ChevronDown size={10} /> : <ChevronRightIcon size={10} />}
          </button>
        ) : (
          <span className={styles.schemaExpandSpacer} />
        )}

        {/* Type tag */}
        <span className={styles.schemaTypeTag} title={typeInfo.label}>
          {typeInfo.tag}
        </span>

        {/* Key */}
        <span className={styles.schemaFieldKey}>{fieldKey}</span>

        {/* Value (only for primitives) */}
        {!isExpandable && !isArray && (
          <span className={styles.schemaFieldValue}>
            {value === null ? '[null]' : value === undefined ? '' : String(value)}
          </span>
        )}

        {/* Array preview */}
        {isArray && (
          <span className={styles.schemaFieldValue}>
            {JSON.stringify(value).length > 120
              ? JSON.stringify(value).slice(0, 120) + '...'
              : JSON.stringify(value)}
          </span>
        )}
      </div>

      {/* Nested object children */}
      {isExpandable && isOpen && (
        <div className={styles.schemaNestedFields}>
          {Object.entries(value).map(([k, v]) => (
            <SchemaField key={k} fieldKey={k} value={v} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SCHEMA VIEW — n8n-style with type tags and collapsible nested objects
// ============================================================================

function SchemaView({ data }: { data: any[] }) {
  if (data.length === 0) return null;

  // For schema view, show first item's fields as a tree
  const item = data[0];
  if (typeof item !== 'object' || item === null) {
    return (
      <div className={styles.schemaView}>
        <SchemaField fieldKey="value" value={item} />
      </div>
    );
  }

  return (
    <div className={styles.schemaView}>
      {Object.entries(item).map(([key, value]) => (
        <SchemaField key={key} fieldKey={key} value={value} />
      ))}
    </div>
  );
}

// ============================================================================
// TABLE VIEW with Pagination
// ============================================================================

const PAGE_SIZE = 25;

function TableView({ data }: { data: any[] }) {
  const [page, setPage] = useState(0);

  const tableHeaders = useMemo(() => {
    if (data.length === 0) return [];
    const first = data[0];
    if (typeof first === 'object' && first !== null) return Object.keys(first);
    return ['value'];
  }, [data]);

  const totalPages = Math.ceil(data.length / PAGE_SIZE);
  const pageData = data.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return (
    <div className={styles.tableContainer}>
      <div className={styles.tableWrapper}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.indexCol}>#</th>
              {tableHeaders.map(h => <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {pageData.map((item, idx) => (
              <tr key={idx}>
                <td className={styles.indexCol}>{page * PAGE_SIZE + idx}</td>
                {tableHeaders.map(h => (
                  <td key={h} title={typeof item === 'object' && item !== null ? formatCellTitle(item[h]) : ''}>
                    {typeof item === 'object' && item !== null
                      ? formatCellValue(item[h])
                      : formatCellValue(item)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className={styles.pagination}>
          <button className={styles.pageBtn} disabled={page === 0} onClick={() => setPage(p => p - 1)}>
            <ChevronLeft size={14} />
          </button>
          {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
            const pageNum = totalPages <= 5
              ? i
              : Math.max(0, Math.min(page - 2, totalPages - 5)) + i;
            return (
              <button
                key={pageNum}
                className={`${styles.pageBtn} ${pageNum === page ? styles.pageBtnActive : ''}`}
                onClick={() => setPage(pageNum)}
              >
                {pageNum + 1}
              </button>
            );
          })}
          <button className={styles.pageBtn} disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>
            <ChevronRight size={14} />
          </button>
          <span className={styles.pageInfo}>Page Size {PAGE_SIZE}</span>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// MODE TOGGLE
// ============================================================================

function ModeToggle({
  mode,
  onChange,
}: {
  mode: DisplayMode;
  onChange: (m: DisplayMode) => void;
}) {
  return (
    <div className={styles.modeToggle}>
      <button className={`${styles.modeBtn} ${mode === 'schema' ? styles.active : ''}`} onClick={() => onChange('schema')}>
        Schema
      </button>
      <button className={`${styles.modeBtn} ${mode === 'table' ? styles.active : ''}`} onClick={() => onChange('table')}>
        Table
      </button>
      <button className={`${styles.modeBtn} ${mode === 'json' ? styles.active : ''}`} onClick={() => onChange('json')}>
        JSON
      </button>
    </div>
  );
}

// ============================================================================
// EXECUTION CONTEXT — $now, $today, $vars, $execution, $workflow
// ============================================================================

interface ContextVariable {
  key: string;
  icon: React.ReactNode;
  isGroup: boolean;
  value?: string;
  description?: string;
  children?: { key: string; type: string; value: string }[];
}

function buildExecutionContext(ctx?: WorkflowContext): ContextVariable[] {
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  return [
    {
      key: '$now',
      icon: <Clock size={13} />,
      isGroup: false,
      value: now.toISOString(),
    },
    {
      key: '$today',
      icon: <Calendar size={13} />,
      isGroup: false,
      value: todayMidnight.toISOString(),
    },
    {
      key: '$vars',
      icon: <Variable size={13} />,
      isGroup: true,
      description: 'Create variables that can be used across workflows',
      children: [],
    },
    {
      key: '$execution',
      icon: <Cpu size={13} />,
      isGroup: true,
      children: [
        { key: 'id', type: 'T', value: '[filled at execution time]' },
        { key: 'mode', type: 'T', value: 'test' },
        { key: 'resumeUrl', type: 'T', value: "The URL for resuming a 'Wait' node" },
      ],
    },
    {
      key: '$workflow',
      icon: <Workflow size={13} />,
      isGroup: true,
      children: [
        { key: 'id', type: 'T', value: ctx?.workflowId || '' },
        { key: 'name', type: 'T', value: ctx?.workflowName || 'My workflow' },
        { key: 'active', type: '☐', value: ctx?.isActive ? 'true' : 'false' },
      ],
    },
  ];
}

// ============================================================================
// CONTEXT TREE — collapsible variable sections
// ============================================================================

function ContextTree({ variables }: { variables: ContextVariable[] }) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const toggle = (key: string) => setExpanded(prev => ({ ...prev, [key]: !prev[key] }));

  return (
    <div className={styles.contextTree}>
      {variables.map((v) => {
        const isOpen = expanded[v.key] ?? false;

        if (!v.isGroup) {
          return (
            <div key={v.key} className={styles.contextRow}>
              <span className={styles.contextIcon}>{v.icon}</span>
              <span className={styles.contextTypeTag}>T</span>
              <span className={styles.contextKey}>{v.key}</span>
              <span className={styles.contextValue}>{v.value}</span>
            </div>
          );
        }

        return (
          <div key={v.key} className={styles.contextGroup}>
            <button className={styles.contextGroupHeader} onClick={() => toggle(v.key)}>
              {isOpen ? <ChevronDown size={12} /> : <ChevronRightIcon size={12} />}
              <span className={styles.contextIcon}>{v.icon}</span>
              <span className={styles.contextGroupKey}>{v.key}</span>
            </button>
            {isOpen && (
              <div className={styles.contextGroupBody}>
                {v.description && (
                  <p className={styles.contextDescription}>
                    {v.description}{' '}
                    <a href="#" className={styles.contextLink}>here</a>
                  </p>
                )}
                {v.children && v.children.map((child) => (
                  <div key={child.key} className={styles.contextRow}>
                    <span className={styles.contextTypeTag}>{child.type}</span>
                    <span className={styles.contextChildKey}>{child.key}</span>
                    <span className={styles.contextValue}>{child.value}</span>
                  </div>
                ))}
                {(!v.children || v.children.length === 0) && !v.description && (
                  <span className={styles.contextEmpty}>No items</span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ============================================================================
// INPUT PANEL
// ============================================================================

export function InputPanel({
  data = [],
  isRunning = false,
  darkMode = false,
  workflowContext,
  isTriggerNode = false,
  triggerSourceLabel,
  workflowTriggerLabel,
  onExecutePrevious,
  inputChain = [],
}: InputPanelProps) {
  const [displayMode, setDisplayMode] = useState<DisplayMode>('schema');
  const hasData = data.length > 0;

  const contextVariables = useMemo(
    () => buildExecutionContext(workflowContext),
    [workflowContext]
  );

  // Source node name — the direct upstream node that fed data to this one
  const sourceNodeName = triggerSourceLabel || 'Previous node';

  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
      {/* ===== HEADER ===== */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <span className={styles.title}>INPUT</span>
        </div>
        <div className={styles.headerRight}>
          {(hasData || inputChain.some(e => (e.data?.length || 0) > 0)) && (
            <ModeToggle mode={displayMode} onChange={setDisplayMode} />
          )}
        </div>
      </div>

      {/* ===== CONTENT ===== */}
      <div className={styles.content}>
        {isRunning ? (
          <div className={styles.empty}>
            <Loader2 size={24} className={styles.spinning} />
            <p>Fetching data...</p>
          </div>
        ) : inputChain.length === 0 && !hasData ? (
          /* ── EMPTY STATE: nothing connected upstream ── */
          <div className={styles.empty}>
            <ArrowRightToLine size={32} className={styles.emptyIcon} />
            <p className={styles.emptyTitle}>No input data</p>
            {onExecutePrevious ? (
              <>
                <button className={styles.executePrevBtn} onClick={onExecutePrevious}>
                  Execute previous nodes
                </button>
                <span className={styles.emptyText}>to view input data</span>
              </>
            ) : (
              <span className={styles.emptyText}>
                Execute previous nodes to view input data
              </span>
            )}
          </div>
        ) : (
          /* ── UPSTREAM CHAIN — always show connected nodes, even without data ── */
          <div className={styles.inputContentWrapper}>

            {/* ── NODE CHAIN: show each upstream node, nearest first ── */}
            {inputChain.length > 0 ? (
              [...inputChain].reverse().map((entry, idx) => {
                const isFirst = idx === 0;
                const entryData = entry.data || [];
                const entryHasData = entryData.length > 0;
                return (
                  <details key={entry.nodeId} className={styles.sourceNodeSection} open={isFirst}>
                    <summary className={styles.sourceNodeSummary}>
                      <ChevronDown size={12} className={styles.contextChevron} />
                      <Zap size={13} className={styles.sourceNodeBolt} />
                      <span className={styles.sourceNodeName}>
                        {entry.label}
                      </span>
                      {entryHasData && (
                        <span className={styles.sourceNodeBadge}>
                          {entryData.length} {entryData.length === 1 ? 'item' : 'items'}
                        </span>
                      )}
                    </summary>
                    <div className={styles.sourceNodeBody}>
                      {!entryHasData ? (
                        <div className={styles.chainEmptyState}>
                          {onExecutePrevious ? (
                            <>
                              <button className={styles.executePrevBtn} onClick={onExecutePrevious}>
                                Execute previous nodes
                              </button>
                              <span className={styles.chainEmptyText}>to view input data</span>
                            </>
                          ) : (
                            <span className={styles.chainEmptyText}>
                              No output data — execute this node first
                            </span>
                          )}
                        </div>
                      ) : displayMode === 'schema' ? (
                        <SchemaView data={entryData} />
                      ) : displayMode === 'table' ? (
                        <TableView data={entryData} />
                      ) : (
                        <pre className={styles.jsonView}>{JSON.stringify(entryData, null, 2)}</pre>
                      )}
                    </div>
                  </details>
                );
              })
            ) : hasData ? (
              /* Fallback: data but no chain info */
              <details className={styles.sourceNodeSection} open>
                <summary className={styles.sourceNodeSummary}>
                  <ChevronDown size={12} className={styles.contextChevron} />
                  <Zap size={13} className={styles.sourceNodeBolt} />
                  <span className={styles.sourceNodeName}>
                    {sourceNodeName}
                  </span>
                  <span className={styles.sourceNodeBadge}>
                    {data.length} {data.length === 1 ? 'item' : 'items'}
                  </span>
                </summary>
                <div className={styles.sourceNodeBody}>
                  {displayMode === 'schema' ? (
                    <SchemaView data={data} />
                  ) : displayMode === 'table' ? (
                    <TableView data={data} />
                  ) : (
                    <pre className={styles.jsonView}>{JSON.stringify(data, null, 2)}</pre>
                  )}
                </div>
              </details>
            ) : null}

            {/* ── VARIABLES AND CONTEXT ── */}
            <details className={styles.contextSection}>
              <summary className={styles.contextSummary}>
                <ChevronDown size={12} className={styles.contextChevron} />
                Variables and context
              </summary>
              <div className={styles.contextBody}>
                <ContextTree variables={contextVariables} />
              </div>
            </details>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// OUTPUT PANEL
// ============================================================================

export function OutputPanel({
  data = [],
  status = 'idle',
  error,
  darkMode = false,
}: OutputPanelProps) {
  const [displayMode, setDisplayMode] = useState<DisplayMode>('table');
  const hasData = data.length > 0;

  const statusColors: Record<string, string> = {
    idle: styles.statusIdle,
    running: styles.statusRunning,
    success: styles.statusSuccess,
    error: styles.statusError,
  };

  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <div className={`${styles.statusDot} ${statusColors[status]}`} />
          <span className={styles.title}>Output</span>
          {hasData && <span className={styles.badge}>{data.length} items</span>}
        </div>
        <div className={styles.headerRight}>
          <ModeToggle mode={displayMode} onChange={setDisplayMode} />
        </div>
      </div>

      <div className={styles.content}>
        {status === 'running' ? (
          <div className={styles.empty}>
            <Loader2 size={24} className={styles.spinning} />
            <p>Executing node...</p>
          </div>
        ) : status === 'error' ? (
          <div className={`${styles.empty} ${styles.error}`}>
            <AlertTriangle size={28} className={styles.errorIconSvg} />
            <p className={styles.emptyTitle}>Execution failed</p>
            <span className={styles.errorText}>{error || 'An error occurred'}</span>
          </div>
        ) : !hasData ? (
          <div className={styles.empty}>
            <Database size={32} className={styles.emptyIcon} />
            <p className={styles.emptyTitle}>No output data</p>
            <span className={styles.emptyText}>Execute step</span>
          </div>
        ) : displayMode === 'schema' ? (
          <SchemaView data={data} />
        ) : displayMode === 'table' ? (
          <TableView data={data} />
        ) : (
          <pre className={styles.jsonView}>{JSON.stringify(data, null, 2)}</pre>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// HELPERS
// ============================================================================

function formatCellValue(value: any): string {
  if (value === null) return 'null';
  if (value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

function formatCellTitle(value: any): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  return String(value);
}

export default InputPanel;
