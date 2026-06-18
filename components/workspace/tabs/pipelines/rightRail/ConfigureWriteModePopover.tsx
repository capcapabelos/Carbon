'use client';

// components/workspace/tabs/pipelines/rightRail/ConfigureWriteModePopover.tsx
// Floating panel for "Configure write mode". Mounts via portal to the
// LEFT of the rail (Foundry-style) so the picker sits over the canvas
// instead of unfurling inside the sidebar.
//
// Per-mode body:
//   - Modes that require PKs (snapshot_replace, append_new) render
//     the PrimaryKeyMultiPicker below the description; Apply stays
//     disabled until at least one column is picked.
//   - Modes that don't need config (default, append_always) show
//     only the description.
//
// Staging: mode + PKs ride a single local draft. Apply commits both
// in one `update({...})` so the canvas spec auto-save fires once.
// Cancel / outside-click / Escape close without touching persisted
// state. Toggling between PK-requiring modes keeps the user's picks
// — only Cancel discards them.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ExternalLink } from 'lucide-react';
import {
  WRITE_MODE_CATALOG,
  writeModeLabel,
  writeModeRequiresPrimaryKeys,
  writeModesForKind,
  maxPrimaryKeysForKind,
  type WriteMode,
  type OutputKind,
} from '@/lib/pipelines/writeMode';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { PrimaryKeyMultiPicker } from './PrimaryKeyMultiPicker';
import { WriteModeVisualExample } from './WriteModeVisualExample';
import styles from './configureWriteModePopover.module.css';

const SUBMENU_WIDTH = 720;
const SUBMENU_MAX_HEIGHT = 500;

interface Props {
  open: boolean;
  anchorEl: HTMLElement | null;
  initialMode: WriteMode;
  initialPrimaryKeys: string[];
  columns: SchemaColumn[];
  /** Output kind this popover is configuring. Drives two things:
   *    1. Submenu list — filtered to modes whose catalog entry's
   *       `availableFor` includes this kind (e.g. `append_always`
   *       is hidden for object_type because of the objects-table
   *       UNIQUE PK constraint).
   *    2. PK picker `max` — `1` for object_type (single TEXT column
   *       on `object_types.primary_key_column`), unbounded for
   *       dataset (composite PKs allowed). */
  outputKind: OutputKind;
  /** True while the canvas-wide schema cache is still resolving the
   *  upstream for this output. Threaded through to the PK picker so
   *  it can show "Loading columns…" instead of "No columns in
   *  upstream" during the brief window where the popover opens
   *  before the schema lands. */
  columnsLoading?: boolean;
  onApply: (next: { writeMode: WriteMode; writeModePrimaryKeys: string[] }) => void;
  onClose: () => void;
}

const POPOVER_WIDTH = 460;
const POPOVER_MAX_HEIGHT = 600;
const GAP = 12;

export function ConfigureWriteModePopover({
  open, anchorEl, initialMode, initialPrimaryKeys, columns, columnsLoading,
  outputKind, onApply, onClose,
}: Props) {
  // Catalog slice + PK cap derived from the output kind. Computed
  // once per render so every reference inside the popover (submenu
  // list, picker max prop, hover-preview fallback) reads the same
  // filtered view.
  const catalogForKind = writeModesForKind(outputKind);
  const pkMax = maxPrimaryKeysForKind(outputKind);
  const [draftMode, setDraftMode] = useState<WriteMode>(initialMode);
  const [draftPKs, setDraftPKs] = useState<string[]>(initialPrimaryKeys);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number } | null>(null);
  // Submenu hover-preview: which mode the user is currently mousing
  // over in the left list. Drives the right detail panel without
  // touching `draftMode` — that only changes on click (commit).
  // Clearing on submenu close stops a stale preview from leaking
  // into the next open.
  const [hoveredMode, setHoveredMode] = useState<WriteMode | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef    = useRef<HTMLDivElement>(null);

  // The dataset's own PK (the canonical `isPrimaryKey` marker on the
  // upstream schema) → the default merge key. Seeding the picker from
  // it means the column the platform already knows is the PK shows up
  // pre-selected, instead of an empty picker the user has to re-fill.
  // `slice(0, 1)` honours the object_type single-PK cap.
  const seedPksFromSchema = useCallback((): string[] => {
    const pk = columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
    return pkMax === 1 ? pk.slice(0, 1) : pk;
  }, [columns, pkMax]);
  // Guards the seed to "once per open": it must NOT re-seed after the
  // user deliberately clears the picker, and it must survive the
  // canvas autosave re-renders (which churn `columns`/`initialPrimaryKeys`
  // references). Reset on each closed→open transition below.
  const seededRef = useRef(false);

  // Snap the draft to the parent's persisted values ONLY on the
  // closed→open transition. Naïvely depending on `initialMode` /
  // `initialPrimaryKeys` causes the canvas's autosave-driven
  // re-render to clobber the user's in-flight pick: every refresh
  // of `outputs` in pipelineCanvasContext rebuilds the summary with
  // a fresh `writeModePrimaryKeys: []` reference even if nothing
  // changed, which the effect would interpret as "values changed,
  // reset draft" and the user's "Snapshot replace" pick would flip
  // back to "Default" mid-interaction.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setDraftMode(initialMode);
      setDraftPKs(initialPrimaryKeys);
      seededRef.current = false; // fresh open → allow one seed
    }
    wasOpenRef.current = open;
  }, [open, initialMode, initialPrimaryKeys]);

  // Seed the PK picker from the dataset's canonical PK exactly once per
  // open: only when the output has no persisted pick, the mode needs a
  // PK, and the picker is empty. Gated by `seededRef` so a deliberate
  // "Deselect all" is never undone, and so autosave re-renders don't
  // re-seed. Also fires when the user switches INTO a PK-requiring mode
  // (draftMode dep) and when the upstream columns resolve late (columns
  // dep) — covering the popover opening before the schema cache lands.
  useEffect(() => {
    if (!open || seededRef.current) return;
    if (initialPrimaryKeys.length > 0) { seededRef.current = true; return; }
    if (!writeModeRequiresPrimaryKeys(draftMode)) return;
    if (draftPKs.length > 0) { seededRef.current = true; return; }
    const seeded = seedPksFromSchema();
    if (seeded.length > 0) {
      setDraftPKs(seeded);
      seededRef.current = true;
    }
  }, [open, draftMode, draftPKs, columns, initialPrimaryKeys, seedPksFromSchema]);

  const updatePos = useCallback(() => {
    if (!anchorEl) return;
    const btnRect  = anchorEl.getBoundingClientRect();
    const railEl   = anchorEl.closest('[data-rail-host]') as HTMLElement | null;
    const railRect = railEl?.getBoundingClientRect();
    const anchorLeft = railRect ? railRect.left : btnRect.left;
    let left = anchorLeft - POPOVER_WIDTH - GAP;
    if (left < 12) left = 12;
    let top = btnRect.top;
    if (top + POPOVER_MAX_HEIGHT > window.innerHeight - 12) {
      top = Math.max(12, window.innerHeight - POPOVER_MAX_HEIGHT - 12);
    }
    if (top < 12) top = 12;
    setPos({ top, left });
  }, [anchorEl]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    const onSR = () => updatePos();
    window.addEventListener('scroll', onSR, true);
    window.addEventListener('resize', onSR);
    return () => {
      window.removeEventListener('scroll', onSR, true);
      window.removeEventListener('resize', onSR);
    };
  }, [open, updatePos]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popoverRef.current?.contains(t)) return;
      if (anchorEl?.contains(t)) return;
      // Nested portalled menus (write-mode submenu, PK-picker
      // dropdown) live outside the popover's DOM subtree, so the
      // `contains()` checks above miss them. Without these escape
      // hatches, interacting with a nested menu would close the
      // parent popover before the click registers.
      if (t instanceof Element && (
        t.closest('[data-wm-menu]') || t.closest('[data-pk-menu]')
      )) return;
      onClose();
    };
    // Skip Escape-closes-popover when a nested menu is open — the
    // nested menu's own capture-phase handler swallows the event
    // first. The querySelector check keeps the ladder honest even
    // if a future child portal forgets to stop propagation.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-wm-menu]')) return;
      if (document.querySelector('[data-pk-menu]')) return;
      onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, anchorEl, onClose]);

  // ── Mode submenu plumbing ───────────────────────────────
  // The submenu is wider than the trigger (Foundry-style rich picker:
  // mode list LEFT + detail panel RIGHT with description + diagram),
  // so width is constant and we clamp `left` to keep it inside the
  // viewport. If the trigger sits too far right for the submenu to
  // open right-aligned, shift it left until the right edge fits.
  const updateMenuPos = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let left = r.left;
    if (left + SUBMENU_WIDTH > window.innerWidth - 12) {
      left = window.innerWidth - 12 - SUBMENU_WIDTH;
    }
    if (left < 12) left = 12;
    let top = r.bottom + 4;
    // Flip above the trigger if there isn't enough room below.
    if (top + SUBMENU_MAX_HEIGHT > window.innerHeight - 12 && r.top > SUBMENU_MAX_HEIGHT + 16) {
      top = r.top - SUBMENU_MAX_HEIGHT - 4;
    }
    setMenuPos({ top, left, width: SUBMENU_WIDTH });
  }, []);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    updateMenuPos();
    const onSR = () => updateMenuPos();
    window.addEventListener('scroll', onSR, true);
    window.addEventListener('resize', onSR);
    return () => {
      window.removeEventListener('scroll', onSR, true);
      window.removeEventListener('resize', onSR);
    };
  }, [menuOpen, updateMenuPos]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t)) return;
      if (triggerRef.current?.contains(t)) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  // Close the dropdown whenever the popover itself closes — otherwise
  // a stale menu would survive into the next open if the user clicked
  // Apply / Cancel mid-selection.
  useEffect(() => { if (!open) setMenuOpen(false); }, [open]);

  // Clear any in-flight hover preview when the submenu closes (either
  // because the user picked, clicked outside, or pressed Escape). Stops
  // a stale `hoveredMode` from leaking into the next open and making
  // the right detail panel show something other than the current draft.
  useEffect(() => { if (!menuOpen) setHoveredMode(null); }, [menuOpen]);

  if (!open || !pos || typeof document === 'undefined') return null;

  const needsPKs = writeModeRequiresPrimaryKeys(draftMode);
  // `activeEntry` describes the COMMITTED draft — drives the popover
  // body (description chip + which mode the dropdown trigger shows).
  // `previewEntry` describes what the user is currently mousing over
  // in the submenu list and falls back to the active entry when the
  // pointer isn't on any item — drives the submenu's detail panel
  // so hover gives a true preview without touching the draft.
  const activeEntry = WRITE_MODE_CATALOG.find((m) => m.value === draftMode)
    ?? WRITE_MODE_CATALOG[0];
  const previewEntry = WRITE_MODE_CATALOG.find(
    (m) => m.value === (hoveredMode ?? draftMode),
  ) ?? activeEntry;

  // Apply lights up when the user has actually shifted state away
  // from what's persisted AND every required field is satisfied.
  const modeChanged = draftMode !== initialMode;
  const pksChanged  = needsPKs && !sameStringArray(draftPKs, initialPrimaryKeys);
  const pksValid    = !needsPKs || draftPKs.length > 0;
  const dirty       = (modeChanged || pksChanged) && pksValid;

  return <>{createPortal(
    <div
      ref={popoverRef}
      className={styles.popover}
      style={{ top: pos.top, left: pos.left, width: POPOVER_WIDTH }}
      role="dialog"
      aria-label="Configure output dataset write mode"
    >
      <div className={styles.body}>
        <div className={styles.header}>
          <span className={styles.title}>Output dataset write mode</span>
          <button
            type="button"
            className={styles.docsBtn}
            title="Open docs (coming soon)"
            aria-label="Open write-mode docs"
          >
            <ExternalLink size={12} />
          </button>
        </div>

        <p className={styles.description}>
          Choose from supported output dataset write mode configurations here.
        </p>

        <button
          ref={triggerRef}
          type="button"
          className={`${styles.modeTrigger} ${menuOpen ? styles.modeTriggerOpen : ''}`}
          onClick={() => setMenuOpen((v) => !v)}
          aria-haspopup="listbox"
          aria-expanded={menuOpen}
        >
          <span className={styles.modeTriggerLabel}>{writeModeLabel(draftMode)}</span>
          <ChevronDown
            size={14}
            className={`${styles.modeTriggerChevron} ${menuOpen ? styles.modeTriggerChevronFlipped : ''}`}
          />
        </button>

        <p className={styles.modeDescription}>
          {activeEntry.description.map((seg, i) =>
            typeof seg === 'string'
              ? <span key={i}>{seg}</span>
              : <code key={i} className={styles.codeChip}>{seg.code}</code>,
          )}
        </p>

        {needsPKs && (
          <PrimaryKeyMultiPicker
            available={columns}
            loading={columnsLoading}
            selected={draftPKs}
            onChange={setDraftPKs}
            max={pkMax}
          />
        )}
      </div>

      <div className={styles.footer}>
        <button
          type="button"
          className={styles.applyBtn}
          disabled={!dirty}
          onClick={() => {
            // Discard stale PKs when committing a mode that doesn't
            // need them — keeps the persisted shape minimal and stops
            // a future "needsPKs" mode swap from inheriting garbage.
            const pksToPersist = needsPKs ? draftPKs : [];
            onApply({ writeMode: draftMode, writeModePrimaryKeys: pksToPersist });
            onClose();
          }}
        >
          Apply
        </button>
        <button
          type="button"
          className={styles.cancelBtn}
          onClick={onClose}
        >
          Cancel
        </button>
      </div>
    </div>,
    document.body,
  )}{menuOpen && menuPos && createPortal(
    <div
      ref={menuRef}
      className={styles.submenu}
      data-wm-menu
      role="dialog"
      aria-label="Write mode picker"
      style={{ top: menuPos.top, left: menuPos.left, width: menuPos.width }}
    >
      {/* ── Left column: mode list ──────────────────────── */}
      {/* Hover → preview (updates the right detail panel only).
       *  Click → commit (sets draftMode) AND closes the submenu so
       *  the user lands back in the popover to finish configuring
       *  PKs. `onMouseLeave` on the container clears the preview so
       *  the right panel snaps back to the committed draft when the
       *  pointer drifts away from the list. */}
      <div
        className={styles.submenuList}
        role="listbox"
        aria-label="Write modes"
        onMouseLeave={() => setHoveredMode(null)}
      >
        {catalogForKind.map((m) => {
          const isActive = m.value === draftMode;
          return (
            <button
              key={m.value}
              type="button"
              role="option"
              aria-selected={isActive}
              className={`${styles.submenuListItem} ${isActive ? styles.submenuListItemActive : ''}`}
              onMouseEnter={() => setHoveredMode(m.value)}
              onFocus={() => setHoveredMode(m.value)}
              onClick={() => {
                setDraftMode(m.value);
                setHoveredMode(null);
                setMenuOpen(false);
              }}
            >
              {m.label}
            </button>
          );
        })}
      </div>

      {/* ── Right column: preview detail (hover-or-active) ─── */}
      <div className={styles.submenuDetail}>
        <div className={styles.submenuDetailHeader}>{previewEntry.label}</div>
        <p className={styles.submenuDetailDescription}>
          {previewEntry.description.map((seg, i) =>
            typeof seg === 'string'
              ? <span key={i}>{seg}</span>
              : <code key={i} className={styles.codeChip}>{seg.code}</code>,
          )}
        </p>
        <WriteModeVisualExample example={previewEntry.example} />
      </div>
    </div>,
    document.body,
  )}</>;
}

function sameStringArray(a: string[], b: string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
