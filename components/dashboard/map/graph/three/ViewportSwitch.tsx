// components/dashboard/map/graph/three/ViewportSwitch.tsx
// Canvas Compositor — decides 2D graph vs 3D globe vs 3D templates vs hybrid
// Reads ontology interfaces to auto-select the best visualization
// v2.1 — Step 8: positionFrames passthrough for real-time globe interpolation

'use client';

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import dynamic from 'next/dynamic';
import styles from './ViewportSwitch.module.css';
import { selectBestTemplate, type SelectorResult } from './templates/AISelector';
import type { TemplateEntity, TemplateConnection } from './templates/TemplateRegistry';

// Dynamic imports for heavy 3D components (avoid SSR + code-split)
const GraphCanvas = dynamic(() => import('../GraphCanvas'), { ssr: false });
const SceneViewport = dynamic(() => import('./SceneViewport'), { ssr: false });
const GlobeEngine = dynamic(() => import('./GlobeEngine'), { ssr: false });
const TemplateRenderer = dynamic(() => import('./templates/TemplateRenderer'), { ssr: false });

// ============================================================================
// TYPES
// ============================================================================

interface GraphObject {
  id: string;
  type_id: string;
  name: string;
  description: string | null;
  category: string | null;
  confidence: number;
  source_count: number;
  created_at: string;
  updated_at: string;
  properties: Record<string, any>;
  tags: Array<{ tag: string; category: string }>;
}

interface GraphLink {
  id: string;
  source_object_id: string;
  target_object_id: string;
  relationship: string;
  strength: number;
  source_name: string | null;
  target_name: string | null;
}

interface OntologyType {
  id: string;
  display_name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  expected_properties: any[];
  instance_count: number;
  discovery_confidence: number;
  parent_type_id: string | null;
  implements_interfaces: string[];
  is_system: boolean;
}

interface GlobeEntity {
  id: string;
  name: string;
  lat: number;
  lng: number;
  typeId: string;
  typeName: string;
  typeColor: string;
  typeIcon: string;
  confidence: number;
  connectionCount: number;
  properties: Record<string, any>;
  trail?: Array<{ lat: number; lng: number; timestamp: number }>;
}

interface GlobeConnection {
  id: string;
  sourceId: string;
  targetId: string;
  relationship: string;
  strength: number;
  color: string;
}

// ============================================================================
// VIEWPORT MODES
// ============================================================================

type ViewportMode = 'graph' | 'globe' | 'hybrid' | '3d';

interface ViewportAnalysis {
  recommended: ViewportMode;
  locatableCount: number;
  nonLocatableCount: number;
  locatableRatio: number;
  hasTrailData: boolean;
  reason: string;
  templateId?: string;       // which 3D template to use (if mode='3d')
  templateScore?: number;
}

// ============================================================================
// TYPE DEFAULTS
// ============================================================================

const TYPE_COLORS: Record<string, string> = {
  person: '#4FC3F7', company: '#66BB6A', product: '#FFA726',
  transaction: '#AB47BC', document: '#78909C', event: '#EC407A',
  location: '#26A69A', supplier: '#8D6E63', employee: '#5C6BC0',
};

const TYPE_ICONS: Record<string, string> = {
  person: '⬡', company: '⬢', product: '◈', transaction: '◇',
  document: '▣', event: '◉', location: '◎', supplier: '⬟', employee: '⬡',
};

function getTypeColor(typeId: string, types: OntologyType[]): string {
  const t = types.find(t => t.id === typeId);
  return t?.color || TYPE_COLORS[typeId] || '#607D8B';
}

function getTypeIcon(typeId: string, types: OntologyType[]): string {
  const t = types.find(t => t.id === typeId);
  return t?.icon || TYPE_ICONS[typeId] || '◇';
}

function getTypeName(typeId: string, types: OntologyType[]): string {
  const t = types.find(t => t.id === typeId);
  return t?.display_name || typeId || 'untyped';
}

// ============================================================================
// ANALYSIS ENGINE — decides viewport mode from ontology
// ============================================================================

function analyzeData(
  objects: GraphObject[],
  ontologyTypes: OntologyType[],
): ViewportAnalysis {
  // Build set of type IDs that implement 'locatable'
  const locatableTypeIds = new Set(
    ontologyTypes
      .filter(t => t.implements_interfaces?.includes('locatable'))
      .map(t => t.id)
  );

  // Count locatable entities (also check if properties contain lat/lng directly)
  let locatableCount = 0;
  let hasTrailData = false;

  for (const obj of objects) {
    const isLocatableType = locatableTypeIds.has(obj.type_id);
    const hasCoords = (
      obj.properties?.latitude !== undefined &&
      obj.properties?.longitude !== undefined
    ) || (
      obj.properties?.lat !== undefined &&
      obj.properties?.lng !== undefined
    );

    if (isLocatableType || hasCoords) {
      locatableCount++;
    }

    // Check for trail/migration data
    if (obj.properties?.trail || obj.properties?.migration_path || obj.properties?.route) {
      hasTrailData = true;
    }
  }

  const nonLocatableCount = objects.length - locatableCount;
  const locatableRatio = objects.length > 0 ? locatableCount / objects.length : 0;

  // Decision logic
  let recommended: ViewportMode;
  let reason: string;

  if (locatableCount === 0) {
    recommended = 'graph';
    reason = 'No locatable entities detected — using knowledge graph view';
  } else if (locatableRatio >= 0.7) {
    recommended = 'globe';
    reason = `${Math.round(locatableRatio * 100)}% of entities are locatable — using 3D globe view`;
  } else if (locatableCount >= 3) {
    recommended = 'hybrid';
    reason = `Mixed data: ${locatableCount} locatable + ${nonLocatableCount} graph entities — using hybrid view`;
  } else {
    recommended = 'graph';
    reason = `Only ${locatableCount} locatable entities — defaulting to graph view`;
  }

  return {
    recommended,
    locatableCount,
    nonLocatableCount,
    locatableRatio,
    hasTrailData,
    reason,
  };
}

// ============================================================================
// DATA TRANSFORMERS — convert graph data to globe format
// ============================================================================

function objectsToGlobeEntities(
  objects: GraphObject[],
  links: GraphLink[],
  ontologyTypes: OntologyType[],
): GlobeEntity[] {
  // Connection count per entity
  const connCounts = new Map<string, number>();
  for (const link of links) {
    connCounts.set(link.source_object_id, (connCounts.get(link.source_object_id) || 0) + 1);
    connCounts.set(link.target_object_id, (connCounts.get(link.target_object_id) || 0) + 1);
  }

  return objects
    .filter(obj => {
      const p = obj.properties;
      return (p?.latitude && p?.longitude) || (p?.lat && p?.lng);
    })
    .map(obj => {
      const p = obj.properties;
      const lat = parseFloat(p.latitude ?? p.lat);
      const lng = parseFloat(p.longitude ?? p.lng);

      // Parse trail data if available
      let trail: Array<{ lat: number; lng: number; timestamp: number }> | undefined;
      const rawTrail = p.trail || p.migration_path || p.route;
      if (Array.isArray(rawTrail)) {
        trail = rawTrail
          .filter((pt: any) => pt.lat !== undefined && pt.lng !== undefined)
          .map((pt: any) => ({
            lat: parseFloat(pt.lat),
            lng: parseFloat(pt.lng),
            timestamp: pt.timestamp || 0,
          }));
      }

      return {
        id: obj.id,
        name: obj.name,
        lat,
        lng,
        typeId: obj.type_id,
        typeName: getTypeName(obj.type_id, ontologyTypes),
        typeColor: getTypeColor(obj.type_id, ontologyTypes),
        typeIcon: getTypeIcon(obj.type_id, ontologyTypes),
        confidence: obj.confidence,
        connectionCount: connCounts.get(obj.id) || 0,
        properties: obj.properties,
        trail,
      };
    });
}

function linksToGlobeConnections(
  links: GraphLink[],
  globeEntityIds: Set<string>,
  ontologyTypes: OntologyType[],
  objects: GraphObject[],
): GlobeConnection[] {
  return links
    .filter(l => globeEntityIds.has(l.source_object_id) && globeEntityIds.has(l.target_object_id))
    .map(l => {
      const sourceObj = objects.find(o => o.id === l.source_object_id);
      return {
        id: l.id,
        sourceId: l.source_object_id,
        targetId: l.target_object_id,
        relationship: l.relationship,
        strength: l.strength,
        color: sourceObj ? getTypeColor(sourceObj.type_id, ontologyTypes) : '#4FC3F7',
      };
    });
}

// ============================================================================
// PROPS
// ============================================================================

interface ViewportSwitchProps {
  objects: GraphObject[];
  links: GraphLink[];
  ontologyTypes: OntologyType[];
  darkMode: boolean;
  selectedObjectId: string | null;
  searchQuery: string;
  typeFilter: string | null;
  onSelectObject: (obj: GraphObject) => void;
  onDeselectObject: () => void;
  /** Real-time position frames for globe interpolation */
  positionFrames?: Array<{
    entity_id: string;
    lat: number;
    lng: number;
    altitude?: number;
    speed?: number;
    heading?: number;
    timestamp: number;
  }>;
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function ViewportSwitch({
  objects,
  links,
  ontologyTypes,
  darkMode,
  selectedObjectId,
  searchQuery,
  typeFilter,
  onSelectObject,
  onDeselectObject,
  positionFrames,
}: ViewportSwitchProps) {
  // Analyze data to determine best viewport
  const analysis = useMemo(
    () => analyzeData(objects, ontologyTypes),
    [objects, ontologyTypes]
  );

  // User can override the recommended mode
  const [modeOverride, setModeOverride] = useState<ViewportMode | null>(null);
  const activeMode = modeOverride ?? analysis.recommended;

  // Prepare globe data (only computed when needed)
  const globeEntities = useMemo(() => {
    if (activeMode === 'graph') return [];
    return objectsToGlobeEntities(objects, links, ontologyTypes);
  }, [objects, links, ontologyTypes, activeMode]);

  const globeEntityIds = useMemo(
    () => new Set(globeEntities.map(e => e.id)),
    [globeEntities]
  );

  const globeConnections = useMemo(() => {
    if (activeMode === 'graph') return [];
    return linksToGlobeConnections(links, globeEntityIds, ontologyTypes, objects);
  }, [links, globeEntityIds, ontologyTypes, objects, activeMode]);

  // For hybrid mode: non-locatable entities go to graph
  const graphObjects = useMemo(() => {
    if (activeMode === 'globe' || activeMode === '3d') return [];
    if (activeMode === 'hybrid') return objects.filter(o => !globeEntityIds.has(o.id));
    return objects;
  }, [objects, globeEntityIds, activeMode]);

  // ── Template system data (for 3d mode) ──
  const templateEntities = useMemo<TemplateEntity[]>(() => {
    if (activeMode !== '3d') return [];
    const connCounts = new Map<string, number>();
    for (const link of links) {
      connCounts.set(link.source_object_id, (connCounts.get(link.source_object_id) || 0) + 1);
      connCounts.set(link.target_object_id, (connCounts.get(link.target_object_id) || 0) + 1);
    }
    return objects.map(obj => {
      const ot = ontologyTypes.find(t => t.id === obj.type_id);
      const p = obj.properties || {};
      return {
        id: obj.id,
        name: obj.name,
        typeId: obj.type_id,
        typeName: getTypeName(obj.type_id, ontologyTypes),
        typeColor: getTypeColor(obj.type_id, ontologyTypes),
        typeIcon: getTypeIcon(obj.type_id, ontologyTypes),
        confidence: obj.confidence,
        connectionCount: connCounts.get(obj.id) || 0,
        properties: p,
        interfaces: ot?.implements_interfaces || [],
        tags: (obj.tags || []).map(t => t.tag),
        location: (p.latitude && p.longitude) ? { lat: +p.latitude, lng: +p.longitude } : undefined,
        temporal: p.start_date ? { start: p.start_date, end: p.end_date } : undefined,
        price: p.amount ? { amount: +p.amount, currency: p.currency || 'USD' } : undefined,
        trail: Array.isArray(p.trail) ? p.trail : undefined,
      };
    });
  }, [objects, links, ontologyTypes, activeMode]);

  const templateConnections = useMemo<TemplateConnection[]>(() => {
    if (activeMode !== '3d') return [];
    return links.map(l => {
      const sourceObj = objects.find(o => o.id === l.source_object_id);
      return {
        id: l.id,
        sourceId: l.source_object_id,
        targetId: l.target_object_id,
        relationship: l.relationship,
        strength: l.strength,
        color: sourceObj ? getTypeColor(sourceObj.type_id, ontologyTypes) : '#4FC3F7',
      };
    });
  }, [links, objects, ontologyTypes, activeMode]);

  const templateResult = useMemo<SelectorResult | null>(() => {
    if (activeMode !== '3d' || templateEntities.length === 0) return null;
    return selectBestTemplate(templateEntities, templateConnections);
  }, [templateEntities, templateConnections, activeMode]);

  // Globe entity selection handler
  const handleGlobeSelect = useCallback((entityId: string) => {
    const obj = objects.find(o => o.id === entityId);
    if (obj) onSelectObject(obj);
  }, [objects, onSelectObject]);

  // Reset override when data changes significantly
  useEffect(() => {
    setModeOverride(null);
  }, [analysis.recommended]);

  return (
    <div className={styles.viewportSwitch}>
      {/* MODE SELECTOR — allows user to override auto-detection */}
      <div className={styles.modeSelector}>
        <button
          className={`${styles.modeBtn} ${activeMode === 'graph' ? styles.modeBtnActive : ''}`}
          onClick={() => setModeOverride('graph')}
          title="Knowledge Graph"
          disabled={objects.length === 0}
        >
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="5" cy="5" r="2"/><circle cx="15" cy="5" r="2"/>
            <circle cx="10" cy="15" r="2"/><line x1="6.5" y1="6" x2="8.5" y2="13.5"/>
            <line x1="13.5" y1="6" x2="11.5" y2="13.5"/><line x1="7" y1="5" x2="13" y2="5"/>
          </svg>
          <span>Graph</span>
        </button>

        {analysis.locatableCount > 0 && (
          <button
            className={`${styles.modeBtn} ${activeMode === 'globe' ? styles.modeBtnActive : ''}`}
            onClick={() => setModeOverride('globe')}
            title="3D Globe"
          >
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="10" cy="10" r="8"/><path d="M2 10h16"/>
              <path d="M10 2a14 14 0 0 1 3.5 8 14 14 0 0 1-3.5 8 14 14 0 0 1-3.5-8A14 14 0 0 1 10 2z"/>
            </svg>
            <span>Globe</span>
            <span className={styles.modeBadge}>{analysis.locatableCount}</span>
          </button>
        )}

        {analysis.locatableCount > 0 && analysis.nonLocatableCount > 0 && (
          <button
            className={`${styles.modeBtn} ${activeMode === 'hybrid' ? styles.modeBtnActive : ''}`}
            onClick={() => setModeOverride('hybrid')}
            title="Hybrid View"
          >
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="1" y="1" width="8" height="18" rx="1"/>
              <circle cx="14" cy="10" r="5"/>
              <line x1="9" y1="10" x2="11" y2="10" strokeDasharray="1 1"/>
            </svg>
            <span>Hybrid</span>
          </button>
        )}

        {objects.length > 2 && (
          <button
            className={`${styles.modeBtn} ${activeMode === '3d' ? styles.modeBtnActive : ''}`}
            onClick={() => setModeOverride('3d')}
            title="3D Template"
          >
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M10 1L18 5.5V14.5L10 19L2 14.5V5.5L10 1Z"/>
              <path d="M10 1V19"/><path d="M18 5.5L10 10L2 5.5"/>
            </svg>
            <span>3D</span>
          </button>
        )}
      </div>

      {/* Auto-detection indicator */}
      {!modeOverride && analysis.locatableCount > 0 && (
        <div className={styles.autoIndicator}>
          <span className={styles.autoIcon}>◎</span>
          <span>{analysis.reason}</span>
        </div>
      )}

      {/* Template selection indicator */}
      {activeMode === '3d' && templateResult && (
        <div className={styles.autoIndicator}>
          <span className={styles.autoIcon}>{templateResult.template.icon}</span>
          <span>{templateResult.template.name} — {templateResult.reason}</span>
        </div>
      )}

      {/* ═══ GRAPH MODE ═══ */}
      {activeMode === 'graph' && (
        <GraphCanvas
          objects={graphObjects}
          links={links}
          ontologyTypes={ontologyTypes}
          darkMode={darkMode}
          selectedObjectId={selectedObjectId}
          searchQuery={searchQuery}
          typeFilter={typeFilter}
          onSelectObject={onSelectObject}
          onDeselectObject={onDeselectObject}
        />
      )}

      {/* ═══ GLOBE MODE ═══ */}
      {activeMode === 'globe' && (
        <SceneViewport
          darkMode={darkMode}
          enableBloom
          enableStars={darkMode}
          enableGrid={false}
          cameraPosition={[0, 5, 14]}
          cameraTarget={[0, 0, 0]}
          controlsMinDistance={7}
          controlsMaxDistance={30}
        >
          <GlobeEngine
            entities={globeEntities}
            connections={globeConnections}
            darkMode={darkMode}
            selectedEntityId={selectedObjectId}
            onSelectEntity={handleGlobeSelect}
            positionFrames={positionFrames}
          />
        </SceneViewport>
      )}

      {/* ═══ HYBRID MODE ═══ */}
      {activeMode === 'hybrid' && (
        <div className={styles.hybridLayout}>
          {/* Globe takes 60% */}
          <div className={styles.hybridGlobe}>
            <SceneViewport
              darkMode={darkMode}
              enableBloom
              enableStars={darkMode}
              enableGrid={false}
              cameraPosition={[0, 4, 12]}
              cameraTarget={[0, 0, 0]}
              controlsMinDistance={6}
              controlsMaxDistance={25}
            >
              <GlobeEngine
                entities={globeEntities}
                connections={globeConnections}
                darkMode={darkMode}
                selectedEntityId={selectedObjectId}
                onSelectEntity={handleGlobeSelect}
                globeRadius={4}
                positionFrames={positionFrames}
              />
            </SceneViewport>
          </div>

          {/* Graph takes 40% */}
          <div className={styles.hybridGraph}>
            <GraphCanvas
              objects={graphObjects}
              links={links.filter(l => {
                const sInGraph = graphObjects.some(o => o.id === l.source_object_id);
                const tInGraph = graphObjects.some(o => o.id === l.target_object_id);
                return sInGraph && tInGraph;
              })}
              ontologyTypes={ontologyTypes}
              darkMode={darkMode}
              selectedObjectId={selectedObjectId}
              searchQuery={searchQuery}
              typeFilter={typeFilter}
              onSelectObject={onSelectObject}
              onDeselectObject={onDeselectObject}
            />
          </div>
        </div>
      )}

      {/* ═══ 3D TEMPLATE MODE ═══ */}
      {activeMode === '3d' && templateResult && (
        <SceneViewport
          darkMode={darkMode}
          enableBloom
          enableStars={darkMode}
          enableGrid
          cameraPosition={[0, 10, 25]}
          cameraTarget={[0, 0, 0]}
          controlsMinDistance={5}
          controlsMaxDistance={60}
        >
          <TemplateRenderer
            result={templateResult}
            entities={templateEntities}
            connections={templateConnections}
            darkMode={darkMode}
            selectedEntityId={selectedObjectId}
            onSelectEntity={(id: string) => {
              const obj = objects.find(o => o.id === id);
              if (obj) onSelectObject(obj);
            }}
          />
        </SceneViewport>
      )}
    </div>
  );
}