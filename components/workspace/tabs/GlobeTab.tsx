// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/GlobeTab.tsx — v1.1
// ═══════════════════════════════════════════════════════════════════
// Renders DeckGlobeEngine directly as a standalone workspace tab.
// Uses regular import — parent WorkspaceShell already lazy-loads this
// tab via dynamic(). Nested dynamic() causes React element type errors.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { Loader2, AlertTriangle, RefreshCw } from 'lucide-react';
import DeckGlobeEngine from '@/components/dashboard/map/graph/three/DeckGlobeEngine';

// ============================================================================
// TYPE DEFAULTS (same as ViewportSwitch)
// ============================================================================

const TYPE_COLORS: Record<string, string> = {
  person: '#4FC3F7', company: '#66BB6A', product: '#FFA726',
  transaction: '#AB47BC', document: '#78909C', event: '#EC407A',
  location: '#26A69A', supplier: '#8D6E63', employee: '#5C6BC0',
  metric: '#90A4AE', project: '#7E57C2', asset: '#FF7043',
};

const TYPE_ICONS: Record<string, string> = {
  person: '⬡', company: '⬢', product: '◈', transaction: '◇',
  document: '▣', event: '◉', location: '◎', supplier: '⬟', employee: '⬡',
  metric: '▢', project: '⬠', asset: '◆',
};

function getTypeColor(typeId: string, types: any[]): string {
  return types.find((t: any) => t.id === typeId)?.color || TYPE_COLORS[typeId] || '#607D8B';
}

function getTypeIcon(typeId: string, types: any[]): string {
  return types.find((t: any) => t.id === typeId)?.icon || TYPE_ICONS[typeId] || '◇';
}

function getTypeName(typeId: string, types: any[]): string {
  return types.find((t: any) => t.id === typeId)?.display_name || typeId || 'untyped';
}

// ============================================================================
// DATA TRANSFORMERS
// ============================================================================

interface GlobeEntity {
  id: string; name: string; lat: number; lng: number;
  typeId: string; typeName: string; typeColor: string; typeIcon: string;
  confidence: number; connectionCount: number;
  properties: Record<string, any>;
  trail?: Array<{ lat: number; lng: number; timestamp: number }>;
}

interface GlobeConnection {
  id: string; sourceId: string; targetId: string;
  relationship: string; strength: number; color: string;
}

function objectsToGlobeEntities(objects: any[], links: any[], ontologyTypes: any[]): GlobeEntity[] {
  const connCounts = new Map<string, number>();
  for (const link of links) {
    connCounts.set(link.source_object_id, (connCounts.get(link.source_object_id) || 0) + 1);
    connCounts.set(link.target_object_id, (connCounts.get(link.target_object_id) || 0) + 1);
  }
  return objects
    .filter(obj => {
      const p = obj.properties || {};
      return (p.latitude && p.longitude) || (p.lat && p.lng);
    })
    .map(obj => {
      const p = obj.properties || {};
      const lat = parseFloat(p.latitude ?? p.lat);
      const lng = parseFloat(p.longitude ?? p.lng);
      let trail: GlobeEntity['trail'];
      const rawTrail = p.trail || p.migration_path || p.route;
      if (Array.isArray(rawTrail)) {
        trail = rawTrail
          .filter((pt: any) => pt.lat !== undefined && pt.lng !== undefined)
          .map((pt: any) => ({ lat: +pt.lat, lng: +pt.lng, timestamp: pt.timestamp || 0 }));
      }
      return {
        id: obj.id, name: obj.name, lat, lng,
        typeId: obj.type_id, typeName: getTypeName(obj.type_id, ontologyTypes),
        typeColor: getTypeColor(obj.type_id, ontologyTypes),
        typeIcon: getTypeIcon(obj.type_id, ontologyTypes),
        confidence: obj.confidence, connectionCount: connCounts.get(obj.id) || 0,
        properties: p, trail,
      };
    });
}

function linksToGlobeConnections(links: any[], entityIds: Set<string>, types: any[], objects: any[]): GlobeConnection[] {
  return links
    .filter(l => entityIds.has(l.source_object_id) && entityIds.has(l.target_object_id))
    .map(l => {
      const src = objects.find((o: any) => o.id === l.source_object_id);
      return {
        id: l.id, sourceId: l.source_object_id, targetId: l.target_object_id,
        relationship: l.relationship, strength: l.strength,
        color: src ? getTypeColor(src.type_id, types) : '#4FC3F7',
      };
    });
}

// ============================================================================
// GLOBE TAB
// ============================================================================

// Memoize DeckGlobeEngine to prevent full remount on darkMode change.
// DeckGL internally can handle basemap style changes without destroying
// the GlobeView projection — but only if the component is NOT unmounted.
const StableGlobe = React.memo(function StableGlobe({ entities, connections, darkMode, selectedEntityId, onSelectEntity }: {
  entities: GlobeEntity[]; connections: GlobeConnection[];
  darkMode: boolean; selectedEntityId: string | null;
  onSelectEntity: (id: string) => void;
}) {
  return (
    <DeckGlobeEngine
      entities={entities}
      connections={connections}
      darkMode={darkMode}
      selectedEntityId={selectedEntityId}
      onSelectEntity={onSelectEntity}
    />
  );
}, (prev, next) => {
  // Only re-render if data actually changed — NOT on darkMode alone.
  // DeckGlobeEngine should handle darkMode style update internally.
  // If it doesn't, we let it through but at least avoid unmount/remount.
  return (
    prev.entities === next.entities &&
    prev.connections === next.connections &&
    prev.darkMode === next.darkMode &&
    prev.selectedEntityId === next.selectedEntityId &&
    prev.onSelectEntity === next.onSelectEntity
  );
});

export default function GlobeTab() {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const ws = useWorkspace();
  const userId = user?.id;

  const [objects, setObjects] = useState<any[]>([]);
  const [links, setLinks] = useState<any[]>([]);
  const [ontologyTypes, setOntologyTypes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!userId) return;
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/data-map/graph?ontology=true', { headers: { 'X-User-Id': userId } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Unknown error');
      setObjects(json.data.objects || []);
      setLinks(json.data.links || []);
      setOntologyTypes(json.data.ontology?.types || []);
    } catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  }, [userId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const globeEntities = useMemo(() => objectsToGlobeEntities(objects, links, ontologyTypes), [objects, links, ontologyTypes]);
  const globeEntityIds = useMemo(() => new Set(globeEntities.map(e => e.id)), [globeEntities]);
  const globeConnections = useMemo(() => linksToGlobeConnections(links, globeEntityIds, ontologyTypes, objects), [links, globeEntityIds, ontologyTypes, objects]);

  const handleSelectEntity = useCallback((entityId: string) => {
    if (!entityId) { setSelectedEntityId(null); return; }
    setSelectedEntityId(entityId);
    const obj = objects.find((o: any) => o.id === entityId);
    if (obj) ws.openObject(obj.id, obj.name, getTypeName(obj.type_id, ontologyTypes), getTypeColor(obj.type_id, ontologyTypes));
  }, [objects, ontologyTypes, ws]);

  // ── Loading ──
  if (loading && objects.length === 0) {
    return (
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
        <Loader2 size={28} style={{ color: '#26A69A', animation: 'spin 1s linear infinite' }} />
        <div style={{ fontSize: 14, fontWeight: 500, color: darkMode ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.35)' }}>Loading globe…</div>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  // ── Error ──
  if (error && objects.length === 0) {
    return (
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
        <AlertTriangle size={28} style={{ color: '#ef4444' }} />
        <div style={{ fontSize: 14, fontWeight: 500, color: darkMode ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.5)' }}>Failed to load</div>
        <button onClick={fetchData} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 9, border: 'none', cursor: 'pointer', background: '#26A69A', color: '#fff', fontSize: 13, fontWeight: 550, fontFamily: 'inherit' }}>
          <RefreshCw size={14} /> Retry
        </button>
      </div>
    );
  }

  // ── No locatable entities ──
  if (!loading && globeEntities.length === 0) {
    return (
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.2"
          style={{ width: 36, height: 36, color: darkMode ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.1)' }}>
          <circle cx="10" cy="10" r="8"/><path d="M2 10h16"/>
          <path d="M10 2a14 14 0 0 1 3.5 8 14 14 0 0 1-3.5 8 14 14 0 0 1-3.5-8A14 14 0 0 1 10 2z"/>
        </svg>
        <div style={{ fontSize: 14, fontWeight: 550, color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.3)' }}>
          No locatable entities
        </div>
        <div style={{ fontSize: 12, color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)', textAlign: 'center', maxWidth: 280 }}>
          Entities need latitude/longitude properties to appear on the globe.
        </div>
      </div>
    );
  }

  // ── Globe ──
  return (
    <div style={{ height: '100%', position: 'relative' }}>
      <div style={{
        position: 'absolute', top: 12, right: 12, zIndex: 10,
        padding: '6px 12px', borderRadius: 8,
        background: 'rgba(10,10,12,0.7)', backdropFilter: 'blur(12px)',
        border: '1px solid rgba(255,255,255,0.06)',
        fontSize: 11.5, fontWeight: 500, color: 'rgba(255,255,255,0.5)',
        display: 'flex', alignItems: 'center', gap: 8,
      }}>
        <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#26A69A' }} />
        {globeEntities.length} on globe · {globeConnections.length} links
      </div>
      <StableGlobe
        entities={globeEntities}
        connections={globeConnections}
        darkMode={darkMode}
        selectedEntityId={selectedEntityId}
        onSelectEntity={handleSelectEntity}
      />
    </div>
  );
}