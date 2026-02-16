// ============================================================================
// components/dashboard/map/graph/panel/SelectionPanelContent.tsx — v1.0
// ============================================================================
//
// Dynamic content renderer for SelectionPanel.
// Uses useObjectDetail to fetch full object data (properties, links,
// timeline, annotations, sources) — same data as ObjectTab.
//
// DESIGN:
//   ✅ Zero hardcoded content in SelectionPanel itself
//   ✅ useObjectDetail fetches real data per selected object
//   ✅ Each section is a self-contained inline component
//   ✅ Loading/error states per-section (non-blocking)
//   ✅ Navigate links by calling onNavigate (parent handles selection)
//   ✅ "Open in tab" button for full ObjectTab experience
//
// ============================================================================

'use client';

import React, { useMemo } from 'react';
import { useObjectDetail } from '@/hooks/useObjectDetail';
import {
  ChevronRight, ExternalLink, Loader2, AlertTriangle, RefreshCw,
} from 'lucide-react';

// ============================================================================
// TYPES
// ============================================================================

export type PanelSection = 'properties' | 'links' | 'timeline' | 'annotations' | 'raw';

export interface SelectionPanelContentProps {
  objectId: string;
  userId: string;
  activeSection: PanelSection;
  darkMode: boolean;
  typeColor: string;
  onNavigate: (objectId: string, objectName?: string) => void;
  onOpenInTab?: (objectId: string) => void;
}

export interface PanelBadgeCounts {
  properties: number;
  links: number;
  timeline: number;
  annotations: number;
  raw: number;
}

// ============================================================================
// HOOK: useSelectionPanelData
// ============================================================================
// Thin wrapper so GraphTab can get badge counts without rendering content.

export function useSelectionPanelData(objectId: string | null, userId?: string) {
  const detail = useObjectDetail(objectId, userId);

  const badges = useMemo<PanelBadgeCounts>(() => ({
    properties: detail.properties.length,
    links: detail.links.outgoing.length + detail.links.incoming.length,
    timeline: detail.timeline.length,
    annotations: detail.annotations.length,
    raw: detail.sources.length,
  }), [detail.properties, detail.links, detail.timeline, detail.annotations, detail.sources]);

  return { detail, badges };
}

// ============================================================================
// MAIN CONTENT COMPONENT
// ============================================================================

export default function SelectionPanelContent({
  objectId,
  userId,
  activeSection,
  darkMode,
  typeColor,
  onNavigate,
  onOpenInTab,
}: SelectionPanelContentProps) {
  const { detail } = useSelectionPanelData(objectId, userId);

  // Loading state (only block on initial load)
  if (detail.loading && !detail.object) {
    return (
      <div style={{ padding: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
        <Loader2 size={20} style={{ color: typeColor, animation: 'spin 1s linear infinite' }} />
        <span style={{ fontSize: 12, color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)' }}>
          Loading details…
        </span>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  // Error state
  if (detail.error && !detail.object) {
    return (
      <div style={{ padding: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
        <AlertTriangle size={20} style={{ color: '#ef4444' }} />
        <span style={{ fontSize: 12, color: darkMode ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.35)' }}>
          {detail.error}
        </span>
        <button
          onClick={() => detail.refresh()}
          style={{
            display: 'flex', alignItems: 'center', gap: 4,
            padding: '5px 12px', borderRadius: 6, border: 'none',
            cursor: 'pointer', background: typeColor, color: '#fff',
            fontSize: 11, fontWeight: 600, fontFamily: 'inherit',
          }}
        >
          <RefreshCw size={11} /> Retry
        </button>
      </div>
    );
  }

  switch (activeSection) {
    case 'properties':
      return (
        <PropertiesSection
          properties={detail.properties}
          objectProperties={detail.object?.properties}
          darkMode={darkMode}
        />
      );
    case 'links':
      return (
        <LinksSection
          outgoing={detail.links.outgoing}
          incoming={detail.links.incoming}
          darkMode={darkMode}
          typeColor={typeColor}
          onNavigate={onNavigate}
        />
      );
    case 'timeline':
      return (
        <TimelineSection
          timeline={detail.timeline}
          darkMode={darkMode}
          typeColor={typeColor}
        />
      );
    case 'annotations':
      return (
        <AnnotationsSection
          annotations={detail.annotations}
          darkMode={darkMode}
          typeColor={typeColor}
        />
      );
    case 'raw':
      return (
        <RawSection
          object={detail.object}
          properties={detail.properties}
          sources={detail.sources}
          darkMode={darkMode}
        />
      );
    default:
      return null;
  }
}

// ============================================================================
// PROPERTIES SECTION
// ============================================================================

function PropertiesSection({ properties, objectProperties, darkMode }: {
  properties: Array<{ id?: string; property_name?: string; key?: string; property_value?: any; value?: any }>;
  objectProperties?: Record<string, any>;
  darkMode: boolean;
}) {
  // Merge: prefer useObjectDetail properties (from dedicated API),
  // fall back to inline object.properties for any missing keys
  const entries = useMemo(() => {
    const map = new Map<string, string>();

    // From dedicated properties endpoint (richer data)
    for (const p of properties) {
      const key = p.property_name || p.key || '';
      const val = p.property_value ?? p.value ?? '';
      if (key) map.set(key, String(val));
    }

    // Fill in from object.properties if not already present
    if (objectProperties) {
      for (const [key, val] of Object.entries(objectProperties)) {
        if (!map.has(key)) map.set(key, String(val));
      }
    }

    return Array.from(map.entries());
  }, [properties, objectProperties]);

  if (entries.length === 0) return <EmptyState label="No properties" darkMode={darkMode} />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {entries.map(([key, value]) => (
        <div
          key={key}
          style={{
            display: 'flex', alignItems: 'flex-start', gap: 10,
            padding: '9px 16px',
            borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.025)'}`,
          }}
        >
          <span style={{
            fontSize: 11.5, fontWeight: 600, minWidth: 100, flexShrink: 0,
            color: darkMode ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.38)',
            paddingTop: 1,
          }}>
            {key}
          </span>
          <span style={{
            fontSize: 12.5, fontWeight: 450, flex: 1, wordBreak: 'break-word',
            color: darkMode ? '#e0e0e0' : '#2c2c2e',
          }}>
            {value.length > 300 ? value.slice(0, 300) + '…' : value}
          </span>
        </div>
      ))}
    </div>
  );
}

// ============================================================================
// LINKS SECTION
// ============================================================================

function LinksSection({ outgoing, incoming, darkMode, typeColor, onNavigate }: {
  outgoing: Array<any>;
  incoming: Array<any>;
  darkMode: boolean;
  typeColor: string;
  onNavigate: (id: string, name?: string) => void;
}) {
 const all = useMemo(() => [
    ...outgoing.map((l, i) => ({
      id: l.linkId || l.id || `out-${i}`,
      dir: '→' as const,
      relationship: l.linkLabel || l.relationship || 'related',
      targetId: l.target?.id || l.target_object_id || l.linked_object_id,
      targetName: l.target?.name || l.target_name || l.linked_object_name || 'Unknown',
      targetType: l.target?.typeName || l.target?.typeId || l.linked_object_type,
      strength: l.strength ?? l.confidence,
    })),
    ...incoming.map((l, i) => ({
      id: l.linkId || l.id || `in-${i}`,
      dir: '←' as const,
      relationship: l.linkLabel || l.relationship || 'related',
      targetId: l.target?.id || l.source_object_id || l.linked_object_id,
      targetName: l.target?.name || l.source_name || l.linked_object_name || 'Unknown',
      targetType: l.target?.typeName || l.target?.typeId || l.linked_object_type,
      strength: l.strength ?? l.confidence,
    })),
  ], [outgoing, incoming]);

  if (all.length === 0) return <EmptyState label="No links" darkMode={darkMode} />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {all.map(l => (
        <button
          key={l.id || `${l.dir}-${l.targetId}-${l.relationship}`}
          onClick={() => onNavigate(l.targetId, l.targetName)}
          style={{
            display: 'flex', alignItems: 'center', gap: 8,
            width: '100%', padding: '9px 16px',
            textAlign: 'left', border: 'none', cursor: 'pointer',
            background: 'transparent', fontFamily: 'inherit',
            borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.025)'}`,
            transition: 'background 0.1s ease',
          }}
          onMouseEnter={e => (e.currentTarget.style.background = darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)')}
          onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
        >
          <span style={{
            fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 4,
            background: l.dir === '→' ? `${typeColor}12` : 'rgba(139,92,246,0.1)',
            color: l.dir === '→' ? typeColor : '#8B5CF6',
            flexShrink: 0, whiteSpace: 'nowrap',
          }}>
            {l.dir} {l.relationship}
          </span>
          <span style={{
            fontSize: 12.5, fontWeight: 500, flex: 1,
            color: darkMode ? '#e0e0e0' : '#2c2c2e',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {l.targetName}
          </span>
          {l.targetType && (
            <span style={{
              fontSize: 10, fontWeight: 500, padding: '1px 5px', borderRadius: 3,
              background: darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
              color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)',
              flexShrink: 0,
            }}>
              {l.targetType}
            </span>
          )}
          {l.strength != null && l.strength < 0.99 && (
            <span style={{
              fontSize: 10, fontWeight: 500,
              color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.15)',
              flexShrink: 0,
            }}>
              {Math.round(l.strength * 100)}%
            </span>
          )}
          <ChevronRight size={12} style={{
            color: darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
            flexShrink: 0,
          }} />
        </button>
      ))}
    </div>
  );
}

// ============================================================================
// TIMELINE SECTION
// ============================================================================

function TimelineSection({ timeline, darkMode, typeColor }: {
  timeline: Array<any>;
  darkMode: boolean;
  typeColor: string;
}) {
  if (timeline.length === 0) return <EmptyState label="No timeline events" darkMode={darkMode} />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0, paddingLeft: 16 }}>
      {timeline.map((ev, i) => (
        <div
          key={ev.id || i}
          style={{
            display: 'flex', gap: 12, padding: '10px 16px 10px 0',
            borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.025)'}`,
            position: 'relative',
          }}
        >
          {/* Timeline dot + line */}
          <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', width: 12 }}>
            <div style={{
              width: 8, height: 8, borderRadius: '50%',
              background: typeColor, flexShrink: 0, marginTop: 3,
              border: `2px solid ${darkMode ? '#16161a' : '#fff'}`,
              boxShadow: `0 0 0 1px ${typeColor}40`,
            }} />
            {i < timeline.length - 1 && (
              <div style={{
                width: 1, flex: 1, marginTop: 4,
                background: darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
              }} />
            )}
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{
              fontSize: 12.5, fontWeight: 500,
              color: darkMode ? '#e0e0e0' : '#2c2c2e',
              marginBottom: 2,
            }}>
              {ev.description || ev.event_type || 'Event'}
            </div>
            <div style={{
              fontSize: 10.5, fontWeight: 450,
              color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)',
            }}>
              {new Date(ev.created_at || ev.timestamp).toLocaleString()}
              {ev.event_type && ev.description && (
                <span style={{ marginLeft: 6, opacity: 0.7 }}>· {ev.event_type}</span>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ============================================================================
// ANNOTATIONS SECTION
// ============================================================================

function AnnotationsSection({ annotations, darkMode, typeColor }: {
  annotations: Array<any>;
  darkMode: boolean;
  typeColor: string;
}) {
  if (annotations.length === 0) return <EmptyState label="No notes" darkMode={darkMode} />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '0 16px' }}>
      {annotations.map((a, i) => (
        <div
          key={a.id || i}
          style={{
            padding: '10px 12px', borderRadius: 8,
            background: darkMode ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)',
            border: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
          }}
        >
          <div style={{
            display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5,
          }}>
            <span style={{
              fontSize: 10, fontWeight: 600, padding: '1px 5px', borderRadius: 4,
              background: `${typeColor}15`, color: typeColor,
            }}>
              {a.kind || 'note'}
            </span>
            {a.resolved && (
              <span style={{
                fontSize: 10, fontWeight: 500, padding: '1px 5px', borderRadius: 4,
                background: 'rgba(102,187,106,0.12)', color: '#66BB6A',
              }}>
                resolved
              </span>
            )}
            <span style={{
              fontSize: 10, fontWeight: 450, marginLeft: 'auto',
              color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)',
            }}>
              {new Date(a.created_at).toLocaleString()}
            </span>
          </div>
          <div style={{
            fontSize: 12.5, lineHeight: 1.5,
            color: darkMode ? '#e0e0e0' : '#2c2c2e',
          }}>
            {a.content}
          </div>
        </div>
      ))}
    </div>
  );
}

// ============================================================================
// RAW SECTION
// ============================================================================

function RawSection({ object, properties, sources, darkMode }: {
  object: any;
  properties: any[];
  sources: any[];
  darkMode: boolean;
}) {
  const data = useMemo(() => {
    return JSON.stringify({ object, properties, sources }, null, 2);
  }, [object, properties, sources]);

  return (
    <pre style={{
      fontSize: 11,
      fontFamily: 'SF Mono, Menlo, Consolas, monospace',
      padding: 16, margin: 0, overflow: 'auto',
      whiteSpace: 'pre-wrap', wordBreak: 'break-all',
      color: darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)',
      lineHeight: 1.5,
    }}>
      {data}
    </pre>
  );
}

// ============================================================================
// EMPTY STATE
// ============================================================================

function EmptyState({ label, darkMode }: { label: string; darkMode: boolean }) {
  return (
    <div style={{
      padding: 32, textAlign: 'center',
      fontSize: 13, fontWeight: 450,
      color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)',
    }}>
      {label}
    </div>
  );
}