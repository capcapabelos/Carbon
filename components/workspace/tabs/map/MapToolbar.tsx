// components/workspace/tabs/map/MapToolbar.tsx
// ═══════════════════════════════════════════════════════════════════
// Map work toolbar — Select / Search Around + draw tools (polygon, path,
// rectangle, circle, more, pin) + the Biome/Satellite basemap switcher
// at the right end. Foundry-style chrome over the globe.
//
// Select and the draw tools are armed via onPickTool (null = back to the
// default select mode). Only polygon is wired today; the other draw tools
// are disabled until their engines land. Icons from the IconColorPicker
// (Blueprint set), inheriting currentColor so they follow the dark-mode
// tokens.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './map.module.css';
import type { BaseMode } from './basemaps';

const DRAW_TOOLS: { tool: string; icon: string; title: string; enabled: boolean }[] = [
  { tool: 'polygon', icon: 'polygon-filter', title: 'Draw polygon', enabled: true },
  { tool: 'path', icon: 'draw', title: 'Draw path', enabled: false },
  { tool: 'rectangle', icon: 'square', title: 'Draw rectangle', enabled: false },
  { tool: 'circle', icon: 'circle', title: 'Draw circle', enabled: false },
];

interface MapToolbarProps {
  basemap: BaseMode;
  onSelectBasemap: (mode: BaseMode) => void;
  activeTool: string | null;
  onPickTool: (tool: string | null) => void;
}

export default function MapToolbar({ basemap, onSelectBasemap, activeTool, onPickTool }: MapToolbarProps) {
  return (
    <div className={styles.toolbar} role="toolbar" aria-label="Map tools">
      <button
        type="button"
        className={`${styles.toolBtnLabeled} ${activeTool === null ? styles.toolActive : ''}`}
        title="Select"
        onClick={() => onPickTool(null)}
      >
        {renderIconByName('target', 16)}
        <span>Select</span>
      </button>
      <button
        type="button"
        className={`${styles.toolBtnLabeled} ${styles.toolDisabled}`}
        disabled
        title="Search Around"
      >
        {renderIconByName('graph', 16)}
        <span>Search Around</span>
      </button>

      <div className={styles.toolSep} />

      {DRAW_TOOLS.map((t) => (
        <button
          key={t.tool}
          type="button"
          className={`${styles.toolBtn} ${activeTool === t.tool ? styles.toolActive : ''} ${t.enabled ? '' : styles.toolDisabled}`}
          title={t.enabled ? t.title : `${t.title} (coming soon)`}
          disabled={!t.enabled}
          onClick={t.enabled ? () => onPickTool(t.tool) : undefined}
        >
          {renderIconByName(t.icon, 16)}
        </button>
      ))}
      <button type="button" className={styles.toolBtn} title="More tools">
        <MoreDots />
      </button>
      <button type="button" className={styles.toolBtn} title="Drop pin">
        {renderIconByName('map-marker', 16)}
      </button>

      <div className={styles.toolSep} />

      <button
        type="button"
        className={styles.toolBtn}
        title={basemap === 'satellite' ? 'Switch to map' : 'Switch to satellite'}
        aria-label="Toggle basemap"
        onClick={() => onSelectBasemap(basemap === 'satellite' ? 'map' : 'satellite')}
      >
        {renderIconByName(basemap === 'satellite' ? 'satellite' : 'map', 16)}
      </button>
    </div>
  );
}

// `more` (horizontal three-dots) isn't in the IconColorPicker set.
function MoreDots() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="8" r="1.4" />
      <circle cx="8" cy="8" r="1.4" />
      <circle cx="13" cy="8" r="1.4" />
    </svg>
  );
}
