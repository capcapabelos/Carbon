// ═══════════════════════════════════════════════════════════════════
// PalettePanel.tsx — Left panel: artifact library
//
// Common groups (Transforms, Policies) are always shown.
// Per-service groups (OT fields, Service fields) are placeholders
// until we wire:
//   · OT column loader (from the selected backing OT)
//   · Service schema discovery (live fetch via credentials)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import s from './PalettePanel.module.css';
import type { ArtifactData, PaletteGroup } from '../types';

// ────────────────────────────────────────────────────────────────────
// Common palette groups — service-agnostic
// ────────────────────────────────────────────────────────────────────

const COMMON_GROUPS: PaletteGroup[] = [
  {
    id: 'transforms',
    label: 'Transforms',
    items: [
      {
        id: 't-direct',
        label: 'Direct pass-through',
        description: 'Identity — forward the value unchanged',
        artifact: { kind: 'transform', label: 'Direct', transform: 'direct' },
      },
      {
        id: 't-jsonata',
        label: 'JSONata expression',
        description: 'Write a function to transform the value',
        artifact: { kind: 'transform', label: 'ƒ(jsonata)', transform: 'jsonata' },
      },
      {
        id: 't-static',
        label: 'Static value',
        description: 'Hard-coded constant',
        artifact: { kind: 'transform', label: 'Static', transform: 'static' },
      },
      {
        id: 't-contextual',
        label: 'Contextual',
        description: 'Current user, date, or workspace',
        artifact: { kind: 'transform', label: 'Contextual', transform: 'contextual' },
      },
      {
        id: 't-conditional',
        label: 'Conditional branch',
        description: 'if / else routing based on input',
        artifact: { kind: 'transform', label: 'Conditional', transform: 'conditional' },
      },
      {
        id: 't-lookup',
        label: 'Lookup / enum resolve',
        description: 'Map between value spaces (e.g. OT enum → service enum)',
        artifact: { kind: 'transform', label: 'Lookup', transform: 'lookup' },
      },
      {
        id: 't-ai',
        label: 'AI Transform',
        description: 'Describe the transform in natural language',
        artifact: { kind: 'transform', label: 'AI Transform', transform: 'ai-transform' },
      },
    ],
  },
  {
    id: 'policies',
    label: 'Policies',
    items: [
      {
        id: 'p-conflict',
        label: 'Conflict resolution',
        description: 'OT-wins / service-wins / latest-wins / manual-merge',
        artifact: { kind: 'policy', label: 'Conflict', policy: 'conflict' },
      },
      {
        id: 'p-trigger',
        label: 'Sync trigger',
        description: 'Realtime webhook / polled / on-demand',
        artifact: { kind: 'policy', label: 'Sync Trigger', policy: 'sync-trigger' },
      },
      {
        id: 'p-validation',
        label: 'Validation rule',
        description: 'Required, unique, regex, custom predicate',
        artifact: { kind: 'policy', label: 'Validation', policy: 'validation' },
      },
      {
        id: 'p-error',
        label: 'Error handling',
        description: 'Retry / dead-letter / fail-stop / skip',
        artifact: { kind: 'policy', label: 'Error handling', policy: 'error-handling' },
      },
    ],
  },
];

// ────────────────────────────────────────────────────────────────────
// Props
// ────────────────────────────────────────────────────────────────────

interface PalettePanelProps {
  service: string;
  onPlaceArtifact: (artifact: ArtifactData) => void;
}

// ────────────────────────────────────────────────────────────────────
// Component
// ────────────────────────────────────────────────────────────────────

export default function PalettePanel({ service, onPlaceArtifact }: PalettePanelProps) {
  return (
    <div className={s.palette}>
      <div className={s.paletteHeader}>
        <span className={s.paletteTitle}>Palette</span>
        <span className={s.paletteHint}>Click to add · drag to place</span>
      </div>

      {/* ── Placeholder: OT fields ─────────────────────────────── */}
      <div className={s.group}>
        <div className={s.groupHeader}>
          <span className={s.groupLabel}>Your Object Type</span>
        </div>
        <div className={s.groupEmpty}>
          Select a backing Object Type to load its columns.
        </div>
      </div>

      {/* ── Placeholder: Service fields (via schema discovery) ── */}
      <div className={s.group}>
        <div className={s.groupHeader}>
          <span className={s.groupLabel}>Service — {service}</span>
        </div>
        <div className={s.groupEmpty}>
          Connect credentials to discover live fields with their native types.
        </div>
      </div>

      {/* ── Common groups: Transforms + Policies ──────────────── */}
      {COMMON_GROUPS.map(group => (
        <div key={group.id} className={s.group}>
          <div className={s.groupHeader}>
            <span className={s.groupLabel}>{group.label}</span>
          </div>
          {group.items.map(item => (
            <button
              key={item.id}
              type="button"
              className={s.item}
              onClick={() => onPlaceArtifact(item.artifact)}
              title={item.description}
              data-kind={item.artifact.kind}
            >
              <span className={s.itemLabel}>{item.label}</span>
              {item.description && (
                <span className={s.itemDescription}>{item.description}</span>
              )}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
