// components/workspace/tabs/projects/FileTypeIcon.tsx
//
// Canonical icon resolver for `project_files` rows.
//
// This is the single source of truth for "given a project_files row, what
// icon should I render?". It is consumed by both:
//
//   • ProjectDetailView (the Files table inside a project)
//   • FileBrowserModal  (the modal pickers used by Model Manager and others)
//
// Resolution priority (mirrors the historical ProjectDetailView logic):
//
//   1. object_type / object  → metadata.icon + metadata.color (already
//                              enriched server-side by enrichObjectFiles in
//                              /api/projects/route.ts; falls back to the bp
//                              `cube` icon if the row arrived without it).
//   2. graph                 → metadata override or canonical bp `graph` blue.
//   3. lineage               → metadata override or canonical bp `data-lineage` red.
//   4. training_run /        → real model SVG via getModelIconPath (OpenAI,
//      trained_model           Llama, etc.); falls through to bp `learning`
//                              purple if the family/provider/base_model trio
//                              can't be resolved.
//   5. source                → real integration logo (Oracle, Postgres, …)
//                              from IntegrationRegistry.
//   6. <fallback>            → static FILE_TYPE_ICONS map.
//
// All call sites get dark-mode awareness for free because the component
// internally consumes useDarkMode(). Callers only pass `type`, `metadata`
// and an optional `size`.

'use client';

import React from 'react';
import Image from 'next/image';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import CanvasIcon from '@/components/workspace/shared/CanvasIcon';
import { getModelIconPath } from '@/components/workspace/tabs/studio/modelIcons';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import { useDarkMode } from '@/context/DarkModeContext';

// ============================================================================
// STATIC FALLBACK MAP — only consulted when none of the priority rules apply.
// Exported for callers that want to mirror the icon's visual identity in
// other UI (e.g. selection pills, breadcrumbs).
// ============================================================================

export const FILE_TYPE_ICONS: Record<string, { bp: string; color: string }> = {
  project:       { bp: 'projects',     color: '#E8A838' },
  folder:        { bp: 'folder-open',  color: '#E8A838' },
  dataset:       { bp: 'th',           color: '#2D8659' },
  page:          { bp: 'document',     color: '#FBBF24' },
  file:          { bp: 'document',     color: '#78909C' },
  link:          { bp: 'link',         color: '#6366f1' },
  link_type:     { bp: 'link',         color: '#2d72d2' },
  action_type:   { bp: 'take-action',  color: '#5c7080' },
  shared_property: { bp: 'globe-network', color: '#9179f2' },
  object_type:   { bp: 'cube',         color: '#E07B39' },
  object:        { bp: 'symbol-circle',color: '#06B6D4' },
  graph:         { bp: 'graph',        color: '#2d72d2' },
  lineage:       { bp: 'data-lineage', color: '#CF3F38' },
  workflow:      { bp: 'flow-branch',  color: '#F59E0B' },
  pipeline:      { bp: 'flow-branch',  color: '#3b82f6' },
  dashboard:     { bp: 'page-layout',  color: '#2d72d2' },
  notebook:      { bp: 'manual',       color: '#845EF7' },
  training_run:  { bp: 'learning',     color: '#8B5CF6' },
  trained_model: { bp: 'model',        color: '#8B5CF6' },
  source:        { bp: 'database',     color: '#2d72d2' },
  sync:          { bp: 'data-sync',    color: '#E07B39' },
  map:           { bp: 'path-search',  color: '#15803d' },
};

// ============================================================================
// COMPONENT
// ============================================================================

interface FileTypeIconProps {
  type: string;
  metadata?: Record<string, any> | null;
  /** Render size in px. Defaults to 18 to match the historical Files table. */
  size?: number;
}

export function FileTypeIcon({ type, metadata, size = 18 }: FileTypeIconProps) {
  const { darkMode } = useDarkMode();

  // 1. Object types and objects use their real BP icon + color (server-enriched).
  if ((type === 'object_type' || type === 'object') && metadata?.icon) {
    return <>{renderIconByName(metadata.icon, size, metadata.color || '#E07B39')}</>;
  }

  // 2. Twin graphs honour metadata when present, fall back to brand blue.
  if (type === 'graph') {
    return <>{renderIconByName(metadata?.icon || 'graph', size, metadata?.color || '#2d72d2')}</>;
  }

  // 3. Node graph editor (Canvas) — chrome-silver nodes + flat-yellow node.
  if (type === 'lineage') {
    return <CanvasIcon size={size} />;
  }

  // 4. Training runs and trained models use the brand SVG of the base model.
  //    Falls through to the static map's purple `learning` / `model` bp icons
  //    when no matching family/provider can be resolved.
  if ((type === 'training_run' || type === 'trained_model') && metadata) {
    const iconSrc = getModelIconPath(
      metadata.model_family,
      metadata.provider,
      metadata.base_model,
      darkMode,
    );
    if (iconSrc) {
      return (
        <Image
          src={iconSrc}
          alt=""
          width={size}
          height={size}
          style={{ borderRadius: 2, objectFit: 'contain' }}
        />
      );
    }
  }

  // 5. Sources use the real brand logo of their integration (postgres,
  //    oracle, hubspot, …) — falls through to the static map's `database`
  //    icon when the service id can't be resolved against the registry.
  if (type === 'source' && metadata?.service) {
    const integration = IntegrationRegistry.getAll().find(i => i.id === metadata.service);
    if (integration?.logo) {
      return (
        <Image
          src={integration.logo}
          alt={integration.name}
          width={size}
          height={size}
          style={{ objectFit: 'contain' }}
        />
      );
    }
  }

  // 6. Action types use a theme-aware neutral gray so the icon stays
  //    legible on both light and dark backgrounds — mirrors the sidebar
  //    icon in ModelTab so the identity is consistent across the app.
  if (type === 'action_type') {
    return <>{renderIconByName('take-action', size, darkMode ? '#a7b6c2' : '#5c7080')}</>;
  }

  // 7. Notebooks render the canonical /logos/notebook1.png so Jupyter rows
  //    look identical in the Files table and inside Jupyter itself.
  //    Bumped ~33% over the default file-type icon size + quality={100}
  //    so the raster PNG stays crisp at 2× DPR on the Files table.
  if (type === 'notebook') {
    const nbSize = Math.round(size * 1.33);
    return (
      <Image
        src="/logos/notebook1.png"
        alt=""
        width={nbSize}
        height={nbSize}
        quality={100}
        style={{ objectFit: 'contain' }}
      />
    );
  }

  // 8. Static fallback.
  const cfg = FILE_TYPE_ICONS[type] || { bp: 'document', color: '#78909C' };
  return <>{renderIconByName(cfg.bp, size, cfg.color)}</>;
}

export default FileTypeIcon;
