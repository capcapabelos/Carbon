// components/workspace/tabs/map/MapLayersPanel.tsx
// ═══════════════════════════════════════════════════════════════════
// Map left panel — Layers / Legend / Histogram tabs, search, collapse,
// "Add to map" and empty state. Foundry-style chrome over the globe.
// Presentational; icons inherit currentColor so they follow the
// dark-mode tokens. Icons from the IconColorPicker (Blueprint set).
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState } from 'react';
import { renderIconByName, resolveColor } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './map.module.css';
import AddToMapModal, { type AddToMapResult } from './AddToMapModal';
import MapHistogram from './MapHistogram';
import { layerSize, type MapLayer } from './layers';
import type { MapPoint } from './useMapData';

type PanelTab = 'layers' | 'legend' | 'histogram';

const TABS: { id: PanelTab; label: string; icon: string }[] = [
  { id: 'layers', label: 'Layers', icon: 'layers' },
  { id: 'legend', label: 'Legend', icon: 'map' },
  { id: 'histogram', label: 'Histogram', icon: 'timeline-bar-chart' },
];

interface Props {
  layers: MapLayer[];
  points: MapPoint[];
  onAddLayer: (result: AddToMapResult) => void;
  onRemoveLayer: (id: string) => void;
  onToggleLayer: (id: string) => void;
  /** Cursor enter/leave over the panel — host suspends map wheel-zoom while over. */
  onHoverChange?: (over: boolean) => void;
}

export default function MapLayersPanel({ layers, points, onAddLayer, onRemoveLayer, onToggleLayer, onHoverChange }: Props) {
  const [activeTab, setActiveTab] = useState<PanelTab>('layers');
  const [collapsed, setCollapsed] = useState(false);
  const [showAdd, setShowAdd] = useState(false);

  const handleAdd = (result: AddToMapResult) => {
    onAddLayer(result);
    setShowAdd(false);
  };

  if (collapsed) {
    return (
      <div className={styles.panelRail} onMouseEnter={() => onHoverChange?.(true)} onMouseLeave={() => onHoverChange?.(false)}>
        <button type="button" className={styles.railBtn} title="Expand" onClick={() => setCollapsed(false)}>
          <span className={styles.railExpandIcon}>{renderIconByName('double-chevron-left', 15)}</span>
        </button>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`${styles.railTab} ${activeTab === t.id ? styles.railTabActive : ''}`}
            onClick={() => { setActiveTab(t.id); setCollapsed(false); }}
          >
            {renderIconByName(t.icon, 15)}
            <span className={styles.railTabLabel}>{t.label}</span>
          </button>
        ))}
        <button type="button" className={styles.railBtn} title="Search">
          {renderIconByName('search', 16)}
        </button>
      </div>
    );
  }

  return (
    <>
      <div className={styles.panel} onMouseEnter={() => onHoverChange?.(true)} onMouseLeave={() => onHoverChange?.(false)}>
      <div className={styles.panelHeader}>
        <button type="button" className={styles.panelIconBtn} title="Search">
          {renderIconByName('search', 16)}
        </button>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`${styles.panelTab} ${activeTab === t.id ? styles.panelTabActive : ''}`}
            onClick={() => setActiveTab(t.id)}
          >
            {renderIconByName(t.icon, 15)}
            <span>{t.label}</span>
          </button>
        ))}
        <button
          type="button"
          className={styles.panelIconBtn}
          title="Collapse"
          style={{ marginLeft: 'auto' }}
          onClick={() => setCollapsed(true)}
        >
          {renderIconByName('double-chevron-left', 16)}
        </button>
      </div>

      <div className={styles.panelBody}>
        {activeTab === 'layers' && (
          <>
            <div className={styles.addToMap}>
              <button type="button" className={styles.addToMapMain} onClick={() => setShowAdd(true)}>
                <span className={styles.addIcon}>{renderIconByName('add', 15)}</span>
                <span>Add to map</span>
              </button>
              <button type="button" className={styles.addToMapCaret} aria-label="More add options">
                <ChevronDown />
              </button>
            </div>

            {layers.length === 0 ? (
              <div className={styles.emptyState}>
                <div className={styles.emptyIcon}>{renderIconByName('layers', 42)}</div>
                <div className={styles.emptyTitle}>No layers</div>
                <div className={styles.emptyText}>Add data to your map to get started</div>
              </div>
            ) : (
              <div className={styles.layerGroup}>
                <div className={styles.layerGroupHeader}>Objects</div>
                <div className={styles.layerList}>
                  {layers.map((layer) => {
                    const c = resolveColor(layer.color || '#2d72d2');
                    const size = layerSize(layer);
                    return (
                      <div
                        key={layer.id}
                        className={`${styles.layerItem} ${layer.visible ? '' : styles.layerItemHidden}`}
                      >
                        <div className={styles.layerIcon} style={{ background: `${c}1f` }}>
                          {renderIconByName(layer.icon || 'cube', 17, c)}
                        </div>
                        <div className={styles.layerInfo}>
                          <div className={styles.layerName} title={layer.name}>{layer.name}</div>
                          <div className={styles.layerMeta}>
                            {size.toLocaleString()} object{size === 1 ? '' : 's'}
                          </div>
                        </div>
                        <div className={styles.layerActions}>
                          <button
                            type="button"
                            className={styles.layerVisBtn}
                            title={layer.visible ? 'Hide layer' : 'Show layer'}
                            aria-label={layer.visible ? 'Hide layer' : 'Show layer'}
                            onClick={() => onToggleLayer(layer.id)}
                          >
                            {renderIconByName(layer.visible ? 'eye-on' : 'eye-off', 15)}
                          </button>
                          <button
                            type="button"
                            className={styles.layerRemoveBtn}
                            title="Remove layer"
                            aria-label="Remove layer"
                            onClick={() => onRemoveLayer(layer.id)}
                          >
                            {renderIconByName('cross', 15)}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
        {activeTab === 'legend' && (
          layers.length === 0 ? (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon}>{renderIconByName('map', 42)}</div>
              <div className={styles.emptyTitle}>No object types</div>
              <div className={styles.emptyText}>Add data to your map to see the legend</div>
            </div>
          ) : (
            <div className={styles.legendList}>
              {layers.map((layer) => {
                const c = resolveColor(layer.color || '#2d72d2');
                return (
                  <div
                    key={layer.id}
                    className={`${styles.legendItem} ${layer.visible ? '' : styles.legendItemHidden}`}
                  >
                    <div className={styles.legendRow}>
                      <span className={styles.legendIcon}>{renderIconByName('map-marker', 17, c)}</span>
                      <span className={styles.legendName} title={layer.name}>{layer.name}</span>
                      <button
                        type="button"
                        className={styles.legendEye}
                        title={layer.visible ? 'Hide on map' : 'Show on map'}
                        aria-label={layer.visible ? 'Hide on map' : 'Show on map'}
                        onClick={() => onToggleLayer(layer.id)}
                      >
                        {renderIconByName(layer.visible ? 'eye-on' : 'eye-off', 15)}
                      </button>
                    </div>
                    <div className={styles.legendBar} style={{ background: c }} />
                  </div>
                );
              })}
            </div>
          )
        )}
        {activeTab === 'histogram' && (
          layers.length === 0 ? (
            <div className={styles.histEmpty}>
              <div className={styles.histEmptyText}>
                Add objects to your map to view histograms of their properties and measures here.
              </div>
              <button type="button" className={styles.histAddBtn} onClick={() => setShowAdd(true)}>
                {renderIconByName('new-object', 16)}
                Add Objects
              </button>
            </div>
          ) : (
            <MapHistogram points={points} />
          )
        )}
      </div>
      </div>

      {showAdd && <AddToMapModal onClose={() => setShowAdd(false)} onAdd={handleAdd} />}
    </>
  );
}

// `chevron-down` isn't in the IconColorPicker set.
function ChevronDown() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6.5l4 4 4-4" />
    </svg>
  );
}
