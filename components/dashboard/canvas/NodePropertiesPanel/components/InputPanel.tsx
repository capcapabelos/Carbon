// components/dashboard/canvas/NodePropertiesPanel/components/InputPanel.tsx
// Panel de datos de entrada

'use client';

import React, { useState, useMemo } from 'react';
import { Database, Table2, Code2, Loader2, ChevronDown } from 'lucide-react';
import styles from './DataPanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface InputPanelProps {
  data: any[];
  isRunning?: boolean;
  darkMode?: boolean;
}

type DisplayMode = 'table' | 'json' | 'schema';

// ============================================================================
// COMPONENT
// ============================================================================

export function InputPanel({
  data = [],
  isRunning = false,
  darkMode = false,
}: InputPanelProps) {
  const [displayMode, setDisplayMode] = useState<DisplayMode>('table');
  const [selectedRun, setSelectedRun] = useState(0);
  
  const hasData = data.length > 0;
  
  // Get keys from first item for table headers
  const tableHeaders = useMemo(() => {
    if (!hasData) return [];
    const firstItem = data[0];
    if (typeof firstItem === 'object' && firstItem !== null) {
      return Object.keys(firstItem);
    }
    return ['value'];
  }, [data, hasData]);
  
  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <Database size={14} />
          <span className={styles.title}>Input</span>
          {hasData && (
            <span className={styles.badge}>{data.length} items</span>
          )}
        </div>
        
        <div className={styles.headerRight}>
          {/* Display Mode Toggle */}
          <div className={styles.modeToggle}>
            <button
              className={`${styles.modeBtn} ${displayMode === 'table' ? styles.active : ''}`}
              onClick={() => setDisplayMode('table')}
              title="Table view"
            >
              <Table2 size={14} />
            </button>
            <button
              className={`${styles.modeBtn} ${displayMode === 'json' ? styles.active : ''}`}
              onClick={() => setDisplayMode('json')}
              title="JSON view"
            >
              <Code2 size={14} />
            </button>
          </div>
        </div>
      </div>
      
      {/* Content */}
      <div className={styles.content}>
        {isRunning ? (
          <div className={styles.empty}>
            <Loader2 size={24} className={styles.spinning} />
            <p>Fetching data...</p>
          </div>
        ) : !hasData ? (
          <div className={styles.empty}>
            <Database size={32} className={styles.emptyIcon} />
            <p className={styles.emptyTitle}>No input data</p>
            <span className={styles.emptyText}>
              Execute previous nodes to see input data here
            </span>
          </div>
        ) : displayMode === 'table' ? (
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.indexCol}>#</th>
                  {tableHeaders.map(header => (
                    <th key={header}>{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.map((item, idx) => (
                  <tr key={idx}>
                    <td className={styles.indexCol}>{idx}</td>
                    {tableHeaders.map(header => (
                      <td key={header}>
                        {typeof item === 'object' && item !== null
                          ? formatCellValue(item[header])
                          : formatCellValue(item)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <pre className={styles.jsonView}>
            {JSON.stringify(data, null, 2)}
          </pre>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// OUTPUT PANEL
// ============================================================================

interface OutputPanelProps {
  data: any[];
  status: 'idle' | 'running' | 'success' | 'error';
  error?: string;
  darkMode?: boolean;
}

export function OutputPanel({
  data = [],
  status = 'idle',
  error,
  darkMode = false,
}: OutputPanelProps) {
  const [displayMode, setDisplayMode] = useState<DisplayMode>('table');
  
  const hasData = data.length > 0;
  
  // Get keys from first item for table headers
  const tableHeaders = useMemo(() => {
    if (!hasData) return [];
    const firstItem = data[0];
    if (typeof firstItem === 'object' && firstItem !== null) {
      return Object.keys(firstItem);
    }
    return ['value'];
  }, [data, hasData]);
  
  const statusColors = {
    idle: styles.statusIdle,
    running: styles.statusRunning,
    success: styles.statusSuccess,
    error: styles.statusError,
  };
  
  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <div className={`${styles.statusDot} ${statusColors[status]}`} />
          <span className={styles.title}>Output</span>
          {hasData && (
            <span className={styles.badge}>{data.length} items</span>
          )}
        </div>
        
        <div className={styles.headerRight}>
          {/* Display Mode Toggle */}
          <div className={styles.modeToggle}>
            <button
              className={`${styles.modeBtn} ${displayMode === 'table' ? styles.active : ''}`}
              onClick={() => setDisplayMode('table')}
              title="Table view"
            >
              <Table2 size={14} />
            </button>
            <button
              className={`${styles.modeBtn} ${displayMode === 'json' ? styles.active : ''}`}
              onClick={() => setDisplayMode('json')}
              title="JSON view"
            >
              <Code2 size={14} />
            </button>
          </div>
        </div>
      </div>
      
      {/* Content */}
      <div className={styles.content}>
        {status === 'running' ? (
          <div className={styles.empty}>
            <Loader2 size={24} className={styles.spinning} />
            <p>Executing node...</p>
          </div>
        ) : status === 'error' ? (
          <div className={`${styles.empty} ${styles.error}`}>
            <div className={styles.errorIcon}>⚠️</div>
            <p className={styles.emptyTitle}>Execution failed</p>
            <span className={styles.errorText}>{error || 'An error occurred'}</span>
          </div>
        ) : !hasData ? (
          <div className={styles.empty}>
            <Database size={32} className={styles.emptyIcon} />
            <p className={styles.emptyTitle}>No output data yet</p>
            <span className={styles.emptyText}>
              Execute the node to see output data
            </span>
          </div>
        ) : displayMode === 'table' ? (
          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.indexCol}>#</th>
                  {tableHeaders.map(header => (
                    <th key={header}>{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.map((item, idx) => (
                  <tr key={idx}>
                    <td className={styles.indexCol}>{idx}</td>
                    {tableHeaders.map(header => (
                      <td key={header}>
                        {typeof item === 'object' && item !== null
                          ? formatCellValue(item[header])
                          : formatCellValue(item)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <pre className={styles.jsonView}>
            {JSON.stringify(data, null, 2)}
          </pre>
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
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  return String(value);
}

export default InputPanel;