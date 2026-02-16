// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/GraphTab.tsx — v6.0
// ═══════════════════════════════════════════════════════════════════
//
// v6.0: SelectionPanel now uses useObjectDetail for full data
//   ✅ Properties, Links, Timeline, Notes, Raw — all from API
//   ✅ Badge counts from useSelectionPanelData hook
//   ✅ No hardcoded/stub sections
//   ✅ Navigate links within the panel (re-selects in graph)
//   ✅ Open in full ObjectTab via header action
//   ✅ All v5.0 features preserved (toolbar, legend, sidebar)
//
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import GraphCanvas from '@/components/dashboard/map/graph/GraphCanvas';
import { SelectionPanel, type SelectionPanelTab } from '@/components/dashboard/map/graph/panel';
import SelectionPanelContent, {
  useSelectionPanelData,
  type PanelSection,
} from '@/components/dashboard/map/graph/panel/SelectionPanelContent';
import {
  Loader2, RefreshCw, Network, Plus, AlertTriangle,
  Settings, Link2, Clock, MessageSquare, Code, ExternalLink, Copy,
} from 'lucide-react';

import {
  GraphToolbar as PalantirToolbar,
  GraphToolSidebar,
  GraphLegend,
  type ToolId,
  type ArrangeMode,
  type SidebarTool,
} from '@/components/dashboard/map/graph/toolbar';

// ============================================================================
// TYPES
// ============================================================================

interface GraphObject {
  id: string; type_id: string; name: string; description: string | null;
  category: string | null; confidence: number; source_count: number;
  created_at: string; updated_at: string; properties: Record<string, any>;
  tags: Array<{ tag: string; category: string }>;
}
interface GraphLink {
  id: string; source_object_id: string; target_object_id: string;
  relationship: string; strength: number;
  source_name: string | null; target_name: string | null;
}
interface OntologyType {
  id: string; display_name: string; description: string | null;
  icon: string | null; color: string | null; expected_properties: any[];
  instance_count: number; discovery_confidence: number;
  parent_type_id: string | null; implements_interfaces: string[]; is_system: boolean;
}

// ============================================================================
// DATA HOOK
// ============================================================================

function useGraphData(userId: string | undefined) {
  const [objects, setObjects] = useState<GraphObject[]>([]);
  const [links, setLinks] = useState<GraphLink[]>([]);
  const [ontologyTypes, setOntologyTypes] = useState<OntologyType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetch_ = useCallback(async () => {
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
    } catch (e: any) {
      console.error('[GraphTab] fetch error:', e);
      setError(e.message);
    } finally { setLoading(false); }
  }, [userId]);

  useEffect(() => { fetch_(); }, [fetch_]);
  return { objects, links, ontologyTypes, loading, error, refetch: fetch_ };
}

// ============================================================================
// PANEL TAB DEFINITIONS
// ============================================================================

const PANEL_TABS: SelectionPanelTab[] = [
  { id: 'properties', label: 'Properties', icon: Settings },
  { id: 'links', label: 'Links', icon: Link2 },
  { id: 'timeline', label: 'Timeline', icon: Clock },
  { id: 'annotations', label: 'Notes', icon: MessageSquare },
  { id: 'raw', label: 'Raw', icon: Code },
];

// ============================================================================
// MAIN
// ============================================================================

export default function GraphTab() {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const ws = useWorkspace();
  const userId = user?.id;
  const { objects, links, ontologyTypes, loading, error, refetch } = useGraphData(userId);

  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [panelSection, setPanelSection] = useState<PanelSection>('properties');

  // Toolbar state
  const [activeTool, setActiveTool] = useState<ToolId>('pointer');
  const [gridSnap, setGridSnap] = useState(false);
  const [arrangeMode, setArrangeMode] = useState<ArrangeMode>('auto');
  const [legendVisible, setLegendVisible] = useState(false);
  const [legendMinimized, setLegendMinimized] = useState(false);
  const [colorRulesVisible, setColorRulesVisible] = useState(false);
  const [sidebarTool, setSidebarTool] = useState<SidebarTool | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(new Set());

  // ── Derived: graph-level object info (for header) ──
  const selectedObject = useMemo(
    () => selectedObjectId ? objects.find(o => o.id === selectedObjectId) ?? null : null,
    [selectedObjectId, objects],
  );
  const selectedType = useMemo(
    () => selectedObject ? ontologyTypes.find(t => t.id === selectedObject.type_id) ?? null : null,
    [selectedObject, ontologyTypes],
  );

  // ── Panel data from useObjectDetail (for badge counts + content) ──
  const { badges } = useSelectionPanelData(selectedObjectId, userId);

  const panelOpen = !!selectedObjectId && !!selectedObject;
  const typeColor = selectedType?.color || '#607D8B';
  const typeName = selectedType?.display_name || selectedObject?.type_id || '';

  // ── Tabs with live badge counts ──
  const panelTabs = useMemo<SelectionPanelTab[]>(() => {
    return PANEL_TABS.map(t => {
      const count = badges[t.id as keyof typeof badges];
      return count > 0 ? { ...t, badge: count } : t;
    });
  }, [badges]);

  // ── Handlers ──
  const handleSelectObject = useCallback((obj: any) => {
    setSelectedObjectId(obj.id);
    setPanelSection('properties');
  }, []);

  const handleDeselectObject = useCallback(() => {
    setSelectedObjectId(null);
  }, []);

  const handleClosePanel = useCallback(() => {
    setSelectedObjectId(null);
  }, []);

  const handleNavigateToObject = useCallback((objectId: string, objectName?: string) => {
    // If the object exists in the graph, select it there
    const exists = objects.some(o => o.id === objectId);
    if (exists) {
      setSelectedObjectId(objectId);
      setPanelSection('properties');
    } else {
      // Object not in graph view — open in full tab
      ws.openObject(objectId, objectName || 'Entity');
    }
  }, [objects, ws]);

  const handleOpenInTab = useCallback(() => {
    if (selectedObject) {
      ws.openObject(selectedObject.id, selectedObject.name, typeName, typeColor);
    }
  }, [selectedObject, ws, typeName, typeColor]);

  // ── Toolbar dispatchers ──
  const handleFitView     = useCallback(() => window.dispatchEvent(new CustomEvent('graph:fit-view')), []);
  const handleExpandAll   = useCallback(() => window.dispatchEvent(new CustomEvent('graph:expand-all')), []);
  const handleCollapseAll = useCallback(() => window.dispatchEvent(new CustomEvent('graph:collapse-all')), []);
  const handleResetLayout = useCallback(() => window.dispatchEvent(new CustomEvent('graph:reset-layout')), []);
  const handleScreenshot  = useCallback(() => window.dispatchEvent(new CustomEvent('graph:screenshot')), []);

  // ── Legend ──
  const legendTypes = useMemo(() => {
    const m = new Map<string, { id: string; name: string; color: string; icon: string; count: number; visible: boolean }>();
    for (const t of ontologyTypes) m.set(t.id, { id: t.id, name: t.display_name, color: t.color || '#607D8B', icon: t.icon || '○', count: 0, visible: !hiddenTypes.has(t.id) });
    for (const o of objects) {
      const tid = o.type_id || 'untyped';
      if (m.has(tid)) m.get(tid)!.count++;
      else m.set(tid, { id: tid, name: tid === 'untyped' ? 'Untyped' : tid, color: '#607D8B', icon: '○', count: 1, visible: !hiddenTypes.has(tid) });
    }
    return Array.from(m.values()).filter(t => t.count > 0).sort((a, b) => b.count - a.count);
  }, [ontologyTypes, objects, hiddenTypes]);

  const handleToggleType = useCallback((id: string) => {
    setHiddenTypes(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }, []);
  const handleShowAll = useCallback(() => setHiddenTypes(new Set()), []);
  const handleHideAll = useCallback(() => setHiddenTypes(new Set(legendTypes.map(t => t.id))), [legendTypes]);

  const selectedCount = selectedObjectId ? 1 : 0;
  const hasData = objects.length > 0;

  // ════════════════════════════════════════════════════════════════
  // LOADING / ERROR / EMPTY STATES
  // ════════════════════════════════════════════════════════════════

  if (loading && !hasData) return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
      <Loader2 size={28} style={{ color: '#06B6D4', animation: 'spin 1s linear infinite' }} />
      <div style={{ fontSize: 14, fontWeight: 500, color: darkMode ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.4)' }}>Loading knowledge graph…</div>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );

  if (error && !hasData) return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
      <AlertTriangle size={28} style={{ color: '#ef4444' }} />
      <div style={{ fontSize: 14, fontWeight: 500, color: darkMode ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.5)' }}>Failed to load graph</div>
      <div style={{ fontSize: 12, color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.3)', maxWidth: 300, textAlign: 'center' }}>{error}</div>
      <button onClick={refetch} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 9, border: 'none', cursor: 'pointer', background: '#06B6D4', color: '#fff', fontSize: 13, fontWeight: 550, fontFamily: 'inherit' }}>
        <RefreshCw size={14} /> Retry
      </button>
    </div>
  );

  if (!loading && !hasData) return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
      <div style={{ width: 56, height: 56, borderRadius: 18, background: 'rgba(6,182,212,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Network size={28} style={{ color: '#06B6D4' }} />
      </div>
      <div style={{ fontSize: 16, fontWeight: 600, color: darkMode ? '#ddd' : '#333' }}>No entities yet</div>
      <div style={{ fontSize: 12.5, color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)', maxWidth: 280, textAlign: 'center', lineHeight: 1.5 }}>
        Connect an integration or create entities to see your knowledge graph.
      </div>
      <button onClick={() => ws.openTab({ id: 'integrations', type: 'integrations', label: 'Integrations' })} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 9, border: 'none', cursor: 'pointer', marginTop: 4, background: '#06B6D4', color: '#fff', fontSize: 13, fontWeight: 550, fontFamily: 'inherit' }}>
        <Plus size={14} /> Connect Integration
      </button>
    </div>
  );

  // ════════════════════════════════════════════════════════════════
  // MAIN RENDER
  // ════════════════════════════════════════════════════════════════

  return (
    <div style={{ height: '100%', position: 'relative' }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>

      {/* ═══ TOOLBAR ═══ */}
      {hasData && (
        <PalantirToolbar
          activeTool={activeTool} onToolChange={setActiveTool}
          canUndo={false} canRedo={false} onUndo={() => {}} onRedo={() => {}}
          gridSnap={gridSnap} onToggleGridSnap={() => setGridSnap(v => !v)}
          graphSearch={searchQuery} onGraphSearchChange={setSearchQuery}
          arrangeMode={arrangeMode} onArrangeModeChange={setArrangeMode}
          legendVisible={legendVisible} onToggleLegend={() => setLegendVisible(v => !v)}
          colorRulesVisible={colorRulesVisible} onToggleColorRules={() => setColorRulesVisible(v => !v)}
          presets={[]} activePreset={null} onPresetChange={() => {}} onPresetPrev={() => {}} onPresetNext={() => {}}
          onExpandAll={handleExpandAll} onCollapseAll={handleCollapseAll}
          onRemoveSelected={() => {}} onFitView={handleFitView} onResetLayout={handleResetLayout}
          darkMode={darkMode} entityCount={objects.length} selectedCount={selectedCount}
          linkCount={links.length} typeFilter={typeFilter} onTypeFilterChange={setTypeFilter}
          ontologyTypes={ontologyTypes} onRefresh={refetch} refreshing={loading}
        />
      )}

      {/* ═══ GRAPH CANVAS ═══ */}
      <GraphCanvas
        objects={objects} links={links} ontologyTypes={ontologyTypes}
        darkMode={darkMode} selectedObjectId={selectedObjectId}
        searchQuery={searchQuery} typeFilter={typeFilter}
        onSelectObject={handleSelectObject} onDeselectObject={handleDeselectObject}
      />

      {/* ═══ SELECTION PANEL ═══ */}
      <SelectionPanel
        open={panelOpen}
        onClose={handleClosePanel}
        title={selectedObject?.name}
        subtitle={selectedObjectId ? `ID: ${selectedObjectId.slice(0, 8)}…` : undefined}
        typeName={typeName}
        typeColor={typeColor}
        typeIcon={selectedType?.icon || undefined}
        tabs={panelTabs}
        activeTab={panelSection}
        onTabChange={(id) => setPanelSection(id as PanelSection)}
        darkMode={darkMode}
        headerActions={
          <>
            <button
              onClick={() => selectedObjectId && navigator.clipboard.writeText(selectedObjectId)}
              title="Copy ID"
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                width: 28, height: 28, borderRadius: 7, border: 'none',
                cursor: 'pointer', background: 'transparent',
                color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.3)',
              }}
            >
              <Copy size={13} />
            </button>
            <button
              onClick={handleOpenInTab}
              title="Open in full tab"
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                width: 28, height: 28, borderRadius: 7, border: 'none',
                cursor: 'pointer', background: 'transparent',
                color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.3)',
              }}
            >
              <ExternalLink size={13} />
            </button>
          </>
        }
        footer={selectedObject ? (
          <div style={{
            display: 'flex', gap: 12, fontSize: 11, fontWeight: 450,
            color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)',
          }}>
            <span>Confidence: {Math.round((selectedObject.confidence || 0) * 100)}%</span>
            <span>·</span>
            <span>{selectedObject.source_count || 0} sources</span>
            <span>·</span>
            <span>{(selectedObject.tags || []).length} tags</span>
          </div>
        ) : undefined}
      >
        {/* ═══ DYNAMIC CONTENT (from useObjectDetail) ═══ */}
        {selectedObjectId && userId && (
          <SelectionPanelContent
            objectId={selectedObjectId}
            userId={userId}
            activeSection={panelSection}
            darkMode={darkMode}
            typeColor={typeColor}
            onNavigate={handleNavigateToObject}
            onOpenInTab={() => handleOpenInTab()}
          />
        )}
      </SelectionPanel>

      {/* ═══ SIDEBAR ═══ */}
      {hasData && (
        <GraphToolSidebar
          activeTool={sidebarTool} onToolChange={setSidebarTool}
          onSearchFocus={() => setActiveTool('search')} onFilterOpen={() => {}} onInspectToggle={() => {}}
          onPathFindStart={() => window.dispatchEvent(new CustomEvent('graph:path-find'))}
          onExpandAll={handleExpandAll} onCollapseAll={handleCollapseAll} onScreenshot={handleScreenshot}
          searchResultCount={searchQuery ? objects.length : 0}
          activeFilterCount={(typeFilter ? 1 : 0) + hiddenTypes.size}
          pathActive={false} collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed(v => !v)} darkMode={darkMode}
        />
      )}

      {/* ═══ LEGEND ═══ */}
      {hasData && (
        <GraphLegend
          types={legendTypes} activeFilter={typeFilter}
          onFilterType={setTypeFilter} onToggleTypeVisibility={handleToggleType}
          onShowAll={handleShowAll} onHideAll={handleHideAll}
          visible={legendVisible} onClose={() => setLegendVisible(false)}
          minimized={legendMinimized} onToggleMinimize={() => setLegendMinimized(v => !v)}
          darkMode={darkMode} totalEntities={objects.length}
        />
      )}
    </div>
  );
}