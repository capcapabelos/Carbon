// components/dashboard/modals/TableSelectorModal.tsx
/**
 * Table Selector Modal
 * 
 * Shown after a database service (Supabase, Oracle, PostgreSQL, MySQL) is connected.
 * Lets user pick which tables the system should learn from.
 * 
 * Flow:
 * 1. Polls GET /api/integrations/[service]/tables until discovery is complete
 * 2. Shows table list with checkboxes, row counts, column counts
 * 3. User selects tables (max 20) → PUT /api/integrations/[service]/tables
 * 4. Sync starts for selected tables only
 * 
 * v3.3: Manejo correcto de bases de datos sin tablas (no más polling infinito)
 */

'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';

// ============================================================================
// TYPES
// ============================================================================

interface DiscoveredTable {
  name: string;
  schema: string;
  estimatedRows: number;
  columnsCount: number;
  hasTimestamp: boolean;
  timestampColumn?: string;
}

interface TableSelectorModalProps {
  service: string;
  serviceName: string;
  credentialId: string;
  userId: string;
  onClose: () => void;
  onSyncStarted?: (selectedTables: string[]) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function TableSelectorModal({
  service,
  serviceName,
  credentialId,
  userId,
  onClose,
  onSyncStarted,
}: TableSelectorModalProps) {
  const [tables, setTables] = useState<DiscoveredTable[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [discoveryStatus, setDiscoveryStatus] = useState<'discovering' | 'ready' | 'no_tables' | 'error'>('discovering');
  const [pollCount, setPollCount] = useState(0);

  const MAX_TABLES = 20;
  const MAX_POLL_ATTEMPTS = 30; // 30 * 2s = 60s max wait

  // ── POLL FOR TABLES ──
  const fetchTables = useCallback(async () => {
    try {
      const res = await fetch(`/api/integrations/${service}/tables?credentialId=${credentialId}&userId=${userId}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      // ✅ Discovery completado CON tablas
      if (data.status === 'ready' && data.tables && data.tables.length > 0) {
        setTables(data.tables);
        setDiscoveryStatus('ready');
        setLoading(false);
        
        // Pre-select previously selected tables
        if (data.selectedTables?.length > 0) {
          setSelected(new Set(data.selectedTables));
        }
        return true; // Done polling
      }
      
      // ✅ Discovery completado SIN tablas
      if (data.status === 'ready' || data.status === 'no_tables') {
        setTables([]);
        setDiscoveryStatus('no_tables');
        setLoading(false);
        return true; // Done polling - no más bucle infinito
      }

      // ✅ Timeout - discovery tomó demasiado tiempo
      if (pollCount >= MAX_POLL_ATTEMPTS) {
        setError('El descubrimiento está tardando más de lo esperado. Inténtalo de nuevo más tarde.');
        setDiscoveryStatus('error');
        setLoading(false);
        return true; // Stop polling
      }

      return false; // Keep polling (status: 'discovering')
    } catch (err: any) {
      console.error('[TableSelector] Fetch error:', err);
      if (pollCount >= MAX_POLL_ATTEMPTS) {
        setError('Error al obtener las tablas. Verifica tu conexión.');
        setDiscoveryStatus('error');
        setLoading(false);
        return true; // Stop polling
      }
      return false;
    }
  }, [service, credentialId, userId, pollCount]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let active = true;

    const poll = async () => {
      const done = await fetchTables();
      if (!done && active) {
        setPollCount(prev => prev + 1);
        timer = setTimeout(poll, 2000);
      }
    };

    poll();
    return () => { active = false; clearTimeout(timer); };
  }, [fetchTables]);

  // ── TABLE SELECTION ──
  const toggle = (tableName: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(tableName)) {
        next.delete(tableName);
      } else if (next.size < MAX_TABLES) {
        next.add(tableName);
      }
      return next;
    });
  };

  const selectAll = () => {
    const filtered = filteredTables.slice(0, MAX_TABLES);
    setSelected(new Set(filtered.map(t => t.name)));
  };

  const deselectAll = () => setSelected(new Set());

  // ── SEARCH ──
  const filteredTables = useMemo(() => {
    if (!searchQuery.trim()) return tables;
    const q = searchQuery.toLowerCase();
    return tables.filter(t => t.name.toLowerCase().includes(q));
  }, [tables, searchQuery]);

  // ── SAVE SELECTION ──
  const handleSave = async () => {
    if (selected.size === 0) return;
    setSaving(true);
    setError(null);

    try {
      const res = await fetch(`/api/integrations/${service}/tables`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          credentialId,
          selectedTables: Array.from(selected),
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to save selection');
      }

      onSyncStarted?.(Array.from(selected));
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  // ── FORMAT HELPERS ──
  const formatRows = (n: number) => {
    if (n === 0) return '—';
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return n.toLocaleString();
  };

  return (
    <div style={styles.overlay} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={styles.modal}>
        {/* Header */}
        <div style={styles.header}>
          <div>
            <h2 style={styles.title}>
              <span style={styles.titleIcon}>📊</span>
              Selecciona tablas — {serviceName}
            </h2>
            <p style={styles.subtitle}>
              Elige qué tablas debe aprender el sistema para crear flujos inteligentes.
              Máximo {MAX_TABLES} tablas.
            </p>
          </div>
          <button onClick={onClose} style={styles.closeBtn}>✕</button>
        </div>

        {/* Discovery Loading */}
        {loading && discoveryStatus === 'discovering' && (
          <div style={styles.discoveryLoading}>
            <div style={styles.spinner} />
            <p style={styles.discoveryText}>
              Descubriendo tablas en {serviceName}...
            </p>
            <p style={styles.discoverySubtext}>
              Esto puede tomar unos segundos
            </p>
          </div>
        )}

        {/* Error */}
        {error && (
          <div style={styles.errorBanner}>
            <span>⚠️</span> {error}
          </div>
        )}

        {/* ✅ NO TABLES FOUND - Mensaje amigable en lugar de polling infinito */}
        {!loading && discoveryStatus === 'no_tables' && (
          <div style={styles.emptyState}>
            <div style={styles.emptyIcon}>📭</div>
            <h3 style={styles.emptyTitle}>No se encontraron tablas</h3>
            <p style={styles.emptyText}>
              No pudimos encontrar tablas en esta base de datos. Esto puede deberse a:
            </p>
            <ul style={styles.emptyList}>
              <li>La base de datos está vacía</li>
              <li>El usuario no tiene permisos de lectura</li>
              <li>Las tablas están en un schema diferente</li>
            </ul>
            <p style={styles.emptyHint}>
              Verifica la configuración de tu base de datos y vuelve a conectar.
            </p>
            <button onClick={onClose} style={styles.emptyCloseBtn}>
              Entendido
            </button>
          </div>
        )}

        {/* Table List */}
        {!loading && tables.length > 0 && (
          <>
            {/* Search + Actions */}
            <div style={styles.toolbar}>
              <input
                type="text"
                placeholder="Buscar tabla..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={styles.searchInput}
              />
              <div style={styles.toolbarActions}>
                <button onClick={selectAll} style={styles.toolbarBtn}>
                  Seleccionar todo
                </button>
                <button onClick={deselectAll} style={styles.toolbarBtn}>
                  Limpiar
                </button>
                <span style={styles.counter}>
                  {selected.size}/{MAX_TABLES}
                </span>
              </div>
            </div>

            {/* Table Grid */}
            <div style={styles.tableList}>
              {filteredTables.map((table) => {
                const isSelected = selected.has(table.name);
                const isDisabled = !isSelected && selected.size >= MAX_TABLES;

                return (
                  <button
                    key={table.name}
                    onClick={() => !isDisabled && toggle(table.name)}
                    style={{
                      ...styles.tableCard,
                      ...(isSelected ? styles.tableCardSelected : {}),
                      ...(isDisabled ? styles.tableCardDisabled : {}),
                    }}
                    disabled={isDisabled}
                  >
                    <div style={styles.tableCardHeader}>
                      <div style={{
                        ...styles.checkbox,
                        ...(isSelected ? styles.checkboxChecked : {}),
                      }}>
                        {isSelected && '✓'}
                      </div>
                      <span style={styles.tableName}>{table.name}</span>
                    </div>
                    <div style={styles.tableCardMeta}>
                      <span style={styles.metaItem}>
                        {formatRows(table.estimatedRows)} filas
                      </span>
                      <span style={styles.metaDivider}>·</span>
                      <span style={styles.metaItem}>
                        {table.columnsCount} cols
                      </span>
                      {table.hasTimestamp && (
                        <>
                          <span style={styles.metaDivider}>·</span>
                          <span style={styles.metaTimestamp}>⏱</span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Info */}
            <div style={styles.infoBar}>
              <span style={styles.infoIcon}>💡</span>
              <span style={styles.infoText}>
                El sistema analizará estructura, estadísticas y datos recientes de las tablas seleccionadas 
                para comprender tu negocio y generar flujos de trabajo inteligentes.
              </span>
            </div>

            {/* Footer */}
            <div style={styles.footer}>
              <button onClick={onClose} style={styles.cancelBtn}>
                Cancelar
              </button>
              <button
                onClick={handleSave}
                disabled={selected.size === 0 || saving}
                style={{
                  ...styles.saveBtn,
                  ...(selected.size === 0 || saving ? styles.saveBtnDisabled : {}),
                }}
              >
                {saving ? 'Sincronizando...' : `Aprender ${selected.size} tabla${selected.size !== 1 ? 's' : ''}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// STYLES — Glassmorphic, Apple-inspired
// ============================================================================

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0, 0, 0, 0.6)',
    backdropFilter: 'blur(8px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
    padding: '20px',
  },
  modal: {
    background: 'rgba(20, 20, 25, 0.95)',
    border: '1px solid rgba(255, 255, 255, 0.08)',
    borderRadius: '16px',
    width: '100%',
    maxWidth: '640px',
    maxHeight: '85vh',
    display: 'flex',
    flexDirection: 'column',
    boxShadow: '0 24px 80px rgba(0, 0, 0, 0.6)',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    padding: '24px 24px 16px',
    borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
  },
  title: {
    fontSize: '18px',
    fontWeight: 600,
    color: '#f0f0f0',
    margin: 0,
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  titleIcon: {
    fontSize: '20px',
  },
  subtitle: {
    fontSize: '13px',
    color: 'rgba(255, 255, 255, 0.45)',
    margin: '6px 0 0',
    lineHeight: 1.5,
  },
  closeBtn: {
    background: 'none',
    border: 'none',
    color: 'rgba(255, 255, 255, 0.4)',
    fontSize: '18px',
    cursor: 'pointer',
    padding: '4px 8px',
    borderRadius: '6px',
    flexShrink: 0,
  },
  // Discovery loading
  discoveryLoading: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    padding: '60px 24px',
    gap: '16px',
  },
  spinner: {
    width: '32px',
    height: '32px',
    border: '3px solid rgba(255, 255, 255, 0.1)',
    borderTopColor: '#6366f1',
    borderRadius: '50%',
    animation: 'spin 0.8s linear infinite',
  },
  discoveryText: {
    color: '#f0f0f0',
    fontSize: '15px',
    fontWeight: 500,
    margin: 0,
  },
  discoverySubtext: {
    color: 'rgba(255, 255, 255, 0.35)',
    fontSize: '13px',
    margin: 0,
  },
  // Error
  errorBanner: {
    margin: '12px 24px',
    padding: '10px 14px',
    background: 'rgba(239, 68, 68, 0.12)',
    border: '1px solid rgba(239, 68, 68, 0.25)',
    borderRadius: '8px',
    color: '#fca5a5',
    fontSize: '13px',
    display: 'flex',
    gap: '8px',
    alignItems: 'center',
  },
  // Toolbar
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '12px 24px',
    borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
  },
  searchInput: {
    flex: 1,
    background: 'rgba(255, 255, 255, 0.06)',
    border: '1px solid rgba(255, 255, 255, 0.08)',
    borderRadius: '8px',
    padding: '8px 12px',
    color: '#f0f0f0',
    fontSize: '13px',
    outline: 'none',
  },
  toolbarActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexShrink: 0,
  },
  toolbarBtn: {
    background: 'none',
    border: '1px solid rgba(255, 255, 255, 0.1)',
    borderRadius: '6px',
    color: 'rgba(255, 255, 255, 0.5)',
    fontSize: '12px',
    padding: '5px 10px',
    cursor: 'pointer',
  },
  counter: {
    color: 'rgba(255, 255, 255, 0.45)',
    fontSize: '12px',
    fontWeight: 600,
    fontVariantNumeric: 'tabular-nums',
  },
  // Table list
  tableList: {
    flex: 1,
    overflow: 'auto',
    padding: '12px 24px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    minHeight: 0,
    maxHeight: '400px',
  },
  tableCard: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: '4px',
    padding: '10px 12px',
    background: 'rgba(255, 255, 255, 0.03)',
    border: '1px solid rgba(255, 255, 255, 0.06)',
    borderRadius: '8px',
    cursor: 'pointer',
    textAlign: 'left' as const,
    transition: 'all 0.15s ease',
    width: '100%',
  },
  tableCardSelected: {
    background: 'rgba(99, 102, 241, 0.12)',
    borderColor: 'rgba(99, 102, 241, 0.35)',
  },
  tableCardDisabled: {
    opacity: 0.35,
    cursor: 'not-allowed',
  },
  tableCardHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
  },
  checkbox: {
    width: '18px',
    height: '18px',
    borderRadius: '4px',
    border: '1.5px solid rgba(255, 255, 255, 0.2)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '11px',
    color: '#fff',
    flexShrink: 0,
    transition: 'all 0.15s ease',
  },
  checkboxChecked: {
    background: '#6366f1',
    borderColor: '#6366f1',
  },
  tableName: {
    fontSize: '13px',
    fontWeight: 500,
    color: '#e8e8ec',
    fontFamily: 'monospace',
  },
  tableCardMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    paddingLeft: '28px',
  },
  metaItem: {
    fontSize: '11px',
    color: 'rgba(255, 255, 255, 0.35)',
  },
  metaDivider: {
    color: 'rgba(255, 255, 255, 0.15)',
    fontSize: '11px',
  },
  metaTimestamp: {
    fontSize: '11px',
  },
  // Info bar
  infoBar: {
    display: 'flex',
    gap: '8px',
    padding: '12px 24px',
    borderTop: '1px solid rgba(255, 255, 255, 0.06)',
    alignItems: 'flex-start',
  },
  infoIcon: {
    fontSize: '14px',
    flexShrink: 0,
    marginTop: '1px',
  },
  infoText: {
    fontSize: '12px',
    color: 'rgba(255, 255, 255, 0.4)',
    lineHeight: 1.5,
  },
  // Footer
  footer: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '10px',
    padding: '16px 24px',
    borderTop: '1px solid rgba(255, 255, 255, 0.06)',
  },
  cancelBtn: {
    background: 'none',
    border: '1px solid rgba(255, 255, 255, 0.1)',
    borderRadius: '8px',
    color: 'rgba(255, 255, 255, 0.5)',
    fontSize: '13px',
    padding: '8px 18px',
    cursor: 'pointer',
  },
  saveBtn: {
    background: '#6366f1',
    border: 'none',
    borderRadius: '8px',
    color: '#fff',
    fontSize: '13px',
    fontWeight: 600,
    padding: '8px 20px',
    cursor: 'pointer',
    transition: 'all 0.15s ease',
  },
  saveBtnDisabled: {
    opacity: 0.4,
    cursor: 'not-allowed',
  },
  // ✅ EMPTY STATE - Nuevo diseño para 0 tablas
  emptyState: {
    padding: '48px 32px',
    textAlign: 'center' as const,
    display: 'flex',
    flexDirection: 'column' as const,
    alignItems: 'center',
    gap: '12px',
  },
  emptyIcon: {
    fontSize: '48px',
    marginBottom: '8px',
  },
  emptyTitle: {
    fontSize: '17px',
    fontWeight: 600,
    color: '#f0f0f0',
    margin: 0,
  },
  emptyText: {
    fontSize: '13px',
    color: 'rgba(255, 255, 255, 0.5)',
    margin: 0,
    maxWidth: '380px',
  },
  emptyList: {
    textAlign: 'left' as const,
    fontSize: '13px',
    color: 'rgba(255, 255, 255, 0.45)',
    margin: '8px 0',
    paddingLeft: '20px',
    lineHeight: 1.7,
  },
  emptyHint: {
    fontSize: '12px',
    color: 'rgba(255, 255, 255, 0.35)',
    margin: '8px 0 0',
  },
  emptyCloseBtn: {
    marginTop: '16px',
    background: 'rgba(255, 255, 255, 0.1)',
    border: '1px solid rgba(255, 255, 255, 0.15)',
    borderRadius: '8px',
    color: '#f0f0f0',
    fontSize: '13px',
    fontWeight: 500,
    padding: '10px 24px',
    cursor: 'pointer',
    transition: 'all 0.15s ease',
  },
};