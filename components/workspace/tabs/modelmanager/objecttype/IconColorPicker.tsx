// components/workspace/tabs/modelmanager/objecttype/IconColorPicker.tsx
// ═══════════════════════════════════════════════════════════════════
// Foundry-style Icon + Color picker popover
// ═══════════════════════════════════════════════════════════════════
//
// Usage:
//   <IconColorPicker
//     icon="cube"
//     color="#2d72d2"
//     onChangeIcon={(iconName) => setIcon(iconName)}
//     onChangeColor={(hex) => setColor(hex)}
//   />
//
// Icons are stored as string names (e.g. "cube", "user", "database")
// persisted to the `icon` column in object_types table.
// Colors are stored as hex strings (e.g. "#2d72d2").
//
'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';

// ═══════════════════════════════════════════════════
// PROPS
// ═══════════════════════════════════════════════════

interface Props {
  icon: string;
  color: string;
  onChangeIcon: (icon: string) => void;
  onChangeColor: (color: string) => void;
}

// ═══════════════════════════════════════════════════
// ICON CATALOG — categorized SVG paths (Lucide-compatible 24x24 viewBox)
// ═══════════════════════════════════════════════════

interface IconDef {
  name: string;
  /** SVG <path> d attributes + optional extra elements as raw string */
  paths: string;
  tags: string[];
}

interface IconCategory {
  name: string;
  icons: IconDef[];
}

// Each icon's `paths` is a complete SVG inner content (paths, rects, circles, etc.)
// rendered inside a <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">

const ICON_CATALOG: IconCategory[] = [
  // ─────────────────────────── OBJECTS ───────────────────────────
  {
    name: 'Objects',
    icons: [
      { name: 'cube', paths: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>', tags: ['box', 'package', 'object', 'cube'] },
      { name: 'box', paths: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/><path d="M7.5 4.21l9 5.2"/>', tags: ['package', 'product', 'item'] },
      { name: 'archive', paths: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>', tags: ['storage', 'archive', 'box'] },
      { name: 'briefcase', paths: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>', tags: ['work', 'job', 'business'] },
      { name: 'shopping-bag', paths: '<path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>', tags: ['store', 'shop', 'bag', 'cart'] },
      { name: 'gift', paths: '<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>', tags: ['present', 'reward'] },
      { name: 'tag', paths: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>', tags: ['label', 'price', 'category'] },
      { name: 'key', paths: '<path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>', tags: ['key', 'access', 'lock', 'auth'] },
      { name: 'shopping-cart', paths: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>', tags: ['cart', 'shop', 'ecommerce', 'buy'] },
      { name: 'package', paths: '<line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>', tags: ['parcel', 'shipment', 'delivery'] },
      { name: 'gem', paths: '<polygon points="6 3 18 3 22 9 12 22 2 9"/><path d="M2 9h20"/><path d="M12 22L6 9"/><path d="M12 22l6-13"/><path d="M12 2v7"/>', tags: ['diamond', 'gem', 'jewel', 'premium', 'value'] },
      { name: 'crown', paths: '<path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7z"/><path d="M5 16h14v2a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-2z"/>', tags: ['crown', 'king', 'queen', 'royal', 'premium'] },
      { name: 'trophy', paths: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 22V8a6 6 0 0 0-6-6h0v7a6 6 0 0 0 6 6z"/><path d="M14 22V8a6 6 0 0 1 6-6h0v7a6 6 0 0 1-6 6z"/>', tags: ['trophy', 'award', 'prize', 'winner', 'cup'] },
      { name: 'lamp', paths: '<path d="M8 2h8l4 10H4L8 2z"/><path d="M12 12v6"/><path d="M8 22v-2c0-1.1.9-2 2-2h4a2 2 0 0 1 2 2v2H8z"/>', tags: ['lamp', 'light', 'idea', 'bulb'] },
      { name: 'lightbulb', paths: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/>', tags: ['idea', 'bulb', 'innovation', 'creative'] },
    ],
  },

  // ─────────────────────────── PEOPLE ───────────────────────────
  {
    name: 'People',
    icons: [
      { name: 'user', paths: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>', tags: ['person', 'user', 'profile', 'account'] },
      { name: 'users', paths: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>', tags: ['people', 'group', 'team'] },
      { name: 'user-plus', paths: '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/>', tags: ['add', 'invite', 'new user'] },
      { name: 'contact', paths: '<path d="M17 18a2 2 0 0 0-2-2H9a2 2 0 0 0-2 2"/><rect x="3" y="4" width="18" height="18" rx="2"/><circle cx="12" cy="10" r="2"/><line x1="8" y1="2" x2="8" y2="4"/><line x1="16" y1="2" x2="16" y2="4"/>', tags: ['contact', 'person', 'address'] },
      { name: 'heart', paths: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>', tags: ['love', 'favorite', 'like'] },
      { name: 'smile', paths: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>', tags: ['face', 'happy', 'emoji'] },
      { name: 'baby', paths: '<path d="M9 12h.01"/><path d="M15 12h.01"/><path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5"/><path d="M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1"/>', tags: ['baby', 'child', 'infant', 'kid'] },
      { name: 'accessibility', paths: '<circle cx="16" cy="4" r="1"/><path d="M18 8h-4l-2 4"/><path d="M10 12l-2 8"/><path d="M14 12l2 8"/><path d="M6 8h4"/>', tags: ['accessibility', 'person', 'human', 'body'] },
      { name: 'hand', paths: '<path d="M18 11V6a2 2 0 0 0-4 0"/><path d="M14 10V4a2 2 0 0 0-4 0v2"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>', tags: ['hand', 'gesture', 'stop', 'wave'] },
      { name: 'thumbs-up', paths: '<path d="M7 10v12"/><path d="M15 5.88L14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2h0a3.13 3.13 0 0 1 3 3.88z"/>', tags: ['like', 'approve', 'good', 'vote'] },
      { name: 'brain', paths: '<path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 1.98-3A2.5 2.5 0 0 1 9.5 2z"/><path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-1.98-3A2.5 2.5 0 0 0 14.5 2z"/>', tags: ['brain', 'mind', 'intelligence', 'think', 'ai'] },
      { name: 'skull', paths: '<circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><path d="M8 20v2h8v-2"/><path d="M12.5 17l-.5-1-.5 1h1z"/><path d="M16 20a2 2 0 0 0 1.56-3.25 8 8 0 1 0-11.12 0A2 2 0 0 0 8 20"/>', tags: ['skull', 'danger', 'death', 'warning'] },
    ],
  },

  // ─────────────────────────── DATA ───────────────────────────
  {
    name: 'Data',
    icons: [
      { name: 'database', paths: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>', tags: ['database', 'storage', 'data'] },
      { name: 'table', paths: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/>', tags: ['table', 'grid', 'spreadsheet'] },
      { name: 'bar-chart', paths: '<line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/>', tags: ['chart', 'analytics', 'graph', 'stats'] },
      { name: 'pie-chart', paths: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>', tags: ['chart', 'analytics', 'graph'] },
      { name: 'activity', paths: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>', tags: ['pulse', 'health', 'monitor', 'heartbeat'] },
      { name: 'trending-up', paths: '<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/>', tags: ['growth', 'increase', 'trend'] },
      { name: 'hash', paths: '<line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/>', tags: ['number', 'hash', 'tag', 'id'] },
      { name: 'filter', paths: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>', tags: ['filter', 'funnel', 'sort'] },
      { name: 'bar-chart-2', paths: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>', tags: ['chart', 'stats', 'histogram'] },
      { name: 'line-chart', paths: '<path d="M3 3v18h18"/><path d="M18.7 8l-5.1 5.2-2.8-2.7L7 14.3"/>', tags: ['chart', 'line', 'graph', 'trend'] },
      { name: 'scatter-chart', paths: '<circle cx="7.5" cy="7.5" r="1"/><circle cx="18.5" cy="5.5" r="1"/><circle cx="11.5" cy="11.5" r="1"/><circle cx="7.5" cy="16.5" r="1"/><circle cx="17.5" cy="14.5" r="1"/><path d="M3 3v18h18"/>', tags: ['scatter', 'plot', 'data', 'points'] },
      { name: 'binary', paths: '<rect x="14" y="14" width="4" height="6" rx="2"/><rect x="6" y="4" width="4" height="6" rx="2"/><path d="M6 20h4"/><path d="M14 10h4"/><path d="M6 14h2v6"/><path d="M14 4h2v6"/>', tags: ['binary', 'code', 'data', 'digital'] },
      { name: 'sigma', paths: '<path d="M18 7V4H6l6 8-6 8h12v-3"/>', tags: ['sum', 'math', 'sigma', 'total', 'aggregate'] },
      { name: 'percent', paths: '<line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>', tags: ['percent', 'ratio', 'rate', 'proportion'] },
    ],
  },

  // ─────────────────────────── STRUCTURE ───────────────────────────
  {
    name: 'Structure',
    icons: [
      { name: 'layers', paths: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>', tags: ['layers', 'stack', 'levels'] },
      { name: 'git-branch', paths: '<line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>', tags: ['branch', 'version', 'fork'] },
      { name: 'git-merge', paths: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/>', tags: ['merge', 'combine', 'join'] },
      { name: 'network', paths: '<rect x="2" y="2" width="6" height="6" rx="1"/><rect x="16" y="2" width="6" height="6" rx="1"/><rect x="9" y="16" width="6" height="6" rx="1"/><path d="M5 8v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M12 12v4"/>', tags: ['network', 'connect', 'nodes', 'graph'] },
      { name: 'share', paths: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>', tags: ['share', 'connect', 'link', 'social'] },
      { name: 'workflow', paths: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>', tags: ['grid', 'layout', 'workflow', 'blocks'] },
      { name: 'sitemap', paths: '<rect x="10" y="2" width="4" height="4" rx="0.5"/><rect x="2" y="18" width="4" height="4" rx="0.5"/><rect x="10" y="18" width="4" height="4" rx="0.5"/><rect x="18" y="18" width="4" height="4" rx="0.5"/><path d="M12 6v6"/><path d="M4 18v-4a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/>', tags: ['org', 'hierarchy', 'tree', 'structure'] },
      { name: 'link', paths: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>', tags: ['link', 'url', 'chain', 'connection'] },
      { name: 'unlink', paths: '<path d="M18.84 12.25l1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M5.16 11.75l-1.72 1.71a5 5 0 0 0 7.07 7.07l1.72-1.71"/><line x1="8" y1="2" x2="8" y2="5"/><line x1="2" y1="8" x2="5" y2="8"/><line x1="16" y1="19" x2="16" y2="22"/><line x1="19" y1="16" x2="22" y2="16"/>', tags: ['unlink', 'disconnect', 'break'] },
      { name: 'list', paths: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>', tags: ['list', 'items', 'menu', 'bullet'] },
      { name: 'git-commit', paths: '<circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/>', tags: ['commit', 'node', 'point', 'milestone'] },
      { name: 'puzzle', paths: '<path d="M19.439 7.85c-.049.322.059.648.289.878l1.568 1.568c.47.47.706 1.087.706 1.704s-.235 1.233-.706 1.704l-1.611 1.611a.98.98 0 0 1-.837.276c-.47-.07-.802-.48-.968-.925a2.501 2.501 0 1 0-3.214 3.214c.446.166.855.497.925.968a.979.979 0 0 1-.276.837l-1.61 1.61a2.404 2.404 0 0 1-1.705.707 2.402 2.402 0 0 1-1.704-.706l-1.568-1.568a1.026 1.026 0 0 0-.877-.29c-.493.074-.84.504-1.02.968a2.5 2.5 0 1 1-3.237-3.237c.464-.18.894-.527.967-1.02a1.026 1.026 0 0 0-.289-.877l-1.568-1.568A2.402 2.402 0 0 1 1.998 12c0-.617.236-1.234.706-1.704L4.315 8.685a.98.98 0 0 1 .837-.276c.47.07.802.48.968.925a2.501 2.501 0 1 0 3.214-3.214c-.446-.166-.855-.497-.925-.968a.979.979 0 0 1 .276-.837l1.61-1.61a2.404 2.404 0 0 1 1.705-.707c.617 0 1.234.236 1.704.706l1.568 1.568c.23.23.556.338.877.29.493-.074.84-.504 1.02-.968a2.5 2.5 0 1 1 3.237 3.237c-.464.18-.894.527-.967 1.02z"/>', tags: ['puzzle', 'piece', 'plugin', 'extension', 'module'] },
    ],
  },

  // ─────────────────────────── LOCATION ───────────────────────────
  {
    name: 'Location',
    icons: [
      { name: 'map-pin', paths: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>', tags: ['location', 'pin', 'place', 'map'] },
      { name: 'map', paths: '<polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/>', tags: ['map', 'location', 'geography'] },
      { name: 'globe', paths: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>', tags: ['world', 'globe', 'earth', 'international'] },
      { name: 'compass', paths: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>', tags: ['compass', 'direction', 'navigation'] },
      { name: 'home', paths: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>', tags: ['home', 'house', 'building'] },
      { name: 'building', paths: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M8 10h.01"/><path d="M16 10h.01"/><path d="M8 14h.01"/><path d="M16 14h.01"/>', tags: ['building', 'office', 'company'] },
      { name: 'warehouse', paths: '<path d="M22 8.35V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35A2 2 0 0 1 3.26 6.5l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35z"/><path d="M6 18h12"/><path d="M6 14h12"/><rect x="9" y="18" width="6" height="4"/>', tags: ['warehouse', 'storage', 'factory', 'depot'] },
      { name: 'landmark', paths: '<line x1="3" y1="22" x2="21" y2="22"/><line x1="6" y1="18" x2="6" y2="11"/><line x1="10" y1="18" x2="10" y2="11"/><line x1="14" y1="18" x2="14" y2="11"/><line x1="18" y1="18" x2="18" y2="11"/><polygon points="12 2 20 7 4 7"/><line x1="2" y1="18" x2="22" y2="18"/>', tags: ['landmark', 'bank', 'government', 'institution', 'monument'] },
      { name: 'mountain', paths: '<path d="M8 3l4 8 5-5 7 14H2L8 3z"/>', tags: ['mountain', 'landscape', 'nature', 'terrain'] },
      { name: 'tent', paths: '<path d="M3.5 21L14 3"/><path d="M20.5 21L10 3"/><path d="M15.5 21l-3-5.25-3 5.25"/><line x1="2" y1="21" x2="22" y2="21"/>', tags: ['tent', 'camp', 'outdoor', 'event'] },
    ],
  },

  // ─────────────────────────── COMMUNICATION ───────────────────────────
  {
    name: 'Communication',
    icons: [
      { name: 'mail', paths: '<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22 6 12 13 2 6"/>', tags: ['email', 'mail', 'message', 'letter'] },
      { name: 'message-circle', paths: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>', tags: ['chat', 'message', 'comment'] },
      { name: 'phone', paths: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>', tags: ['phone', 'call', 'contact'] },
      { name: 'bell', paths: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>', tags: ['notification', 'alert', 'bell'] },
      { name: 'megaphone', paths: '<path d="M3 11l18-5v12L3 13v-2z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>', tags: ['announce', 'megaphone', 'broadcast'] },
      { name: 'inbox', paths: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>', tags: ['inbox', 'mail', 'receive', 'tray'] },
      { name: 'send', paths: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>', tags: ['send', 'submit', 'paper-plane'] },
      { name: 'rss', paths: '<path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/>', tags: ['rss', 'feed', 'subscribe', 'blog'] },
      { name: 'radio', paths: '<circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/>', tags: ['radio', 'signal', 'broadcast', 'wireless'] },
      { name: 'at-sign', paths: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94"/>', tags: ['email', 'at', 'mention', 'address'] },
    ],
  },

  // ─────────────────────────── TECH ───────────────────────────
  {
    name: 'Tech',
    icons: [
      { name: 'code', paths: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>', tags: ['code', 'programming', 'developer'] },
      { name: 'terminal', paths: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>', tags: ['terminal', 'console', 'command'] },
      { name: 'cpu', paths: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="14" x2="23" y2="14"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="14" x2="4" y2="14"/>', tags: ['cpu', 'processor', 'chip', 'hardware'] },
      { name: 'server', paths: '<rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/>', tags: ['server', 'hosting', 'infrastructure'] },
      { name: 'cloud', paths: '<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>', tags: ['cloud', 'weather', 'storage'] },
      { name: 'wifi', paths: '<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/>', tags: ['wifi', 'internet', 'wireless'] },
      { name: 'plug', paths: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a6 6 0 0 1-12 0V8z"/>', tags: ['plugin', 'power', 'connect'] },
      { name: 'monitor', paths: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>', tags: ['monitor', 'screen', 'display', 'desktop'] },
      { name: 'smartphone', paths: '<rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>', tags: ['phone', 'mobile', 'device', 'app'] },
      { name: 'tablet', paths: '<rect x="4" y="2" width="16" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>', tags: ['tablet', 'ipad', 'device'] },
      { name: 'hard-drive', paths: '<line x1="22" y1="12" x2="2" y2="12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><line x1="6" y1="16" x2="6.01" y2="16"/><line x1="10" y1="16" x2="10.01" y2="16"/>', tags: ['hard-drive', 'disk', 'storage', 'hdd', 'ssd'] },
      { name: 'bluetooth', paths: '<polyline points="6.5 6.5 17.5 17.5 12 23V1l5.5 5.5-11 11"/>', tags: ['bluetooth', 'wireless', 'connect'] },
      { name: 'printer', paths: '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>', tags: ['printer', 'print', 'output'] },
      { name: 'qr-code', paths: '<rect x="2" y="2" width="6" height="6"/><rect x="16" y="2" width="6" height="6"/><rect x="2" y="16" width="6" height="6"/><rect x="16" y="16" width="2" height="2"/><rect x="20" y="16" width="2" height="2"/><rect x="16" y="20" width="2" height="2"/><rect x="20" y="20" width="2" height="2"/><rect x="12" y="2" width="2" height="2"/><rect x="12" y="8" width="2" height="2"/><rect x="12" y="14" width="2" height="2"/><rect x="12" y="20" width="2" height="2"/>', tags: ['qr', 'scan', 'barcode'] },
      { name: 'bot', paths: '<rect x="3" y="11" width="18" height="10" rx="2"/><circle cx="12" cy="5" r="2"/><path d="M12 7v4"/><line x1="8" y1="16" x2="8" y2="16.01"/><line x1="16" y1="16" x2="16" y2="16.01"/>', tags: ['bot', 'robot', 'ai', 'automation'] },
      { name: 'circuit-board', paths: '<rect x="2" y="2" width="20" height="20" rx="2"/><path d="M14.5 2v4.5"/><path d="M7 2v2"/><path d="M7 22v-2"/><path d="M2 10h4"/><path d="M22 10h-2"/><path d="M18 14h4"/><path d="M2 18h4"/><circle cx="14" cy="10" r="2"/><circle cx="8" cy="18" r="2"/>', tags: ['circuit', 'board', 'electronics', 'pcb'] },
    ],
  },

  // ─────────────────────────── ACTIONS ───────────────────────────
  {
    name: 'Actions',
    icons: [
      { name: 'plus-circle', paths: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>', tags: ['add', 'create', 'new', 'plus'] },
      { name: 'settings', paths: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>', tags: ['settings', 'config', 'gear', 'preferences'] },
      { name: 'search', paths: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>', tags: ['search', 'find', 'lookup'] },
      { name: 'eye', paths: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>', tags: ['view', 'visible', 'eye', 'watch'] },
      { name: 'edit', paths: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>', tags: ['edit', 'pencil', 'write'] },
      { name: 'trash', paths: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>', tags: ['delete', 'remove', 'trash'] },
      { name: 'download', paths: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>', tags: ['download', 'save', 'export'] },
      { name: 'upload', paths: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>', tags: ['upload', 'import'] },
      { name: 'refresh', paths: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>', tags: ['refresh', 'reload', 'sync'] },
      { name: 'scissors', paths: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/>', tags: ['cut', 'scissors', 'trim'] },
      { name: 'target', paths: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>', tags: ['target', 'goal', 'aim', 'focus'] },
      { name: 'crosshair', paths: '<circle cx="12" cy="12" r="10"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/>', tags: ['crosshair', 'aim', 'precision', 'scope'] },
      { name: 'sliders', paths: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>', tags: ['sliders', 'controls', 'adjust', 'config'] },
    ],
  },

  // ─────────────────────────── FINANCE ───────────────────────────
  {
    name: 'Finance',
    icons: [
      { name: 'dollar-sign', paths: '<line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>', tags: ['money', 'dollar', 'currency', 'finance'] },
      { name: 'credit-card', paths: '<rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/>', tags: ['payment', 'card', 'credit'] },
      { name: 'wallet', paths: '<rect x="2" y="5" width="20" height="16" rx="2"/><path d="M16 14h.01"/><path d="M2 10h20"/>', tags: ['wallet', 'money', 'payment'] },
      { name: 'banknote', paths: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01"/><path d="M18 12h.01"/>', tags: ['banknote', 'bill', 'money', 'cash'] },
      { name: 'coins', paths: '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/>', tags: ['coins', 'money', 'currency', 'token'] },
      { name: 'receipt', paths: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1-2-1z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 17.5v-11"/>', tags: ['receipt', 'invoice', 'bill', 'transaction'] },
      { name: 'piggy-bank', paths: '<path d="M19 5c-1.5 0-2.8 1.4-3 2-3.5-1.5-11-.3-11 5 0 1.8 0 3 2 4.5V20h4v-2h3v2h4v-4c1-.5 1.7-1 2-2h2v-4h-2c0-1-.5-1.5-1-2"/><path d="M2 9.5a1 1 0 0 1 1-1 4 4 0 0 1 3.5 2"/><circle cx="14" cy="10" r="0.5"/>', tags: ['savings', 'bank', 'pig', 'money'] },
      { name: 'landmark-finance', paths: '<line x1="3" y1="22" x2="21" y2="22"/><line x1="6" y1="18" x2="6" y2="11"/><line x1="10" y1="18" x2="10" y2="11"/><line x1="14" y1="18" x2="14" y2="11"/><line x1="18" y1="18" x2="18" y2="11"/><polygon points="12 2 20 7 4 7"/><line x1="2" y1="18" x2="22" y2="18"/>', tags: ['bank', 'finance', 'institution', 'government'] },
    ],
  },

  // ─────────────────────────── SCIENCE ───────────────────────────
  {
    name: 'Science',
    icons: [
      { name: 'flask', paths: '<path d="M9 3h6"/><path d="M10 3v7.4a2 2 0 0 1-.5 1.3L4 19a2 2 0 0 0 1.5 3h13a2 2 0 0 0 1.5-3l-5.5-7.3a2 2 0 0 1-.5-1.3V3"/>', tags: ['science', 'lab', 'experiment', 'chemistry'] },
      { name: 'atom', paths: '<circle cx="12" cy="12" r="1"/><path d="M20.2 20.2c2.04-2.03.02-7.36-4.5-11.9-4.54-4.52-9.87-6.54-11.9-4.5-2.04 2.03-.02 7.36 4.5 11.9 4.54 4.52 9.87 6.54 11.9 4.5z"/><path d="M15.7 15.7c4.52-4.54 6.54-9.87 4.5-11.9-2.03-2.04-7.36-.02-11.9 4.5-4.52 4.54-6.54 9.87-4.5 11.9 2.03 2.04 7.36.02 11.9-4.5z"/>', tags: ['atom', 'science', 'physics', 'molecule'] },
      { name: 'zap', paths: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>', tags: ['lightning', 'energy', 'power', 'fast'] },
      { name: 'thermometer', paths: '<path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"/>', tags: ['temperature', 'weather', 'health'] },
      { name: 'microscope', paths: '<path d="M6 18h8"/><path d="M3 22h18"/><path d="M14 22a7 7 0 1 0 0-14h-1"/><path d="M9 14h2"/><path d="M9 12a2 2 0 0 1-2-2V6h6v4a2 2 0 0 1-2 2z"/><path d="M12 6V3a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v3"/>', tags: ['microscope', 'research', 'lab', 'biology'] },
      { name: 'dna', paths: '<path d="M2 15c6.667-6 13.333 0 20-6"/><path d="M9 22c1.798-1.998 2.518-3.995 2.807-5.993"/><path d="M15 2c-1.798 1.998-2.518 3.995-2.807 5.993"/><path d="M17 6l-2.5 2.5"/><path d="M14 8l-1 1"/><path d="M7 18l2.5-2.5"/><path d="M3.5 14.5l.5-.5"/><path d="M20 9l.5-.5"/><path d="M6.5 12.5L7 12"/><path d="M16.5 10.5l.5-.5"/><path d="M10 16l1.5-1.5"/>', tags: ['dna', 'genetics', 'biology', 'helix', 'gene'] },
      { name: 'test-tube', paths: '<path d="M14.5 2v17.5c0 1.4-1.1 2.5-2.5 2.5h0c-1.4 0-2.5-1.1-2.5-2.5V2"/><path d="M8.5 2h7"/><path d="M14.5 16h-5"/>', tags: ['test-tube', 'lab', 'sample', 'experiment'] },
      { name: 'magnet', paths: '<path d="M6 15a6 6 0 0 0 12 0"/><path d="M6 15V7c0-1.1.9-2 2-2h0a2 2 0 0 1 2 2v8"/><path d="M18 15V7c0-1.1-.9-2-2-2h0a2 2 0 0 0-2 2v8"/><line x1="6" y1="7" x2="10" y2="7"/><line x1="14" y1="7" x2="18" y2="7"/>', tags: ['magnet', 'attract', 'physics', 'field'] },
      { name: 'telescope', paths: '<path d="M10.065 12.493l-6.18 1.318a.934.934 0 0 1-1.108-.702l-.537-2.15a1.07 1.07 0 0 1 .691-1.265l13.504-4.44"/><path d="M13.56 11.747l4.332-.924"/><path d="M16 21l-3.105-6.21"/><path d="M16.485 5.94a2 2 0 0 1 1.455-2.425l1.09-.272a1 1 0 0 1 1.212.727l1.515 6.06a1 1 0 0 1-.727 1.213l-1.09.272a2 2 0 0 1-2.425-1.455z"/><path d="M6.158 8.633l1.114 4.456"/>', tags: ['telescope', 'astronomy', 'space', 'observe'] },
      { name: 'radiation', paths: '<path d="M12 12h0.01"/><path d="M7.5 4.2c-.3-.5-.9-.6-1.4-.4C3.9 5.1 2.3 7.3 2 10c0 .5.4 1 .9 1H8c.5 0 .9-.4 1-.9.3-1 .8-1.8 1.5-2.5.4-.3.4-1 .1-1.4z"/><path d="M21.1 11H16c-.5 0-.9.4-1 .9-.2 1-.7 1.8-1.4 2.5-.3.4-.3 1 .1 1.4l3.3 3.3c.4.3 1 .3 1.3-.1 1.5-1.8 2.4-4 2.6-6.4.1-.5-.3-1.1-.8-1.1z"/><path d="M7.5 19.8c-.3.5-.1 1.1.4 1.3 1.6.7 3.4 1 5.2.8.5-.1.9-.5.8-1l-1.4-5.2c-.1-.5-.6-.8-1.1-.7-1 .2-1.9.7-2.6 1.4-.4.3-.6 1-.3 1.4z"/>', tags: ['radiation', 'nuclear', 'hazard', 'energy'] },
    ],
  },

  // ─────────────────────────── FILES ───────────────────────────
  {
    name: 'Files',
    icons: [
      { name: 'file', paths: '<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/>', tags: ['file', 'document', 'page'] },
      { name: 'file-text', paths: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>', tags: ['file', 'document', 'text', 'report'] },
      { name: 'folder', paths: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>', tags: ['folder', 'directory'] },
      { name: 'clipboard', paths: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>', tags: ['clipboard', 'copy', 'paste'] },
      { name: 'book', paths: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>', tags: ['book', 'read', 'knowledge'] },
      { name: 'image', paths: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>', tags: ['image', 'photo', 'picture'] },
      { name: 'newspaper', paths: '<path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M18 14h-8"/><path d="M15 18h-5"/><path d="M10 6h8v4h-8z"/>', tags: ['newspaper', 'article', 'news', 'press', 'media'] },
      { name: 'scroll', paths: '<path d="M8 21h12a2 2 0 0 0 2-2v-2H10v2a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v3h4"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/>', tags: ['scroll', 'document', 'paper', 'ancient', 'parchment'] },
      { name: 'bookmark', paths: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>', tags: ['bookmark', 'save', 'favorite', 'mark'] },
      { name: 'notebook', paths: '<path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><rect x="4" y="2" width="16" height="20" rx="2"/>', tags: ['notebook', 'journal', 'diary', 'notes'] },
      { name: 'presentation', paths: '<path d="M2 3h20"/><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3"/><path d="M7 21l5-5 5 5"/>', tags: ['presentation', 'slides', 'lecture', 'screen'] },
    ],
  },

  // ─────────────────────────── NATURE ───────────────────────────
  {
    name: 'Nature',
    icons: [
      { name: 'sun', paths: '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>', tags: ['sun', 'light', 'day', 'weather'] },
      { name: 'moon', paths: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>', tags: ['moon', 'night', 'dark'] },
      { name: 'star', paths: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>', tags: ['star', 'favorite', 'rating'] },
      { name: 'leaf', paths: '<path d="M11 20A7 7 0 0 1 9.8 6.9C15.5 4.9 17 3.5 19 2c1 2 2 4.5 2 8 0 5.5-4.78 10-10 10z"/><path d="M2 21c0-3 1.85-5.36 5.08-6"/>', tags: ['leaf', 'nature', 'eco', 'plant'] },
      { name: 'droplet', paths: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>', tags: ['water', 'drop', 'rain'] },
      { name: 'tree-pine', paths: '<path d="M17 14l3-3.3a1 1 0 0 0-.7-1.7H13l3-3.3a1 1 0 0 0-.7-1.7H8.7a1 1 0 0 0-.7 1.7l3 3.3H4.7a1 1 0 0 0-.7 1.7L7 14H4.7a1 1 0 0 0-.7 1.7l6.3 6.3a1 1 0 0 0 1.4 0l6.3-6.3A1 1 0 0 0 17 14z"/><path d="M12 22v-3"/>', tags: ['tree', 'pine', 'forest', 'nature', 'evergreen'] },
      { name: 'flower', paths: '<path d="M12 7.5a4.5 4.5 0 1 1 4.5 4.5M12 7.5A4.5 4.5 0 1 0 7.5 12M12 7.5V9m-4.5 3a4.5 4.5 0 1 0 4.5 4.5M7.5 12H9m3 4.5a4.5 4.5 0 1 0 4.5-4.5M12 16.5V15m4.5-3a4.5 4.5 0 1 0-4.5-4.5M16.5 12H15"/><circle cx="12" cy="12" r="3"/>', tags: ['flower', 'bloom', 'plant', 'garden', 'rose'] },
      { name: 'sprout', paths: '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>', tags: ['sprout', 'seedling', 'grow', 'plant', 'organic'] },
      { name: 'flame', paths: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>', tags: ['flame', 'fire', 'hot', 'burn'] },
      { name: 'snowflake', paths: '<line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/><path d="M20 16l-4-4 4-4"/><path d="M4 8l4 4-4 4"/><path d="M16 4l-4 4-4-4"/><path d="M8 20l4-4 4 4"/>', tags: ['snowflake', 'winter', 'cold', 'ice', 'frozen'] },
      { name: 'waves', paths: '<path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>', tags: ['waves', 'water', 'sea', 'ocean'] },
    ],
  },

  // ─────────────────────────── TRANSPORT ───────────────────────────
  {
    name: 'Transport',
    icons: [
      { name: 'truck', paths: '<rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>', tags: ['truck', 'delivery', 'shipping', 'logistics'] },
      { name: 'plane', paths: '<path d="M17.8 19.2L16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>', tags: ['plane', 'flight', 'travel', 'airplane'] },
      { name: 'anchor', paths: '<circle cx="12" cy="5" r="3"/><line x1="12" y1="22" x2="12" y2="8"/><path d="M5 12H2a10 10 0 0 0 20 0h-3"/>', tags: ['anchor', 'ship', 'maritime'] },
      { name: 'car', paths: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>', tags: ['car', 'vehicle', 'automobile', 'drive'] },
      { name: 'bike', paths: '<circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/>', tags: ['bike', 'bicycle', 'cycling', 'transport'] },
      { name: 'bus', paths: '<path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>', tags: ['bus', 'transit', 'transport', 'public'] },
      { name: 'train', paths: '<rect x="4" y="3" width="16" height="16" rx="2"/><path d="M4 11h16"/><path d="M12 3v8"/><path d="M8 19l-2 3"/><path d="M18 22l-2-3"/><path d="M8 15h0"/><path d="M16 15h0"/>', tags: ['train', 'rail', 'subway', 'metro'] },
      { name: 'ship', paths: '<path d="M2 21c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M19.38 20A11.6 11.6 0 0 0 21 14l-9-4-9 4c0 2.9.94 5.34 2.81 7.76"/><path d="M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6"/><path d="M12 1v4"/>', tags: ['ship', 'boat', 'vessel', 'cruise'] },
      { name: 'rocket', paths: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>', tags: ['rocket', 'launch', 'space', 'startup'] },
    ],
  },

  // ─────────────────────────── SECURITY ───────────────────────────
  {
    name: 'Security',
    icons: [
      { name: 'shield', paths: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>', tags: ['shield', 'security', 'protect'] },
      { name: 'lock', paths: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>', tags: ['lock', 'secure', 'private'] },
      { name: 'unlock', paths: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>', tags: ['unlock', 'open', 'access'] },
      { name: 'flag', paths: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>', tags: ['flag', 'report', 'mark'] },
      { name: 'alert-triangle', paths: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>', tags: ['alert', 'warning', 'danger', 'caution'] },
      { name: 'alert-circle', paths: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>', tags: ['alert', 'info', 'warning', 'error'] },
      { name: 'shield-check', paths: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>', tags: ['shield', 'verified', 'secure', 'check'] },
      { name: 'fingerprint', paths: '<path d="M2 12C2 6.5 6.5 2 12 2a10 10 0 0 1 8 4"/><path d="M5 19.5C5.5 18 6 15 6 12c0-.7.12-1.37.34-2"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M9 6.8a6 6 0 0 1 9 5.2c0 .47 0 1.17-.02 2"/>', tags: ['fingerprint', 'identity', 'biometric', 'auth'] },
      { name: 'scan', paths: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="12" x2="17" y2="12"/>', tags: ['scan', 'barcode', 'qr', 'reader'] },
    ],
  },

  // ─────────────────────────── MEDICAL ───────────────────────────
  {
    name: 'Medical',
    icons: [
      { name: 'stethoscope', paths: '<path d="M4.8 2.62L3 5.02A2 2 0 0 0 2.76 7H5.24A2 2 0 0 0 5 5.02L3.2 2.62a1 1 0 0 1 1.6 0"/><path d="M8 2.62L6.2 5.02A2 2 0 0 0 5.96 7H8.44A2 2 0 0 0 8.2 5.02L6.4 2.62a1 1 0 0 1 1.6 0"/><path d="M4 7v4a5 5 0 0 0 5 5h0"/><path d="M9 12v1a4 4 0 0 0 8 0v-1"/><circle cx="18" cy="12" r="2"/>', tags: ['stethoscope', 'doctor', 'medical', 'health'] },
      { name: 'heartbeat', paths: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>', tags: ['heartbeat', 'ecg', 'pulse', 'health', 'vital'] },
      { name: 'pill', paths: '<path d="M10.5 1.5l-8 8a4.95 4.95 0 0 0 7 7l8-8a4.95 4.95 0 0 0-7-7z"/><path d="M14.5 9.5L6.5 17.5"/>', tags: ['pill', 'medicine', 'drug', 'pharmacy'] },
      { name: 'syringe', paths: '<path d="M18 2l4 4"/><path d="M17 7l3-3"/><path d="m19 9-8.7 8.7c-.4.4-1 .4-1.4 0L5.3 14.1c-.4-.4-.4-1 0-1.4L14 4"/><path d="M5 14l-2 2"/><path d="M7 12l-2 2"/><path d="M11 8l-2 2"/><path d="m2 19 3 3"/>', tags: ['syringe', 'injection', 'vaccine', 'medical'] },
      { name: 'hospital', paths: '<path d="M12 6v4"/><path d="M14 14h-4"/><path d="M14 18h-4"/><path d="M14 8h-4"/><path d="M18 12h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h2"/><path d="M18 22V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v18"/>', tags: ['hospital', 'clinic', 'medical', 'building'] },
      { name: 'ambulance', paths: '<path d="M10 10H6"/><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.63l-3.56-4.45A1 1 0 0 0 17.44 9H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>', tags: ['ambulance', 'emergency', 'medical', 'vehicle'] },
      { name: 'bandage', paths: '<path d="M18 11.5V9a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v1.4"/><path d="M14 10V8a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v2"/><path d="M10 9.9V9a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v5"/><path d="M6 14v0a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v0"/><path d="M18 11v0a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 17"/>', tags: ['bandage', 'healing', 'wound', 'first-aid'] },
      { name: 'cross', paths: '<path d="M11 2a2 2 0 0 0-2 2v5H4a2 2 0 0 0-2 2v2c0 1.1.9 2 2 2h5v5c0 1.1.9 2 2 2h2a2 2 0 0 0 2-2v-5h5a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2h-5V4a2 2 0 0 0-2-2h-2z"/>', tags: ['cross', 'medical', 'health', 'plus', 'hospital'] },
    ],
  },

  // ─────────────────────────── EDUCATION ───────────────────────────
  {
    name: 'Education',
    icons: [
      { name: 'graduation', paths: '<path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>', tags: ['graduation', 'education', 'school', 'university', 'cap'] },
      { name: 'school', paths: '<path d="M14 22v-4a2 2 0 1 0-4 0v4"/><path d="m18 10 4 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8l4-2"/><path d="M18 5v17"/><path d="m4 6 8-4 8 4"/><path d="M6 5v17"/><circle cx="12" cy="9" r="2"/>', tags: ['school', 'education', 'building', 'academy'] },
      { name: 'pencil', paths: '<path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>', tags: ['pencil', 'write', 'draw', 'edit'] },
      { name: 'ruler', paths: '<path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0z"/><path d="M14.5 12.5l2-2"/><path d="M11.5 9.5l2-2"/><path d="M8.5 6.5l2-2"/><path d="M17.5 15.5l2-2"/>', tags: ['ruler', 'measure', 'tool', 'design'] },
      { name: 'calculator', paths: '<rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="16" y1="14" x2="16" y2="18"/><line x1="8" y1="10" x2="8.01" y2="10"/><line x1="12" y1="10" x2="12.01" y2="10"/><line x1="16" y1="10" x2="16.01" y2="10"/><line x1="8" y1="14" x2="8.01" y2="14"/><line x1="12" y1="14" x2="12.01" y2="14"/><line x1="8" y1="18" x2="8.01" y2="18"/><line x1="12" y1="18" x2="12.01" y2="18"/>', tags: ['calculator', 'math', 'compute', 'accounting'] },
      { name: 'library', paths: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M12 6v7"/><path d="M8 13V6l4 3.5L16 6v7"/>', tags: ['library', 'books', 'reading', 'study'] },
      { name: 'languages', paths: '<path d="M5 8l6 6"/><path d="M4 14l6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="M22 22l-5-10-5 10"/><path d="M14 18h6"/>', tags: ['languages', 'translate', 'globe', 'international'] },
      { name: 'palette', paths: '<circle cx="13.5" cy="6.5" r="1.5"/><circle cx="17.5" cy="10.5" r="1.5"/><circle cx="8.5" cy="7.5" r="1.5"/><circle cx="6.5" cy="12.5" r="1.5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.555C21.965 6.012 17.461 2 12 2z"/>', tags: ['palette', 'art', 'color', 'design', 'paint'] },
    ],
  },

  // ─────────────────────────── FOOD & DRINK ───────────────────────────
  {
    name: 'Food & Drink',
    icons: [
      { name: 'coffee', paths: '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8z"/><line x1="6" y1="2" x2="6" y2="4"/><line x1="10" y1="2" x2="10" y2="4"/><line x1="14" y1="2" x2="14" y2="4"/>', tags: ['coffee', 'drink', 'cup', 'cafe', 'beverage'] },
      { name: 'wine', paths: '<path d="M8 22h8"/><path d="M7 10h10"/><path d="M12 15v7"/><path d="M12 15a5 5 0 0 0 5-5c0-2-.5-4-2-8H9c-1.5 4-2 6-2 8a5 5 0 0 0 5 5z"/>', tags: ['wine', 'glass', 'drink', 'alcohol', 'beverage'] },
      { name: 'beer', paths: '<path d="M17 11h1a3 3 0 0 1 0 6h-1"/><path d="M9 12v6"/><path d="M13 12v6"/><path d="M14 7.5c-1 0-1.44.5-3 .5s-2-.5-3-.5-1.72.5-2.5.5a2.5 2.5 0 0 1 0-5c.78 0 1.57.5 2.5.5S9.44 3 11 3s2 .5 3 .5 1.72-.5 2.5-.5a2.5 2.5 0 0 1 0 5c-.78 0-1.5-.5-2.5-.5z"/><path d="M5 8v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/>', tags: ['beer', 'drink', 'pub', 'alcohol'] },
      { name: 'utensils', paths: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2v0a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7"/>', tags: ['utensils', 'food', 'restaurant', 'dining', 'cutlery'] },
      { name: 'pizza', paths: '<path d="M15 11h.01"/><path d="M11 15h.01"/><path d="M16 16h.01"/><path d="M2 16l20 6-6-20A20 20 0 0 0 2 16"/><path d="M5.71 17.11a17.04 17.04 0 0 1 11.4-11.4"/>', tags: ['pizza', 'food', 'slice', 'meal'] },
      { name: 'cake', paths: '<path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8"/><path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1"/><path d="M2 21h20"/><path d="M7 8v3"/><path d="M12 8v3"/><path d="M17 8v3"/><path d="M7 4h.01"/><path d="M12 4h.01"/><path d="M17 4h.01"/>', tags: ['cake', 'birthday', 'dessert', 'celebration'] },
      { name: 'apple', paths: '<path d="M12 20.94c1.5 0 2.75 1.06 4 1.06 3 0 6-8 6-12.22A4.91 4.91 0 0 0 17 5c-2.22 0-4 1.44-5 2-1-.56-2.78-2-5-2a4.9 4.9 0 0 0-5 4.78C2 14 5 22 8 22c1.25 0 2.5-1.06 4-1.06z"/><path d="M10 2c1 .5 2 2 2 5"/>', tags: ['apple', 'fruit', 'food', 'healthy'] },
      { name: 'egg', paths: '<path d="M12 22c6.23-.05 7.87-5.57 7.5-10-.36-4.34-3.95-9.96-7.5-10-3.55.04-7.14 5.66-7.5 10-.37 4.43 1.27 9.95 7.5 10z"/>', tags: ['egg', 'food', 'breakfast', 'ingredient'] },
      { name: 'cherry', paths: '<path d="M2 17a5 5 0 0 0 10 0c0-2.76-2.5-5-5-3-2.5-2-5 .24-5 3z"/><path d="M12 17a5 5 0 0 0 10 0c0-2.76-2.5-5-5-3-2.5-2-5 .24-5 3z"/><path d="M7 14c3.22-2.91 4.29-8.75 5-12 1.66 2.38 4.94 9 5 12"/><path d="M22 9c-4.6 0-7.2-7-12-7"/>', tags: ['cherry', 'fruit', 'food', 'berry'] },
    ],
  },

  // ─────────────────────────── MUSIC & MEDIA ───────────────────────────
  {
    name: 'Music & Media',
    icons: [
      { name: 'music', paths: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>', tags: ['music', 'note', 'song', 'audio'] },
      { name: 'headphones', paths: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/>', tags: ['headphones', 'audio', 'music', 'listen'] },
      { name: 'mic', paths: '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>', tags: ['microphone', 'voice', 'record', 'podcast'] },
      { name: 'video', paths: '<polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/>', tags: ['video', 'camera', 'film', 'record'] },
      { name: 'camera', paths: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>', tags: ['camera', 'photo', 'picture', 'capture'] },
      { name: 'film', paths: '<rect x="2" y="2" width="20" height="20" rx="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="2" y1="7" x2="7" y2="7"/><line x1="2" y1="17" x2="7" y2="17"/><line x1="17" y1="17" x2="22" y2="17"/><line x1="17" y1="7" x2="22" y2="7"/>', tags: ['film', 'movie', 'cinema', 'reel'] },
      { name: 'play-circle', paths: '<circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/>', tags: ['play', 'video', 'media', 'start'] },
      { name: 'speaker', paths: '<rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="14" r="4"/><line x1="12" y1="6" x2="12.01" y2="6"/>', tags: ['speaker', 'audio', 'sound', 'music'] },
      { name: 'podcast', paths: '<circle cx="12" cy="11" r="1"/><path d="M11 14a1 1 0 0 1 2 0v7"/><path d="M16 8a5 5 0 0 0-8 0"/><path d="M19 5a9 9 0 0 0-14 0"/>', tags: ['podcast', 'broadcast', 'audio', 'show'] },
      { name: 'tv', paths: '<rect x="2" y="7" width="20" height="15" rx="2"/><polyline points="17 2 12 7 7 2"/>', tags: ['tv', 'television', 'screen', 'monitor'] },
    ],
  },

  // ─────────────────────────── ANIMALS ───────────────────────────
  {
    name: 'Animals',
    icons: [
      { name: 'dog', paths: '<path d="M10 5.172C10 3.782 8.423 2.679 6.5 3c-2.823.47-4.113 6.006-4 7 .08.703 1.725 1.722 3.656 1 1.261-.472 1.96-1.45 2.344-2.5"/><path d="M14.267 5.172c0-1.39 1.577-2.493 3.5-2.172 2.823.47 4.113 6.006 4 7-.08.703-1.725 1.722-3.656 1-1.261-.472-1.855-1.45-2.239-2.5"/><path d="M8 14v.5"/><path d="M16 14v.5"/><path d="M11.25 16.25h1.5L12 17l-.75-.75z"/><path d="M4.42 11.247A13.152 13.152 0 0 0 4 14.556C4 18.728 7.582 21 12 21s8-2.272 8-6.444c0-1.061-.162-2.2-.493-3.309m-9.243-6.082A8.801 8.801 0 0 1 12 5c.78 0 1.5.108 2.161.306"/>', tags: ['dog', 'pet', 'animal', 'puppy'] },
      { name: 'cat', paths: '<path d="M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.75 6.92-.83.63.63.97 1.41 1.05 2.23C22.36 9.12 22 12 22 12l-.77 1.15c-.31.47-.77.83-1.3 1.04l-.74.26C18.43 17.59 15.5 20 12 20s-6.43-2.41-7.19-5.55l-.74-.26c-.53-.21-.99-.57-1.3-1.04L2 12s-.36-2.88.03-5.34c.08-.82.42-1.6 1.05-2.23C4.97 2.51 8.22 3.26 10 5.26c.65-.17 1.33-.26 2-.26z"/><path d="M8 14v.5"/><path d="M16 14v.5"/><path d="M11.25 16.25h1.5L12 17l-.75-.75z"/>', tags: ['cat', 'pet', 'animal', 'kitten'] },
      { name: 'bird', paths: '<path d="M16 7h.01"/><path d="M3.4 18H12a8 8 0 0 0 8-8V7a4 4 0 0 0-7.28-2.3L2 20"/><path d="m20 7 2 .5-2 .5"/><path d="M10 18v3"/><path d="M14 17.75V21"/><path d="M7 18a6 6 0 0 0 3.84-10.61"/>', tags: ['bird', 'animal', 'nature', 'sparrow'] },
      { name: 'fish', paths: '<path d="M6.5 12c.94-3.46 4.94-6 8.5-6 3.56 0 6.06 2.54 7 6-.94 3.46-3.44 6-7 6-3.56 0-7.56-2.54-8.5-6z"/><path d="M18 12v.5"/><path d="M16 17.93a9.77 9.77 0 0 1 0-11.86"/><path d="M7 10.67C5 12 4 13 2 16"/><path d="M7 13.33C5 12 4 11 2 8"/>', tags: ['fish', 'animal', 'aquatic', 'sea', 'marine'] },
      { name: 'bug', paths: '<rect x="8" y="6" width="8" height="14" rx="4"/><path d="M19 7l-3 2"/><path d="M5 7l3 2"/><path d="M19 19l-3-2"/><path d="M5 19l3-2"/><path d="M20 13h-4"/><path d="M4 13h4"/><path d="M10 4l1 2"/><path d="M14 4l-1 2"/>', tags: ['bug', 'insect', 'beetle', 'animal'] },
      { name: 'rabbit', paths: '<path d="M13 16a3 3 0 0 1 2.24 1"/><path d="M18 12h.01"/><path d="M18 21h-8a4 4 0 0 1-4-4 7 7 0 0 1 7-7h.2L9.6 6.4a1.93 1.93 0 1 1 2.8-2.8L15.8 7h.2c3.3 0 6 2.7 6 6v1a2 2 0 0 1-2 2h-1a3 3 0 0 0-3 3"/><path d="M13 22H4a2 2 0 0 1 0-4h12"/><path d="M13 6l4.35-3.47a1 1 0 0 1 1.6.49"/>', tags: ['rabbit', 'bunny', 'animal', 'pet'] },
      { name: 'paw', paths: '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="4" cy="8" r="2"/><path d="M12 18c4 0 7-1.5 7-4s-2-4-3.5-6c-1-.5-2.5 0-3.5 0s-2.5-.5-3.5 0C7 10 5 11.5 5 14s3 4 7 4z"/>', tags: ['paw', 'pet', 'animal', 'footprint'] },
      { name: 'turtle', paths: '<path d="M12 10c-1.7 0-3 1.3-3 3h6c0-1.7-1.3-3-3-3z"/><path d="M5.17 16c.56 2.01 2.77 4 6.83 4 4.06 0 6.27-1.99 6.83-4"/><path d="M3.82 13C3.3 11.72 3 10.39 3 9c0-5 4.03-7 9-7s9 2 9 7c0 1.39-.3 2.72-.82 4"/><path d="M12 10V3"/><path d="M3 13h18"/>', tags: ['turtle', 'tortoise', 'animal', 'slow'] },
    ],
  },

  // ─────────────────────────── SPORTS ───────────────────────────
  {
    name: 'Sports',
    icons: [
      { name: 'dumbbell', paths: '<path d="M6.5 6.5a3.5 3.5 0 1 0 0 7"/><path d="M17.5 10.5a3.5 3.5 0 1 0 0 7"/><path d="M14 14l-4-4"/><path d="M10 18l-2 2"/><path d="M16 8l-2-2"/>', tags: ['dumbbell', 'gym', 'fitness', 'exercise', 'weight'] },
      { name: 'medal', paths: '<path d="M7.21 15L2.66 7.14a2 2 0 0 1 .13-2.2L4.4 2.8A2 2 0 0 1 6 2h12a2 2 0 0 1 1.6.8l1.6 2.14a2 2 0 0 1 .14 2.2L16.79 15"/><path d="M11 12L5.12 2.2"/><path d="M13 12l5.88-9.8"/><path d="M8 7h8"/><circle cx="12" cy="17" r="5"/><path d="M12 18v-2h-.5"/>', tags: ['medal', 'award', 'winner', 'competition'] },
      { name: 'timer', paths: '<line x1="10" y1="2" x2="14" y2="2"/><line x1="12" y1="14" x2="12" y2="8"/><circle cx="12" cy="14" r="8"/>', tags: ['timer', 'stopwatch', 'clock', 'speed'] },
      { name: 'soccer', paths: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14 14 0 0 0-3 14"/><path d="M12 2a14 14 0 0 1 3 14"/><path d="M2 12a14 14 0 0 0 14-3"/><path d="M22 12a14 14 0 0 0-14-3"/><path d="M9 20.5a14 14 0 0 0 6 0"/>', tags: ['soccer', 'football', 'ball', 'sport'] },
      { name: 'flag-finish', paths: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/><path d="M4 3h4v4H4z"/><path d="M12 3h4v4h-4z"/><path d="M8 7h4v4H8z"/><path d="M16 7h4v4h-4z"/>', tags: ['flag', 'finish', 'race', 'checkered'] },
      { name: 'swords', paths: '<polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" y1="19" x2="19" y2="13"/><line x1="16" y1="16" x2="20" y2="20"/><line x1="19" y1="21" x2="21" y2="19"/><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/><line x1="5" y1="14" x2="9" y2="18"/><line x1="7" y1="17" x2="4" y2="20"/><line x1="3" y1="19" x2="5" y2="21"/>', tags: ['swords', 'battle', 'fight', 'game', 'combat'] },
    ],
  },

  // ─────────────────────────── LEGAL ───────────────────────────
  {
    name: 'Legal',
    icons: [
      { name: 'scale', paths: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/><line x1="12" y1="3" x2="12" y2="21"/><path d="M7 9l5-3 5 3"/><path d="M4 15.5l3-4.5 3 4.5"/><path d="M14 15.5l3-4.5 3 4.5"/>', tags: ['scale', 'justice', 'balance', 'law', 'legal'] },
      { name: 'gavel', paths: '<path d="M14 13l-7.5 7.5c-.83.83-2.17.83-3 0 0 0 0 0 0 0a2.12 2.12 0 0 1 0-3L11 10"/><path d="M16 16l6-6"/><path d="M16 16l-4-4"/><path d="m8 6 6-6 6 6-6 6-6-6z"/>', tags: ['gavel', 'judge', 'court', 'law', 'hammer'] },
      { name: 'stamp', paths: '<path d="M5 22h14"/><path d="M19.27 13.73A2.5 2.5 0 0 0 17.5 13h-11A2.5 2.5 0 0 0 4 15.5V17a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-1.5c0-.66-.26-1.3-.73-1.77z"/><path d="M14 13V8.5C14 7 15 7 15 5a3 3 0 0 0-6 0c0 2 1 2 1 3.5V13"/>', tags: ['stamp', 'approve', 'seal', 'official'] },
      { name: 'contract', paths: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M12 18v-6"/><path d="M8 18v-1"/><path d="M16 18v-3"/>', tags: ['contract', 'agreement', 'legal', 'document', 'signature'] },
      { name: 'handshake', paths: '<path d="M11 17h4l3-3"/><path d="M5.49 10.5A4 4 0 0 1 2 7V5a2 2 0 0 1 2-2h3.17a2 2 0 0 1 1.42.59l.83.83"/><path d="M18.51 10.5A4 4 0 0 0 22 7V5a2 2 0 0 0-2-2h-3.17a2 2 0 0 0-1.42.59l-.83.83"/><path d="M12 5l-3 3h0a3 3 0 0 0 0 4.24"/><path d="M15 5l-3 3"/><path d="M5 14l6 6"/><path d="M8 17l3 3"/>', tags: ['handshake', 'deal', 'agreement', 'partnership'] },
    ],
  },

  // ─────────────────────────── ENERGY & INDUSTRY ───────────────────────────
  {
    name: 'Energy & Industry',
    icons: [
      { name: 'factory', paths: '<path d="M2 20a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8l-7 5V8l-7 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z"/><path d="M17 18h1"/><path d="M12 18h1"/><path d="M7 18h1"/>', tags: ['factory', 'manufacturing', 'industry', 'production'] },
      { name: 'wrench', paths: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>', tags: ['wrench', 'tool', 'repair', 'maintenance'] },
      { name: 'hammer', paths: '<path d="M15 12l-8.5 8.5c-.83.83-2.17.83-3 0 0 0 0 0 0 0a2.12 2.12 0 0 1 0-3L12 9"/><path d="M17.64 15L22 10.64"/><path d="m20.91 11.7-1.25-1.25c-.6-.6-.93-1.4-.93-2.25v-.86L16.01 4.6a5.56 5.56 0 0 0-3.94-1.64H9l.92.82A6.18 6.18 0 0 1 12 8.4v1.56l2 2h2.47l2.26 1.91"/>', tags: ['hammer', 'tool', 'build', 'construct'] },
      { name: 'battery', paths: '<rect x="1" y="6" width="18" height="12" rx="2"/><line x1="23" y1="13" x2="23" y2="11"/><path d="M7 12h4"/><path d="M9 10v4"/>', tags: ['battery', 'power', 'energy', 'charge'] },
      { name: 'solar-panel', paths: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 12h20"/><path d="M12 4v16"/><path d="M2 8h10"/><path d="M12 16h10"/>', tags: ['solar', 'panel', 'energy', 'renewable', 'green'] },
      { name: 'wind', paths: '<path d="M17.7 7.7a2.5 2.5 0 1 1 1.8 4.3H2"/><path d="M9.6 4.6A2 2 0 1 1 11 8H2"/><path d="M12.6 19.4A2 2 0 1 0 14 16H2"/>', tags: ['wind', 'energy', 'turbine', 'weather'] },
      { name: 'fuel', paths: '<path d="M3 22V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v17"/><path d="M13 10h4a2 2 0 0 1 2 2v7"/><path d="M19 22V8.5a2.5 2.5 0 0 1 5 0V22"/><circle cx="22" cy="6" r="1"/><path d="M3 22h18"/>', tags: ['fuel', 'gas', 'petrol', 'station', 'pump'] },
      { name: 'construction', paths: '<rect x="2" y="6" width="20" height="8" rx="1"/><path d="M17 14v7"/><path d="M7 14v7"/><path d="M17 3v3"/><path d="M7 3v3"/><path d="M10 14L2.3 6.3"/><path d="M14 6l7.7 7.7"/><path d="M8 6l8 8"/>', tags: ['construction', 'build', 'barrier', 'caution'] },
      { name: 'bolt', paths: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>', tags: ['bolt', 'electricity', 'power', 'fast', 'lightning'] },
      { name: 'cog', paths: '<circle cx="12" cy="12" r="3"/><path d="M3.34 17a10 10 0 0 1-.5-1.35l-1.68-.73a1 1 0 0 1-.54-1.18l.54-2.12a1 1 0 0 1 1.02-.74l1.82.14a10 10 0 0 1 .9-1.55l-.64-1.7a1 1 0 0 1 .31-1.14l1.72-1.3a1 1 0 0 1 1.19-.04l1.48 1.05a10 10 0 0 1 1.6-.56L11.3 2.3a1 1 0 0 1 .95-.7h2.12a1 1 0 0 1 .95.7l.44 1.78a10 10 0 0 1 1.6.56l1.49-1.05a1 1 0 0 1 1.18.04l1.72 1.3a1 1 0 0 1 .31 1.14l-.64 1.7a10 10 0 0 1 .9 1.55l1.82-.14a1 1 0 0 1 1.02.74l.53 2.12a1 1 0 0 1-.53 1.18l-1.68.73c-.12.47-.29.92-.5 1.35l.87 1.62a1 1 0 0 1-.2 1.2l-1.55 1.4a1 1 0 0 1-1.2.15l-1.6-.9a10 10 0 0 1-1.38.82l-.3 1.82a1 1 0 0 1-.99.83h-2.12a1 1 0 0 1-.99-.83l-.3-1.82a10 10 0 0 1-1.38-.82l-1.6.9a1 1 0 0 1-1.2-.15L3.67 19.8a1 1 0 0 1-.2-1.2z"/>', tags: ['cog', 'gear', 'machine', 'settings', 'mechanical'] },
    ],
  },

  // ─────────────────────────── TIME ───────────────────────────
  {
    name: 'Time',
    icons: [
      { name: 'clock', paths: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>', tags: ['clock', 'time', 'watch', 'hour'] },
      { name: 'calendar', paths: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>', tags: ['calendar', 'date', 'schedule', 'event'] },
      { name: 'hourglass', paths: '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>', tags: ['hourglass', 'time', 'wait', 'sand'] },
      { name: 'alarm', paths: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M5 3L2 6"/><path d="M22 6l-3-3"/><path d="M6.38 18.7L4 21"/><path d="M17.64 18.67L20 21"/>', tags: ['alarm', 'clock', 'wake', 'reminder'] },
      { name: 'watch', paths: '<circle cx="12" cy="12" r="7"/><polyline points="12 9 12 12 13.5 13.5"/><path d="M16.51 17.35l-.35 3.83a2 2 0 0 1-2 1.82H9.83a2 2 0 0 1-2-1.82l-.35-3.83m.01-10.7.35-3.83A2 2 0 0 1 9.83 1h4.35a2 2 0 0 1 2 1.82l.35 3.83"/>', tags: ['watch', 'time', 'wrist', 'clock'] },
      { name: 'history', paths: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>', tags: ['history', 'past', 'undo', 'time', 'revert'] },
      { name: 'infinity', paths: '<path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"/>', tags: ['infinity', 'loop', 'forever', 'unlimited'] },
    ],
  },

  // ─────────────────────────── SHAPES ───────────────────────────
  {
    name: 'Shapes',
    icons: [
      { name: 'circle', paths: '<circle cx="12" cy="12" r="10"/>', tags: ['circle', 'shape', 'round', 'dot'] },
      { name: 'square', paths: '<rect x="3" y="3" width="18" height="18" rx="2"/>', tags: ['square', 'shape', 'rectangle', 'box'] },
      { name: 'triangle', paths: '<path d="M10.5 20.5L3.3 6.6a1.5 1.5 0 0 1 1.3-2.1h14.8a1.5 1.5 0 0 1 1.3 2.1L13.5 20.5a1.5 1.5 0 0 1-3 0z"/>', tags: ['triangle', 'shape', 'delta', 'change'] },
      { name: 'pentagon', paths: '<path d="M12 2l9.5 7-3.5 11h-12L2.5 9z"/>', tags: ['pentagon', 'shape', 'polygon'] },
      { name: 'hexagon', paths: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>', tags: ['hexagon', 'shape', 'polygon', 'cell'] },
      { name: 'octagon', paths: '<polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/>', tags: ['octagon', 'shape', 'stop', 'sign'] },
      { name: 'diamond', paths: '<path d="M2.7 10.3a2.41 2.41 0 0 0 0 3.41l7.59 7.59a2.41 2.41 0 0 0 3.41 0l7.59-7.59a2.41 2.41 0 0 0 0-3.41L13.7 2.71a2.41 2.41 0 0 0-3.41 0z"/>', tags: ['diamond', 'shape', 'rhombus'] },
      { name: 'asterisk', paths: '<path d="M12 6v12"/><path d="M17.196 9L6.804 15"/><path d="M6.804 9l10.392 6"/>', tags: ['asterisk', 'star', 'wildcard', 'required'] },
    ],
  },

  // ─────────────────────────── TOOLS & HARDWARE ───────────────────────────
  {
    name: 'Tools',
    icons: [
      { name: 'tool', paths: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>', tags: ['tool', 'wrench', 'repair', 'fix'] },
      { name: 'screwdriver', paths: '<path d="M14.4 2l5.2 5.2a2 2 0 0 1 0 2.83l-1.77 1.77a2 2 0 0 1-2.83 0L9.8 6.6"/><path d="M9.8 6.6L4 12.4l-1.28-1.28a1 1 0 0 1 0-1.42L6.34 6.08a1 1 0 0 1 1.42 0z"/><path d="M3.17 12.93l7.37 7.37"/><path d="M13 22l-2-2"/>', tags: ['screwdriver', 'tool', 'fix', 'repair'] },
      { name: 'paintbrush', paths: '<path d="M18.37 2.63a2.12 2.12 0 0 1 3 3L14 13l-4 1 1-4z"/><path d="M9 14.5v.5a3 3 0 0 1-3 3H4"/><path d="M4 20h2a2 2 0 0 0 2-2v0"/>', tags: ['paintbrush', 'art', 'design', 'paint', 'color'] },
      { name: 'shovel', paths: '<path d="M2 22v-5l5-5 5 5-5 5z"/><path d="M9.5 14.5L16 8"/><path d="M17 2l5 5-.5.5a3.53 3.53 0 0 1-5 0s0 0 0 0a3.53 3.53 0 0 1 0-5L17 2z"/>', tags: ['shovel', 'dig', 'garden', 'tool'] },
      { name: 'axe', paths: '<path d="M14 12l-8.5 8.5a2.12 2.12 0 1 1-3-3L11 9"/><path d="M15 13L9 7l4-4 6 6h3a8 8 0 0 1-7 10z"/>', tags: ['axe', 'chop', 'tool', 'wood'] },
      { name: 'drill', paths: '<path d="M14 9c0 .6-.4 1-1 1H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9c.6 0 1 .4 1 1"/><path d="M18 6h4"/><path d="M14 4h3a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-3"/><circle cx="12" cy="18" r="3"/><path d="M12 15v-6"/>', tags: ['drill', 'tool', 'hardware', 'build'] },
    ],
  },

  // ─────────────────────────── WEATHER ───────────────────────────
  {
    name: 'Weather',
    icons: [
      { name: 'cloud-rain', paths: '<path d="M20 16.2A5 5 0 0 0 18 7h-1.26a8 8 0 1 0-11.62 9"/><path d="M16 14v6"/><path d="M8 14v6"/><path d="M12 16v6"/>', tags: ['rain', 'cloud', 'weather', 'precipitation'] },
      { name: 'cloud-snow', paths: '<path d="M20 17.58A5 5 0 0 0 18 8h-1.26A8 8 0 1 0 4 16.25"/><path d="M8 16h.01"/><path d="M8 20h.01"/><path d="M12 18h.01"/><path d="M12 22h.01"/><path d="M16 16h.01"/><path d="M16 20h.01"/>', tags: ['snow', 'cloud', 'weather', 'winter'] },
      { name: 'cloud-lightning', paths: '<path d="M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973"/><path d="M13 12l-3 5h4l-3 5"/>', tags: ['lightning', 'thunder', 'storm', 'weather'] },
      { name: 'rainbow', paths: '<path d="M22 17a10 10 0 0 0-20 0"/><path d="M6 17a6 6 0 0 1 12 0"/><path d="M10 17a2 2 0 0 1 4 0"/>', tags: ['rainbow', 'weather', 'color', 'arc'] },
      { name: 'umbrella', paths: '<path d="M22 12a10.06 10.06 0 0 0-20 0Z"/><path d="M12 12v8a2 2 0 0 0 4 0"/><path d="M12 2v1"/>', tags: ['umbrella', 'rain', 'weather', 'protection'] },
      { name: 'tornado', paths: '<path d="M21 4H3"/><path d="M18 8H6"/><path d="M19 12H9"/><path d="M16 16h-6"/><path d="M11 20H9"/>', tags: ['tornado', 'storm', 'weather', 'cyclone'] },
    ],
  },

  // ─────────────────────────── COMMERCE ───────────────────────────
  {
    name: 'Commerce',
    icons: [
      { name: 'store', paths: '<path d="M2 7l4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2v0a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12v0a2 2 0 0 1-2-2V7"/>', tags: ['store', 'shop', 'retail', 'market'] },
      { name: 'barcode', paths: '<path d="M3 5v14"/><path d="M8 5v14"/><path d="M12 5v14"/><path d="M17 5v14"/><path d="M21 5v14"/><path d="M6 5v14"/><path d="M10 5v14"/><path d="M14 5v14"/><path d="M19 5v14"/>', tags: ['barcode', 'scan', 'product', 'inventory'] },
      { name: 'warehouse-2', paths: '<path d="M22 8.35V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35A2 2 0 0 1 3.26 6.5l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35z"/><path d="M6 18h12"/><path d="M6 14h12"/><path d="M6 10h12"/>', tags: ['warehouse', 'inventory', 'storage', 'stock'] },
      { name: 'truck-delivery', paths: '<path d="M10 17h4V5H2v12h3"/><path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5v8h1"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>', tags: ['delivery', 'truck', 'shipping', 'logistics', 'express'] },
      { name: 'percent-tag', paths: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="8.5" cy="8.5" r="1"/><circle cx="13.5" cy="13.5" r="1"/><path d="M8.5 13.5l5-5"/>', tags: ['discount', 'sale', 'offer', 'percent', 'deal'] },
    ],
  },

  // ─────────────────────────── TRAVEL ───────────────────────────
  {
    name: 'Travel',
    icons: [
      { name: 'luggage', paths: '<path d="M6 20h0a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h0"/><path d="M8 18V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v14"/><path d="M10 20h4"/><circle cx="16" cy="20" r="2"/><circle cx="8" cy="20" r="2"/>', tags: ['luggage', 'suitcase', 'travel', 'vacation'] },
      { name: 'ticket', paths: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>', tags: ['ticket', 'pass', 'event', 'entry', 'cinema'] },
      { name: 'passport', paths: '<circle cx="12" cy="10" r="3"/><path d="M5 20V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-3-7 3z"/>', tags: ['passport', 'id', 'travel', 'identity', 'document'] },
      { name: 'beach', paths: '<path d="M17.5 22H2L12 2l10 20h-4.5"/><path d="M22 22H2"/><path d="M12 13c3.5 0 7 1 7 4v5"/><path d="M12 13c-3.5 0-7 1-7 4v5"/><path d="M12 2v11"/>', tags: ['beach', 'umbrella', 'vacation', 'summer'] },
      { name: 'binoculars', paths: '<path d="M10 10h4"/><path d="M21 18v-6.3a1 1 0 0 0-.5-.9l-2-1.1a1 1 0 0 0-1 0L14 12.5V7a2 2 0 0 0-4 0v5.5L6.5 10a1 1 0 0 0-1 0l-2 1.1a1 1 0 0 0-.5.9V18"/><circle cx="7" cy="18" r="3"/><circle cx="17" cy="18" r="3"/>', tags: ['binoculars', 'explore', 'view', 'observe', 'safari'] },
      { name: 'hotel', paths: '<path d="M18 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/>', tags: ['hotel', 'accommodation', 'lodging', 'room'] },
    ],
  },

  // ─────────────────────────── AGRICULTURE ───────────────────────────
  {
    name: 'Agriculture',
    icons: [
      { name: 'wheat', paths: '<path d="M2 22L16 8"/><path d="M3.47 12.53L5 11l1.53 1.53a3.5 3.5 0 0 1 0 4.94L5 19l-1.53-1.53a3.5 3.5 0 0 1 0-4.94z"/><path d="M7.47 8.53L9 7l1.53 1.53a3.5 3.5 0 0 1 0 4.94L9 15l-1.53-1.53a3.5 3.5 0 0 1 0-4.94z"/><path d="M11.47 4.53L13 3l1.53 1.53a3.5 3.5 0 0 1 0 4.94L13 11l-1.53-1.53a3.5 3.5 0 0 1 0-4.94z"/><path d="M20 2h2v2a4 4 0 0 1-4 4h-2V6a4 4 0 0 1 4-4z"/><path d="M11.47 17.47L13 19l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L5 19l1.53-1.53a3.5 3.5 0 0 1 4.94 0z"/>', tags: ['wheat', 'grain', 'crop', 'agriculture', 'farm'] },
      { name: 'tractor', paths: '<path d="M3 4h9l1 7"/><path d="M4 11V4"/><circle cx="17" cy="15" r="4"/><circle cx="7" cy="17" r="2"/><path d="M13 15h4"/><path d="M5 17h2"/>', tags: ['tractor', 'farm', 'agriculture', 'vehicle'] },
      { name: 'milk', paths: '<path d="M8 2h8"/><path d="M9 2v2.789a4 4 0 0 1-.672 2.219l-.656.984A4 4 0 0 0 7 10.212V20a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-9.789a4 4 0 0 0-.672-2.219l-.656-.984A4 4 0 0 1 15 4.788V2"/><path d="M7 15h10"/>', tags: ['milk', 'dairy', 'bottle', 'farm', 'drink'] },
      { name: 'vegan', paths: '<path d="M2 2a26.6 26.6 0 0 1 10 20c.9-6.82 1.5-9.5 4-14"/><path d="M16 8c4 0 6-2 6-6-4 0-6 2-6 6"/>', tags: ['vegan', 'plant', 'organic', 'vegetable', 'green'] },
    ],
  },

  // ─────────────────────────── GAMING ───────────────────────────
  {
    name: 'Gaming',
    icons: [
      { name: 'gamepad', paths: '<line x1="6" y1="12" x2="10" y2="12"/><line x1="8" y1="10" x2="8" y2="14"/><line x1="15" y1="13" x2="15.01" y2="13"/><line x1="18" y1="11" x2="18.01" y2="11"/><rect x="2" y="6" width="20" height="12" rx="2"/>', tags: ['gamepad', 'controller', 'gaming', 'play'] },
      { name: 'dice', paths: '<rect x="2" y="2" width="20" height="20" rx="2.18"/><path d="M16 8h.01"/><path d="M12 12h.01"/><path d="M8 16h.01"/>', tags: ['dice', 'game', 'random', 'chance', 'luck'] },
      { name: 'joystick', paths: '<path d="M21 17.5a3.5 3.5 0 0 0-3.5-3.5h-11A3.5 3.5 0 0 0 3 17.5v0A3.5 3.5 0 0 0 6.5 21h11a3.5 3.5 0 0 0 3.5-3.5z"/><path d="M12 14V3"/><circle cx="12" cy="3" r="2"/>', tags: ['joystick', 'game', 'arcade', 'control'] },
      { name: 'chess', paths: '<path d="M8 16l-1.447.724a1 1 0 0 0-.553.894V20h12v-2.382a1 1 0 0 0-.553-.894L17 16"/><path d="M12.5 4.5a2.5 2.5 0 0 0-5 0v5a2.5 2.5 0 0 0 5 0z"/><path d="M15 4.5a2.5 2.5 0 0 0-5 0"/><path d="M10 10v6"/><path d="M14 10v6"/><path d="M8 16h8"/>', tags: ['chess', 'strategy', 'game', 'board'] },
      { name: 'trophy-game', paths: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2z"/>', tags: ['trophy', 'achievement', 'winner', 'cup', 'champion'] },
    ],
  },

  // ─────────────────────────── SOCIAL ───────────────────────────
  {
    name: 'Social',
    icons: [
      { name: 'thumb-up', paths: '<path d="M7 10v12"/><path d="M15 5.88L14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2h0a3.13 3.13 0 0 1 3 3.88z"/>', tags: ['like', 'upvote', 'approve', 'social'] },
      { name: 'badge', paths: '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76z"/><path d="M9 12l2 2 4-4"/>', tags: ['badge', 'verified', 'certified', 'approved'] },
      { name: 'award', paths: '<circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/>', tags: ['award', 'ribbon', 'prize', 'medal'] },
      { name: 'user-check', paths: '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><polyline points="17 11 19 13 23 9"/>', tags: ['verify', 'approved', 'user', 'check'] },
      { name: 'group', paths: '<path d="M14 19a6 6 0 0 0-12 0"/><circle cx="8" cy="9" r="4"/><path d="M22 19a6 6 0 0 0-6-6 4 4 0 1 0 0-8"/>', tags: ['group', 'community', 'team', 'people'] },
      { name: 'message-square', paths: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>', tags: ['comment', 'message', 'chat', 'discussion'] },
    ],
  },

  // ─────────────────────────── MISC ───────────────────────────
  {
    name: 'Misc',
    icons: [
      { name: 'power', paths: '<path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/>', tags: ['power', 'on', 'off', 'switch'] },
      { name: 'life-buoy', paths: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/><line x1="4.93" y1="4.93" x2="9.17" y2="9.17"/><line x1="14.83" y1="14.83" x2="19.07" y2="19.07"/><line x1="14.83" y1="9.17" x2="19.07" y2="4.93"/><line x1="14.83" y1="9.17" x2="18.36" y2="5.64"/><line x1="4.93" y1="19.07" x2="9.17" y2="14.83"/>', tags: ['help', 'support', 'lifebuoy', 'rescue'] },
      { name: 'trash-2', paths: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>', tags: ['trash', 'delete', 'remove', 'bin'] },
      { name: 'recycle', paths: '<path d="M7 19H4.815a1.83 1.83 0 0 1-1.57-.881 1.785 1.785 0 0 1-.004-1.784L7.196 9.5"/><path d="M11 19h8.203a1.83 1.83 0 0 0 1.556-.89 1.784 1.784 0 0 0 0-1.775l-1.226-2.12"/><path d="M14 16l3 3 3-3"/><path d="M8.293 13.596L7.196 9.5 3.1 10.598"/><path d="M9.344 5.811l1.093-1.892A1.83 1.83 0 0 1 12 3c.617 0 1.217.35 1.561.919L16.8 9.5"/><path d="M13.378 6.282l3.97 1.529.527-4.003"/>', tags: ['recycle', 'environment', 'green', 'eco'] },
      { name: 'fingerprint-2', paths: '<path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/>', tags: ['fingerprint', 'identity', 'unique', 'auth'] },
      { name: 'lamp-desk', paths: '<path d="M14 5a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1z"/><path d="M13 6l4 6H7l4-6z"/><path d="M11 12v8"/><path d="M7 20h8"/>', tags: ['desk', 'lamp', 'light', 'office', 'workspace'] },
      { name: 'candle', paths: '<path d="M9 2c2 2 1.75 4.25 1 5-2 2-.5 5.5 1.5 5.5 2.5 0 3.5-2 3-4-.5-2 .5-3 1.5-3.5 1-.5 1.5-2.5 0-4.5"/><path d="M10 14v8"/><path d="M14 14v8"/><path d="M7 22h10"/>', tags: ['candle', 'light', 'flame', 'warm'] },
      { name: 'glasses', paths: '<circle cx="6" cy="15" r="4"/><circle cx="18" cy="15" r="4"/><path d="M14 15a2 2 0 0 0-4 0"/><path d="M2.5 13L5 7c.7-1.3 1.4-2 3-2"/><path d="M21.5 13L19 7c-.7-1.3-1.5-2-3-2"/>', tags: ['glasses', 'eyewear', 'vision', 'read', 'spectacles'] },
      { name: 'umbrella-2', paths: '<path d="M22 12a10.06 10.06 0 0 0-20 0Z"/><path d="M12 12v8a2 2 0 0 0 4 0"/><path d="M12 2v1"/>', tags: ['umbrella', 'protection', 'rain', 'weather'] },
    ],
  },
];

// ═══════════════════════════════════════════════════
// COLOR PALETTE
// ═══════════════════════════════════════════════════

const COLOR_PALETTE = [
  '#2d72d2', '#1d4ed8', '#0891b2', '#059669', '#15803d',
  '#6d28d9', '#7c3aed', '#be185d', '#e11d48', '#dc2626',
  '#ea580c', '#d97706', '#ca8a04', '#92400e', '#78716c', '#1c2127',
];

// ═══════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════

export default function IconColorPicker({ icon, color, onChangeIcon, onChangeColor }: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (
        popoverRef.current && !popoverRef.current.contains(e.target as Node) &&
        triggerRef.current && !triggerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open]);

  // Filter icons by search
  const filteredCategories = useMemo(() => {
    if (!search.trim()) return ICON_CATALOG;
    const q = search.toLowerCase();
    return ICON_CATALOG
      .map(cat => ({
        ...cat,
        icons: cat.icons.filter(ic =>
          ic.name.includes(q) || ic.tags.some(t => t.includes(q))
        ),
      }))
      .filter(cat => cat.icons.length > 0);
  }, [search]);

  // Find the current icon's SVG
  // Normalize emoji to icon name
  const normalizedIcon = icon === '📦' ? 'cube' : icon;

  const currentIconDef = useMemo(() => {
    for (const cat of ICON_CATALOG) {
      const found = cat.icons.find(ic => ic.name === normalizedIcon);
      if (found) return found;
    }
    // Fallback to cube
    return ICON_CATALOG[0]?.icons[0] || null;
  }, [normalizedIcon]);

  return (
    <div style={{ position: 'relative' }}>
      {/* Trigger button — shows current icon + color */}
      <button
        ref={triggerRef}
        onClick={() => setOpen(v => !v)}
        style={{
          width: 44, height: 44, borderRadius: 10,
          background: color,
          border: open ? `2px solid ${color}` : '2px solid transparent',
          outline: open ? `2px solid rgba(45,114,210,0.3)` : 'none',
          outlineOffset: 1,
          cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          transition: 'all 0.15s ease',
          boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
        }}
      >
        {currentIconDef && (
          <svg
            width="22" height="22" viewBox="0 0 24 24"
            fill="none" stroke="#fff" strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round"
            dangerouslySetInnerHTML={{ __html: currentIconDef.paths }}
          />
        )}
      </button>

      {/* Popover */}
      {open && (
        <div ref={popoverRef} style={P.popover}>
          {/* Search */}
          <div style={P.searchWrap}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8a9ba8" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0 }}>
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              style={P.searchInput}
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search for an icon..."
              autoFocus
            />
            {search && (
              <button
                style={P.clearBtn}
                onClick={() => setSearch('')}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
          </div>

          {/* Icon grid — scrollable */}
          <div style={P.iconScroll}>
            {filteredCategories.length === 0 && (
              <div style={P.emptyState}>
                No icons match "{search}"
              </div>
            )}
            {filteredCategories.map(cat => (
              <div key={cat.name}>
                <div style={P.catLabel}>{cat.name}</div>
                <div style={P.iconGrid}>
                  {cat.icons.map(ic => {
                    const isSelected = ic.name === icon;
                    return (
                      <button
                        key={ic.name}
                        title={ic.name}
                        onClick={() => {
                          onChangeIcon(ic.name);
                        }}
                        style={{
                          width: 34, height: 34,
                          borderRadius: 6,
                          border: 'none',
                          background: isSelected ? color : 'transparent',
                          cursor: 'pointer',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          transition: 'all 0.12s ease',
                        }}
                        onMouseEnter={e => {
                          if (!isSelected) e.currentTarget.style.background = '#f0f2f5';
                        }}
                        onMouseLeave={e => {
                          if (!isSelected) e.currentTarget.style.background = 'transparent';
                        }}
                      >
                        <svg
                          width="18" height="18" viewBox="0 0 24 24"
                          fill="none"
                          stroke={isSelected ? '#fff' : '#3d4f5f'}
                          strokeWidth="1.8"
                          strokeLinecap="round" strokeLinejoin="round"
                          dangerouslySetInnerHTML={{ __html: ic.paths }}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Color palette */}
          <div style={P.colorSection}>
            <div style={P.colorGrid}>
              {COLOR_PALETTE.map(c => (
                <button
                  key={c}
                  onClick={() => onChangeColor(c)}
                  style={{
                    width: 22, height: 22,
                    borderRadius: 5,
                    border: 'none',
                    background: c,
                    cursor: 'pointer',
                    outline: color === c ? `2px solid ${c}` : '2px solid transparent',
                    outlineOffset: 2,
                    transition: 'outline 0.12s ease',
                  }}
                />
              ))}
            </div>
            <button
              style={P.customColorBtn}
              onClick={() => {
                const input = document.createElement('input');
                input.type = 'color';
                input.value = color;
                input.addEventListener('input', (e: any) => {
                  onChangeColor(e.target.value);
                });
                input.click();
              }}
            >
              Use a custom color
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════
// HELPER: Render an icon by name (export for use in other components)
// ═══════════════════════════════════════════════════

export function renderIconByName(
  iconName: string,
  size: number = 18,
  strokeColor: string = 'currentColor',
): React.ReactElement | null {
  // Normalize legacy emoji values to icon names
  const normalized = iconName === '' ? 'cube' : iconName;

  for (const cat of ICON_CATALOG) {
    const found = cat.icons.find(ic => ic.name === normalized);
    if (found) {
      return (
        <svg
          width={size} height={size} viewBox="0 0 24 24"
          fill="none" stroke={strokeColor} strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round"
          dangerouslySetInnerHTML={{ __html: found.paths }}
        />
      );
    }
  }
  // Fallback for any unmapped icon: render cube
  const cubeDef = ICON_CATALOG[0]?.icons[0];
  if (cubeDef) {
    return (
      <svg
        width={size} height={size} viewBox="0 0 24 24"
        fill="none" stroke={strokeColor} strokeWidth="1.8"
        strokeLinecap="round" strokeLinejoin="round"
        dangerouslySetInnerHTML={{ __html: cubeDef.paths }}
      />
    );
  }
  return null;
}

// ═══════════════════════════════════════════════════
// POPOVER STYLES
// ═══════════════════════════════════════════════════

const P: Record<string, React.CSSProperties> = {
  popover: {
    position: 'absolute',
    top: '100%',
    left: 0,
    marginTop: 6,
    width: 340,
    borderRadius: 10,
    background: '#fff',
    border: '1px solid #dce0e5',
    boxShadow: '0 8px 32px rgba(0,0,0,0.14), 0 0 0 1px rgba(0,0,0,0.04)',
    zIndex: 200,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
  },
  searchWrap: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '10px 12px',
    borderBottom: '1px solid #eff1f3',
  },
  searchInput: {
    flex: 1,
    border: 'none',
    outline: 'none',
    fontSize: 13,
    color: '#1c2127',
    background: 'transparent',
    fontFamily: 'inherit',
  },
  clearBtn: {
    width: 20, height: 20,
    borderRadius: 4,
    border: 'none',
    background: '#edf0f3',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#8a9ba8',
    flexShrink: 0,
  },
  iconScroll: {
    maxHeight: 260,
    overflowY: 'auto',
    padding: '6px 10px',
  },
  catLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: '#8a9ba8',
    textTransform: 'lowercase' as const,
    padding: '8px 4px 4px',
    letterSpacing: '0.02em',
  },
  iconGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(8, 1fr)',
    gap: 2,
  },
  emptyState: {
    padding: '24px 12px',
    textAlign: 'center' as const,
    fontSize: 12,
    color: '#8a9ba8',
  },
  colorSection: {
    borderTop: '1px solid #eff1f3',
    padding: '10px 12px',
  },
  colorGrid: {
    display: 'flex',
    gap: 6,
    flexWrap: 'wrap' as const,
  },
  customColorBtn: {
    marginTop: 8,
    border: 'none',
    background: 'transparent',
    color: '#2d72d2',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    padding: 0,
    fontFamily: 'inherit',
  },
};