// ============================================================================
// components/dashboard/map/graph/panel/SelectionPanel.tsx — v1.0
// ============================================================================
//
// Vertex-style selection panel — slides from right edge of graph canvas.
//
// DESIGN PRINCIPLES:
//   ✅ Generic container — NO hardcoded content
//   ✅ Accepts children (body), tabs, footer, header actions via props/slots
//   ✅ Reusable: object detail, edge detail, search results, bulk selection...
//   ✅ Always mounted (visibility toggle, no mount/unmount flicker)
//   ✅ Slide animation right→left, ESC to close
//   ✅ Resizable via drag handle
//   ✅ Dark/light theme via prop
//
// USAGE:
//   <SelectionPanel
//     open={!!selectedObjectId}
//     title="Ruta Migratoria Asia-Australasia"
//     subtitle="ID: b7e8ec3c..."
//     typeName="Location"
//     typeColor="#26A69A"
//     darkMode={darkMode}
//     onClose={() => setSelectedObjectId(null)}
//     tabs={[
//       { id: 'properties', label: 'Properties', badge: 2 },
//       { id: 'links', label: 'Links', badge: 4 },
//     ]}
//     activeTab={activeTab}
//     onTabChange={setActiveTab}
//     headerActions={<><IconBtn icon={Network} onClick={openInGraph} /></>}
//     footer={<StatusBar confidence={0.85} sources={3} />}
//   >
//     {activeTab === 'properties' && <PropertiesList ... />}
//     {activeTab === 'links' && <LinksList ... />}
//   </SelectionPanel>
//
// ============================================================================

'use client';

import React, {
  useCallback, useEffect, useRef, useState,
  type ReactNode, type MouseEvent as ReactMouseEvent,
} from 'react';
import { X, Minus, Maximize2 } from 'lucide-react';
import styles from './SelectionPanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface SelectionPanelTab {
  id: string;
  label: string;
  icon?: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
  badge?: number;
  disabled?: boolean;
}

export interface SelectionPanelProps {
  /** Whether the panel is open */
  open: boolean;
  /** Close handler */
  onClose: () => void;

  // ── Header ──
  /** Main title (e.g. object name) */
  title?: string;
  /** Subtitle (e.g. truncated ID, description) */
  subtitle?: string;
  /** Type badge label (e.g. "Location", "Person") */
  typeName?: string;
  /** Type badge color */
  typeColor?: string;
  /** Type badge icon (emoji or string) */
  typeIcon?: string;

  // ── Tabs ──
  /** Tab definitions — if empty, tab bar is hidden */
  tabs?: SelectionPanelTab[];
  /** Currently active tab ID */
  activeTab?: string;
  /** Tab change handler */
  onTabChange?: (tabId: string) => void;

  // ── Slots ──
  /** Extra buttons in the header (ReactNode) */
  headerActions?: ReactNode;
  /** Fixed footer content (ReactNode) */
  footer?: ReactNode;
  /** Main scrollable body content */
  children?: ReactNode;

  // ── Theme ──
  darkMode: boolean;

  // ── Options ──
  /** Initial width in px (default 420) */
  initialWidth?: number;
  /** Allow resize via drag handle (default true) */
  resizable?: boolean;
  /** Minimum width in px (default 300) */
  minWidth?: number;
  /** Maximum width in px (default 700) */
  maxWidth?: number;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function SelectionPanel({
  open,
  onClose,
  title,
  subtitle,
  typeName,
  typeColor = '#607D8B',
  typeIcon,
  tabs,
  activeTab,
  onTabChange,
  headerActions,
  footer,
  children,
  darkMode,
  initialWidth = 420,
  resizable = true,
  minWidth = 300,
  maxWidth = 700,
}: SelectionPanelProps) {
  const theme = darkMode ? 'dark' : 'light';
  const [width, setWidth] = useState(initialWidth);
  const [dragging, setDragging] = useState(false);
  const dragStartX = useRef(0);
  const dragStartW = useRef(0);

  // ── ESC to close ──
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  // ── Resize drag ──
  const handleResizeStart = useCallback((e: ReactMouseEvent) => {
    e.preventDefault();
    setDragging(true);
    dragStartX.current = e.clientX;
    dragStartW.current = width;
  }, [width]);

  useEffect(() => {
    if (!dragging) return;
    const handleMove = (e: globalThis.MouseEvent) => {
      const delta = dragStartX.current - e.clientX;
      const next = Math.max(minWidth, Math.min(maxWidth, dragStartW.current + delta));
      setWidth(next);
    };
    const handleUp = () => setDragging(false);
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
    return () => {
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleUp);
    };
  }, [dragging, minWidth, maxWidth]);

  // ── Tab bar has content? ──
  const hasTabs = tabs && tabs.length > 0;

  return (
    <div
      className={`${styles.backdrop} ${open ? styles.open : ''}`}
      style={{ width }}
    >
      <div className={`${styles.panel} ${styles[theme]}`}>
        {/* Resize handle */}
        {resizable && (
          <div
            className={`${styles.resizeHandle} ${dragging ? styles.dragging : ''}`}
            onMouseDown={handleResizeStart}
          />
        )}

        {/* ═══ HEADER ═══ */}
        <div className={`${styles.header} ${styles[theme]}`}>
          {/* Type badge */}
          {typeName && (
            <div
              className={styles.typeBadge}
              style={{
                background: `${typeColor}15`,
                border: `1px solid ${typeColor}30`,
                color: typeColor,
              }}
            >
              <span className={styles.typeDot} style={{ background: typeColor }} />
              {typeIcon && <span>{typeIcon}</span>}
              {typeName}
            </div>
          )}

          {/* Title + subtitle */}
          <div className={styles.titleArea}>
            {title && (
              <h3 className={`${styles.title} ${styles[theme]}`}>
                {title}
              </h3>
            )}
            {subtitle && (
              <span className={`${styles.subtitle} ${styles[theme]}`}>
                {subtitle}
              </span>
            )}
          </div>

          {/* Header actions (injected by parent) */}
          <div className={styles.headerActions}>
            {headerActions}
            <button
              className={`${styles.headerBtn} ${styles[theme]}`}
              onClick={onClose}
              title="Close panel"
              aria-label="Close selection panel"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* ═══ TAB BAR ═══ */}
        {hasTabs && (
          <div className={`${styles.tabBar} ${styles[theme]}`}>
            {tabs!.map(tab => {
              const isActive = activeTab === tab.id;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  className={`${styles.tab} ${styles[theme]} ${isActive ? styles.active : ''}`}
                  onClick={() => onTabChange?.(tab.id)}
                  disabled={tab.disabled}
                  style={{
                    borderBottomColor: isActive ? typeColor : 'transparent',
                  }}
                >
                  {Icon && <Icon size={13} style={{ opacity: isActive ? 1 : 0.5 }} />}
                  {tab.label}
                  {tab.badge !== undefined && tab.badge > 0 && (
                    <span
                      className={styles.tabBadge}
                      style={{
                        background: isActive ? `${typeColor}20` : (darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)'),
                        color: isActive ? typeColor : (darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)'),
                      }}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* ═══ BODY (scrollable, content via children) ═══ */}
        <div className={`${styles.body} ${styles[theme]}`}>
          {children}
        </div>

        {/* ═══ FOOTER (optional, injected by parent) ═══ */}
        {footer && (
          <div className={`${styles.footer} ${styles[theme]}`}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

// Types are exported inline with the interface declarations above.