// components/workspace/tabs/map/GlobeView.tsx
// ═══════════════════════════════════════════════════════════════════
// Full-screen interactive globe for the Map application.
//
// Base: OpenFreeMap (OpenMapTiles vector, MIT, no API key, no view cap)
// recolored to our biome palette — forests green, desert ocre, snow,
// water blue. A 'Satellite' toggle swaps in EOX Sentinel-2 cloudless
// 2016 (CC-BY) true-color imagery on top, retuning the space fog dark.
//
// Globe projection + space fog as before. Data layers (objects,
// datasets, time window) land on top in later phases.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Map as MapGL, NavigationControl, type MapRef } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useDarkMode } from '@/context/DarkModeContext';
import styles from './map.module.css';
import {
  CARTO_POSITRON,
  ensureSatelliteLayer,
  setSatelliteVisible,
  FOG_MAP,
  type BaseMode,
} from './basemaps';
import MapToolbar from './MapToolbar';
import MapLayersPanel from './MapLayersPanel';
import MapDataLayer from './MapDataLayer';
import MapSelectionPanel from './MapSelectionPanel';
import MapDrawLayer from './MapDrawLayer';
import MapDrawToolbar from './MapDrawToolbar';
import MapShapeActionBar from './MapShapeActionBar';
import MapShapeModifyBar from './MapShapeModifyBar';
import MapTransformBox from './MapTransformBox';
import MapEditPointsLayer from './MapEditPointsLayer';
import { useMapData, type MapPoint } from './useMapData';
import { useMapDraw } from './useMapDraw';
import { hitTestShapes } from './shapeHit';
import type { DrawnShape } from './shapeGeo';
import { bufferRing, circleRing, ringCentroid, haversineMeters, shapeBBox, type LngLat } from '@/lib/map/measure';

// Buffer (grow/shrink) a shape's ring by `meters`. A circle keeps its shape
// (radius ± meters); lines / points aren't area-bufferable so they pass through.
function bufferShapeRing(kind: ShapeKind, base: LngLat[], meters: number): LngLat[] {
  if (kind === 'circle') {
    const c = ringCentroid(base);
    const r = haversineMeters(c, base[0] ?? c) + meters;
    return circleRing(c, Math.max(1, r));
  }
  if (kind === 'line' || kind === 'point') return base;
  return bufferRing(base, meters);
}
import { mergeLayer, type MapLayer } from './layers';
import { fetchLayers, saveLayer, deleteLayer } from './mapPersistence';
import { shapeDef, type ShapeKind } from './shapes';
import type { AddToMapResult } from './AddToMapModal';

interface GlobeViewProps {
  // The saved map artifact open, or null for the unsaved scratch canvas. When
  // null the globe never loads from or writes to the backend — it's purely
  // in-memory, so leaving the Map app (which unmounts this) and returning
  // starts from an empty globe. When it flips null → id (the user hit "Save
  // new…"), the current in-memory canvas is adopted into that new artifact in
  // place — no remount, no reload, nothing on screen changes.
  mapFileId: string | null;
}

export default function GlobeView({ mapFileId }: GlobeViewProps) {
  const mapRef = useRef<MapRef>(null);
  const { darkMode } = useDarkMode();
  const [mode, setMode] = useState<BaseMode>('map');
  // Read inside the stable layer callbacks so persistence tracks the current
  // map without rebuilding them.
  const mapFileIdRef = useRef(mapFileId); mapFileIdRef.current = mapFileId;

  // Imported object types live here as layers so the plotting phase can read
  // them straight off the globe. One layer per object type (see ./layers).
  // Persisted to the map_layers table. `layersRef` is kept in lock-step with
  // state by `commit` (not by an effect) so back-to-back mutations compute
  // from the latest list; `dirtyRef` stops a slow initial load from clobbering
  // a layer the user imported before it resolved.
  const [layers, setLayers] = useState<MapLayer[]>([]);
  const layersRef = useRef<MapLayer[]>([]);
  const dirtyRef = useRef(false);

  const commit = useCallback((next: MapLayer[]) => {
    dirtyRef.current = true;
    layersRef.current = next;
    setLayers(next);
  }, []);

  // Load once, for the artifact we MOUNTED with (a saved map opened from
  // Project & Files). A scratch canvas mounts with no id and never loads.
  // Saving (null → id) is handled by the adopt effect below — NOT here — so it
  // never reloads or resets what's already on screen.
  useEffect(() => {
    const fid = mapFileIdRef.current;
    if (!fid) return;
    fetchLayers(fid)
      .then((loaded) => {
        if (dirtyRef.current) return; // user already mutated — don't overwrite
        layersRef.current = loaded;
        setLayers(loaded);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addLayer = useCallback((result: AddToMapResult) => {
    const next = mergeLayer(layersRef.current, result);
    commit(next);
    const fid = mapFileIdRef.current;
    const layer = next.find((l) => l.objectTypeId === result.objectTypeId);
    if (fid && layer) void saveLayer(fid, layer);
  }, [commit]);
  const removeLayer = useCallback((id: string) => {
    commit(layersRef.current.filter((l) => l.id !== id));
    if (mapFileIdRef.current) void deleteLayer(mapFileIdRef.current, id);
  }, [commit]);
  const toggleLayer = useCallback((id: string) => {
    const next = layersRef.current.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l));
    commit(next);
    const fid = mapFileIdRef.current;
    const layer = next.find((l) => l.id === id);
    if (fid && layer) void saveLayer(fid, layer);
  }, [commit]);

  // ── Plotted points (lifted so the Selection panel sees the SAME data the
  //    globe renders) + multi-object selection state ──
  const { points, loading, total, truncated } = useMapData(layers);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  // Hovered overlap stack — surfaced into the Selection panel so the user can
  // pick which of the stacked objects to select.
  const [previewIds, setPreviewIds] = useState<string[]>([]);
  const onStackHover = useCallback((ids: string[]) => setPreviewIds(ids), []);

  // ── Draw tools (orchestrated by useMapDraw so this shell stays thin) ──
  const onSelectInside = useCallback((ids: string[]) => {
    setSelectedIds(new Set(ids));
    setActiveId(null);
  }, []);
  const draw = useMapDraw({ points, onSelectInside, mapFileId });

  // Adopt-on-save: when the canvas goes from unsaved (null) to a saved artifact
  // (id), persist the current in-memory canvas INTO that new artifact in place —
  // layers upsert, shapes flush + reconcile their ids. No remount, no reload:
  // the globe (and the user's view) stays exactly as it was, now backed by the
  // saved map. Later edits persist live via the id refs.
  const prevFileIdRef = useRef(mapFileId);
  useEffect(() => {
    const prev = prevFileIdRef.current;
    prevFileIdRef.current = mapFileId;
    if (prev || !mapFileId) return; // only the null → id (first save) transition
    for (const layer of layersRef.current) void saveLayer(mapFileId, layer);
    void draw.flushTo(mapFileId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapFileId]);
  // A tool is "drawing" once its engine is live (per the SHAPES registry).
  const drawing = draw.tool != null && shapeDef(draw.tool).implemented;
  const onPickTool = useCallback((tool: string | null) => draw.pickTool(tool as ShapeKind | null), [draw.pickTool]);

  // The drawn shape currently selected as a first-class artifact (action bar).
  const selectedShape = useMemo(
    () => (draw.selectedShapeId ? draw.shapes.find((s) => s.id === draw.selectedShapeId) ?? null : null),
    [draw.selectedShapeId, draw.shapes],
  );
  // "Modify" sub-mode of the action bar + which edit tool is active (Edit
  // points is the default). Resets when the selection clears.
  const [modifying, setModifying] = useState(false);
  const [modifyMode, setModifyMode] = useState<'edit' | 'transform' | 'buffer'>('edit');
  const [bufferValue, setBufferValue] = useState('');
  const [bufferUnit, setBufferUnit] = useState<'km' | 'm'>('km');
  const bufferBaseRef = useRef<LngLat[]>([]);
  useEffect(() => { if (!selectedShape) setModifying(false); }, [selectedShape]);

  // Apply the buffer live off the ring captured when Buffer was opened, and
  // persist whenever the user leaves buffer mode.
  const applyBuffer = (valueStr: string, unit: 'km' | 'm') => {
    if (!selectedShape) return;
    const v = parseFloat(valueStr);
    const meters = Number.isFinite(v) ? (unit === 'km' ? v * 1000 : v) : 0;
    draw.updateShapeRing(selectedShape.id, bufferShapeRing(selectedShape.kind, bufferBaseRef.current, meters));
  };
  const commitBuffer = () => { if (modifyMode === 'buffer' && selectedShape) draw.persistShape(selectedShape.id); };

  // Fly the map to frame a drawn shape (from the Selection panel's overflow).
  const focusShape = (s: DrawnShape) => {
    const map = getMap();
    if (!map || s.ring.length === 0) return;
    const b = shapeBBox(s.ring);
    try { map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 80, maxZoom: 14, duration: 600 }); } catch {}
  };
  // A canvas click selects the shape under it (or clears everything when empty).
  const handleMapClick = (e: any) => {
    const map = e.target;
    const hit = hitTestShapes(draw.shapes, [e.lngLat.lng, e.lngLat.lat], e.point, (ll) => map.project(ll));
    draw.selectShape(hit ? hit.id : null);
    clearSelection();
  };

  const onPointClick = useCallback((id: string, additive: boolean) => {
    setSelectedIds((prev) => {
      if (!additive) return new Set([id]);
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    // Plain click drills straight into the object; Ctrl/Cmd-click builds the list.
    setActiveId(additive ? null : id);
  }, []);
  const clearSelection = useCallback(() => { setSelectedIds(new Set()); setActiveId(null); }, []);
  const removeFromSelection = useCallback((id: string) => {
    setSelectedIds((prev) => { const n = new Set(prev); n.delete(id); return n; });
    setActiveId((cur) => (cur === id ? null : cur));
  }, []);

  // Prune selection when a plotted point disappears (layer removed/hidden/refetched).
  useEffect(() => {
    const live = new Set(points.map((p) => p.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) { if (live.has(id)) next.add(id); else changed = true; }
      return changed ? next : prev;
    });
    setActiveId((cur) => (cur && !live.has(cur) ? null : cur));
  }, [points]);

  const selected = useMemo(() => points.filter((p) => selectedIds.has(p.id)), [points, selectedIds]);
  const preview = useMemo(() => {
    if (previewIds.length === 0) return [] as MapPoint[];
    const set = new Set(previewIds);
    return points.filter((p) => set.has(p.id));
  }, [points, previewIds]);

  const focusPoints = useCallback((pts: MapPoint[]) => {
    const map = mapRef.current?.getMap?.() ?? null;
    if (!map || pts.length === 0) return;
    if (pts.length === 1) {
      try { map.flyTo({ center: [pts[0].lng, pts[0].lat], zoom: Math.max(map.getZoom(), 8), duration: 700 }); } catch {}
      return;
    }
    let mnLa = 90, mxLa = -90, mnLo = 180, mxLo = -180;
    for (const p of pts) { mnLa = Math.min(mnLa, p.lat); mxLa = Math.max(mxLa, p.lat); mnLo = Math.min(mnLo, p.lng); mxLo = Math.max(mxLo, p.lng); }
    try { map.fitBounds([[mnLo, mnLa], [mxLo, mxLa]], { padding: 80, maxZoom: 14, duration: 700 }); } catch {}
  }, []);

  const getMap = () => mapRef.current?.getMap?.() ?? (mapRef.current as any) ?? null;

  const onMapLoad = useCallback(() => {
    const map = getMap();
    if (!map) return;
    try { if (typeof map.setProjection === 'function') map.setProjection({ type: 'globe' }); } catch {}
    try { ensureSatelliteLayer(map); } catch {}
    try { map.setFog(FOG_MAP); } catch {}

    // Elegant intro — the globe flies from its rotated start view into the
    // resting position. Same mechanism as the object-type map (`flyTo` with
    // duration 1200 + MapLibre's default easing) so the spin feel matches.
    try {
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      if (reduce) {
        map.jumpTo({ center: [0, 20], zoom: 1.7 });
      } else {
        map.flyTo({ center: [0, 20], zoom: 1.7, duration: 1200 });
      }
    } catch {}
  }, []);

  const selectBasemap = useCallback((next: BaseMode) => {
    setMode(next);
    const map = getMap();
    if (map) setSatelliteVisible(map, next === 'satellite');
  }, []);

  // Suspend the map's wheel-zoom while the cursor is over the left panel so the
  // mouse wheel scrolls the panel (e.g. the histogram) instead of zooming.
  const setMapWheelZoom = (enabled: boolean) => {
    const sz = getMap()?.scrollZoom;
    if (!sz) return;
    if (enabled) sz.enable(); else sz.disable();
  };

  return (
    <div className={styles.globeWrap}>
      <MapGL
        ref={mapRef}
        initialViewState={{ latitude: 25, longitude: -130, zoom: 1.2 }}
        mapStyle={CARTO_POSITRON}
        projection={'globe' as any}
        renderWorldCopies={false}
        style={{ width: '100%', height: '100%' }}
        onLoad={onMapLoad}
        onClick={draw.tool || modifying ? undefined : handleMapClick}
        cursor={drawing ? 'crosshair' : 'grab'}
        attributionControl={{ compact: true }}
      >
        <NavigationControl position="bottom-left" showCompass />
        <MapDataLayer
          points={points}
          loading={loading}
          total={total}
          truncated={truncated}
          selectedIds={selectedIds}
          activeId={activeId}
          drawing={drawing}
          onPointClick={onPointClick}
          onStackHover={onStackHover}
        />
        <MapDrawLayer
          active={drawing}
          tool={draw.tool}
          committed={draw.shapes}
          selectedId={draw.selectedShapeId}
          onCommit={draw.commitShape}
          onExit={draw.exitDraw}
          onClearArea={draw.clearShape}
          onSelectShape={draw.selectShape}
        />
        {selectedShape && modifying && modifyMode === 'edit' && (
          <MapEditPointsLayer
            shape={selectedShape}
            onUpdate={(ring) => draw.updateShapeRing(selectedShape.id, ring)}
            onCommit={(ring) => draw.updateShapeRing(selectedShape.id, ring, true)}
          />
        )}
        {selectedShape && modifying && modifyMode === 'transform' && (
          <MapTransformBox
            shape={selectedShape}
            onUpdate={(ring) => draw.updateShapeRing(selectedShape.id, ring)}
            onCommit={(ring) => draw.updateShapeRing(selectedShape.id, ring, true)}
          />
        )}
      </MapGL>

      <div className={`${styles.mapChrome} ${darkMode ? styles.mapChromeDark : ''}`}>
        <MapLayersPanel
          layers={layers}
          points={points}
          onAddLayer={addLayer}
          onRemoveLayer={removeLayer}
          onToggleLayer={toggleLayer}
          onHoverChange={(over) => setMapWheelZoom(!over)}
        />
        {/* One bar at a time, in the toolbar's place: draw chrome while a tool
            is armed, the shape actions when a shape is selected, else default. */}
        {draw.tool ? (
          <MapDrawToolbar activeKind={draw.tool} onPickShape={draw.pickTool} onCancel={draw.exitDraw} />
        ) : selectedShape ? (
          modifying ? (
            <MapShapeModifyBar
              activeMode={modifyMode}
              bufferValue={bufferValue}
              bufferUnit={bufferUnit}
              onBufferValue={(v) => { setBufferValue(v); applyBuffer(v, bufferUnit); }}
              onBufferUnit={(u) => { setBufferUnit(u); applyBuffer(bufferValue, u); }}
              onEditPoints={() => { commitBuffer(); setModifyMode('edit'); }}
              onBuffer={() => { bufferBaseRef.current = selectedShape ? selectedShape.ring : []; setBufferValue(''); setModifyMode('buffer'); }}
              onTransform={() => { commitBuffer(); setModifyMode('transform'); }}
              onDone={() => { commitBuffer(); setModifying(false); }}
            />
          ) : (
            <MapShapeActionBar
              kind={selectedShape.kind}
              onSelectIntersecting={() => draw.selectWithin(selectedShape.id)}
              onSearchWithin={() => {}}
              onModify={() => { setModifying(true); setModifyMode('edit'); }}
              onDelete={() => draw.clearShape(selectedShape.id)}
              onClose={() => draw.selectShape(null)}
            />
          )
        ) : (
          <MapToolbar basemap={mode} onSelectBasemap={selectBasemap} activeTool={draw.tool} onPickTool={onPickTool} />
        )}
        <MapSelectionPanel
          selected={selected}
          preview={preview}
          activeId={activeId}
          onActivate={setActiveId}
          onSelect={onPointClick}
          onRemove={removeFromSelection}
          onClear={clearSelection}
          onFocus={focusPoints}
          shape={selectedShape}
          onShapeRename={(name) => { if (draw.selectedShapeId) draw.annotateShape(draw.selectedShapeId, { name }); }}
          onShapeNotes={(notes) => { if (draw.selectedShapeId) draw.annotateShape(draw.selectedShapeId, { notes }); }}
          onShapeEdit={() => { setModifying(true); setModifyMode('edit'); }}
          onShapeFocus={() => { if (selectedShape) focusShape(selectedShape); }}
          onShapeDelete={() => { if (draw.selectedShapeId) draw.clearShape(draw.selectedShapeId); }}
        />
      </div>
    </div>
  );
}
