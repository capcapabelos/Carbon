// components/workspace/tabs/pipelines/rightRail/BaseTypePicker.tsx
// Click-trigger over the type-icon: opens a floating list of the
// domain's base types (getDatasetTypes / getOntologyTypes, selected by
// the required `domain` prop) so the user can override the column's
// base type. Uses position: fixed + viewport-anchored coordinates so the
// popup escapes the surrounding panel's overflow:auto cleanly
// (column / property lists are scrollable; an absolute popup gets
// clipped near the panel edges).

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, Info } from 'lucide-react';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import Tooltip from '@/components/ui/Tooltip';
import { DATASET_TYPES, ONTOLOGY_TYPES, getBaseType, getTypeMeta, getTypeLabel } from '@/lib/types/base-types';
import styles from './baseTypePicker.module.css';

interface Props {
  /** The column's current type (may be a SQL alias like `varchar` or
   *  a canonical name like `String`). Used to highlight the active
   *  row in the popup and to render the trigger icon. */
  currentType: string;
  /** Fired with the canonical base type `value` (e.g. 'String',
   *  'Integer'). Parent decides whether to persist the override
   *  locally or push it server-side. */
  onChange: (baseTypeValue: string) => void;
  /** Which universe this column lives in. Datasets (physical) offer
   *  getDatasetTypes(); object-type properties (ontology) offer
   *  getOntologyTypes(). Required — there is no safe default: the wrong
   *  set leaks ontology-only types into a dataset column or offers
   *  Map/Binary as an ontology property. */
  domain: 'dataset' | 'ontology';
}

const POPUP_WIDTH  = 230;
const POPUP_HEIGHT = 320;

export function BaseTypePicker({ currentType, onChange, domain }: Props) {
  const [open, setOpen] = useState(false);
  // `entered` drives the enter animation. We render with the closed
  // class first, then flip on the next frame so the browser has a
  // "before → after" to interpolate. Same double-rAF trick the rail
  // host uses; without it the popup pops in instantly with no fade.
  const [entered, setEntered] = useState(false);
  const [filter, setFilter] = useState('');
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const triggerMeta = getTypeMeta(currentType);
  const currentEntry = getBaseType(currentType);
  // SQL aliases resolve to a canonical entry via getBaseType being
  // called on the resolved name; for raw aliases (`varchar`) we
  // surface the trigger icon but no highlighted row.
  const activeValue = currentEntry?.value ?? null;

  const source = domain === 'dataset' ? DATASET_TYPES : ONTOLOGY_TYPES;
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (t) =>
        t.value.toLowerCase().includes(q) ||
        (t.label?.toLowerCase().includes(q) ?? false) ||
        t.group.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q),
    );
  }, [filter, source]);

  // Anchor: align popup left edge with the trigger, drop below by
  // default; flip above when there's not enough viewport room.
  useLayoutEffect(() => {
    if (!open) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow > POPUP_HEIGHT + 8
      ? rect.bottom + 4
      : Math.max(8, rect.top - POPUP_HEIGHT - 4);
    // Keep the popup inside the right edge of the viewport too.
    const left = Math.min(rect.left, window.innerWidth - POPUP_WIDTH - 8);
    setPos({ top, left });
  }, [open]);

  // Close on outside click. The trigger itself toggles, so the
  // listener excludes both the trigger and the popup.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (popupRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // Focus the filter input on open. requestAnimationFrame so the
  // popup has rendered before we grab focus.
  useEffect(() => {
    if (!open) return;
    const r = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(r);
  }, [open]);

  // Reset filter every time it closes so the next open starts clean.
  useEffect(() => {
    if (!open) {
      setFilter('');
      setEntered(false);
      return;
    }
    // Two-frame trick: render closed, then flip to entered.
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      if (inner) cancelAnimationFrame(inner);
    };
  }, [open]);

  // Portal the popup to <body> so it escapes any ancestor with
  // `transform` / `filter` / `perspective` — those create a containing
  // block that re-anchors `position: fixed` descendants, which would
  // misplace the popup (the rail host animates with translateX, so
  // without the portal the popup lands relative to that transformed
  // ancestor and appears to "eat" the panel visually).
  const popup = open && pos && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={popupRef}
          className={`${styles.popup} ${entered ? styles.popupOpen : ''}`}
          style={{ top: pos.top, left: pos.left, width: POPUP_WIDTH }}
          role="listbox"
        >
          <div className={styles.popupSearch}>
            <Search size={12} className={styles.popupSearchIcon} />
            <input
              ref={inputRef}
              type="text"
              className={styles.popupSearchInput}
              placeholder="Search…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <div className={styles.popupList}>
            {visible.length === 0 ? (
              <div className={styles.popupEmpty}>No matches</div>
            ) : (
              visible.map((t) => {
                const isActive = t.value === activeValue;
                return (
                  <button
                    key={t.value}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    className={`${styles.popupItem} ${isActive ? styles.popupItemActive : ''}`}
                    onClick={() => { onChange(t.value); setOpen(false); }}
                    title={t.description}
                  >
                    <span className={styles.popupItemIcon}>
                      {renderIconByName(t.icon, 13, t.color)}
                    </span>
                    <span className={styles.popupItemLabel}>{t.label ?? t.value}</span>
                    <Info size={11} className={styles.popupItemInfo} aria-hidden />
                  </button>
                );
              })
            )}
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <Tooltip
        content={`Type: ${activeValue ? getTypeLabel(activeValue) : currentType}`}
        placement="top"
        enabled={!open}
      >
        <button
          ref={triggerRef}
          type="button"
          className={`${styles.trigger} ${open ? styles.triggerActive : ''}`}
          onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
          aria-haspopup="listbox"
          aria-expanded={open}
        >
          {renderIconByName(triggerMeta.icon, 13, triggerMeta.color)}
        </button>
      </Tooltip>
      {popup}
    </>
  );
}
