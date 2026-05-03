// ═══════════════════════════════════════════════════════════════════
// LinkMapping.tsx
// Variant of Step 2 for kind='link' (add_link | delete_link).
//
// Three dropdowns, all sharing the same chrome:
//   1. Backing link type   (link_types — client-side search + paging)
//   2. Source parameter    (objects scoped to source-type)
//   3. Target parameter    (objects scoped to target-type)
//
// Operation switches the data source for the object pickers:
//
//   add_link
//     · source picker → /api/model/objects?objectTypeId=src
//     · target picker → /api/model/objects?objectTypeId=tgt
//
//   delete_link
//     · source picker → /api/model/objects/links?scope=link_sources&linkTypeId=lt
//                       (only objects with ≥1 active link of this link type)
//     · target picker → /api/model/objects/links?scope=link_targets
//                       &linkTypeId=lt&sourceObjectId=src
//                       Locked until a source is picked.
//
// Source and target dropdowns only appear once a link type is chosen.
// Picking a different link type clears both object selections.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import s from '../actionwizard.module.css';
import { renderIconByName } from '../../objecttype/IconColorPicker';
import BackingObjectMapping from './BackingObjectMapping';
import type {
  SelectedLinkType,
  SelectedObject,
  LinkMappingValue,
  LinkBackingMappingValue,
  LinkJoinMethod,
  BackingObjectTypeInfo,
} from './types';
import type { LinkOperation } from '../ActionTypeStep';

interface Props {
  linkOperation: LinkOperation;
  value: LinkMappingValue;
  onChange: (v: LinkMappingValue) => void;
}

const PAGE_SIZE = 50;
const LINK_TYPES_PAGE_SIZE = 8;
const SEARCH_DEBOUNCE_MS = 250;

export default function LinkMapping({ linkOperation, value, onChange }: Props) {
  const lt = value.linkType;
  const isDelete = linkOperation === 'delete_link' || linkOperation === 'delete_interface_link';

  // Endpoint config per operation. The picker stays the same; we just
  // swap the data source it queries. For delete_link the target picker
  // is also gated on having a source object picked.
  const sourceParams: Record<string, string> | null = !lt
    ? null
    : isDelete
      ? { scope: 'link_sources', linkTypeId: lt.id }
      : { objectTypeId: lt.sourceTypeId };

  const targetParams: Record<string, string> | null = !lt
    ? null
    : isDelete
      ? (value.sourceObject
          ? { scope: 'link_targets', linkTypeId: lt.id, sourceObjectId: value.sourceObject.id }
          : null)
      : { objectTypeId: lt.targetTypeId };

  const sourceEndpoint = isDelete ? '/api/model/objects/links' : '/api/model/objects';
  const targetEndpoint = isDelete ? '/api/model/objects/links' : '/api/model/objects';
  // Lock the target picker until a source has been chosen (delete only).
  const targetDisabled = isDelete && !value.sourceObject;
  const targetDisabledHint = targetDisabled ? 'Pick a source first' : undefined;

  return (
    <div>
      <LinkTypePicker
        value={value.linkType}
        onChange={next => onChange({ linkType: next, sourceObject: null, targetObject: null })}
        onClear={() => onChange({ linkType: null, sourceObject: null, targetObject: null })}
      />

      {lt && (
        <>
          <div className={s.sectionLabel} style={{ marginTop: 20 }}>Source parameter</div>
          <ObjectPicker
            endpoint={sourceEndpoint}
            params={sourceParams}
            objectTypeName={lt.sourceTypeName}
            objectTypeIcon={lt.sourceTypeIcon}
            objectTypeColor={lt.sourceTypeColor}
            value={value.sourceObject}
            // Picking a new source invalidates the target — for
            // delete_link the target list is keyed off the source.
            onChange={obj => onChange({ ...value, sourceObject: obj, targetObject: isDelete ? null : value.targetObject })}
            placeholder={
              isDelete
                ? `Select a linked ${lt.sourceTypeName || 'source'} object…`
                : `Select a ${lt.sourceTypeName || 'source'} object…`
            }
            emptyHint={isDelete ? 'No active links of this type' : undefined}
          />

          <div className={s.sectionLabel} style={{ marginTop: 20 }}>Target parameter</div>
          <ObjectPicker
            endpoint={targetEndpoint}
            params={targetParams}
            objectTypeName={lt.targetTypeName}
            objectTypeIcon={lt.targetTypeIcon}
            objectTypeColor={lt.targetTypeColor}
            value={value.targetObject}
            onChange={obj => onChange({ ...value, targetObject: obj })}
            placeholder={
              isDelete && value.sourceObject
                ? `Select a linked ${lt.targetTypeName || 'target'} object…`
                : `Select a ${lt.targetTypeName || 'target'} object…`
            }
            disabled={targetDisabled}
            disabledHint={targetDisabledHint}
            emptyHint={isDelete ? 'No links from this source' : undefined}
          />

          {lt.joinMethod === 'backing_object' && lt.backing && (
            <BackingObjectSection
              backing={lt.backing}
              linkOperation={linkOperation}
              backingValue={value.backing ?? { rows: [] }}
              onChangeBacking={next => onChange({ ...value, backing: next })}
            />
          )}
        </>
      )}
    </div>
  );
}

// ============================================================================
// LINK TYPE PICKER
// Client-side search + pagination (the OT graph keeps this set small).
// ============================================================================

interface LinkTypePickerProps {
  value: SelectedLinkType | null;
  onChange: (lt: SelectedLinkType) => void;
  onClear: () => void;
}

function LinkTypePicker({ value, onChange, onClear }: LinkTypePickerProps) {
  const [allLinkTypes, setAllLinkTypes] = useState<SelectedLinkType[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0); // 0-indexed

  const ref = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // ── Load all link types once ─────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch('/api/model?scope=all_link_types')
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled || !data) return;
        const raw: any[] = data.linkTypes || [];

        // Pre-index the auto-created hidden FK link types that materialise
        // backing-object relationships. Each backing pair carries:
        //   metadata.auto_created_for_backing = true
        //   metadata.backing_link_role = 'fk_to_source' | 'fk_to_target'
        // …and lives with source_type_id = backingOTId. Indexing once up
        // front keeps the per-row mapping below O(1).
        const backingFkByBackingOt = new Map<string, { fkToSourceColumn: string | null; fkToTargetColumn: string | null }>();
        for (const lt of raw) {
          const meta = lt.metadata || {};
          if (!meta.auto_created_for_backing) continue;
          const backingOtId = lt.source_type_id;
          if (!backingOtId) continue;
          const slot = backingFkByBackingOt.get(backingOtId) ?? { fkToSourceColumn: null, fkToTargetColumn: null };
          if (meta.backing_link_role === 'fk_to_source') slot.fkToSourceColumn = lt.foreign_key_column || null;
          if (meta.backing_link_role === 'fk_to_target') slot.fkToTargetColumn = lt.foreign_key_column || null;
          backingFkByBackingOt.set(backingOtId, slot);
        }

        const visible = raw.filter(lt => !lt.metadata?.auto_created_for_backing);

        const linkTypes: SelectedLinkType[] = visible.map((lt: any) => {
          const meta = lt.metadata || {};
          const joinMethod: LinkJoinMethod =
            meta.join_method === 'backing_object' ? 'backing_object' :
            meta.join_method === 'join_table'     ? 'join_table' :
            'fk';

          let backing: BackingObjectTypeInfo | null = null;
          if (joinMethod === 'backing_object' && meta.backing_object_type_id) {
            const fkPair = backingFkByBackingOt.get(meta.backing_object_type_id) ?? { fkToSourceColumn: null, fkToTargetColumn: null };
            backing = {
              id: meta.backing_object_type_id,
              name: meta.backing_object_type_name || '',
              icon: meta.backing_object_type_icon || 'cube',
              color: meta.backing_object_type_color || '#5c7080',
              fkToSourceColumn: fkPair.fkToSourceColumn,
              fkToTargetColumn: fkPair.fkToTargetColumn,
            };
          }

          return {
            id: lt.id,
            name: lt.name,
            displayName: lt.display_name || lt.name,
            cardinality: lt.cardinality || 'many_to_one',
            joinMethod,
            foreignKeyColumn: lt.foreign_key_column || null,
            backing,
            sourceTypeId: lt.source_type_id,
            sourceTypeName: lt.source_type_name || '',
            sourceTypeIcon: lt.source_type_icon || 'cube',
            sourceTypeColor: lt.source_type_color || '#2d72d2',
            targetTypeId: lt.target_type_id,
            targetTypeName: lt.target_type_name || '',
            targetTypeIcon: lt.target_type_icon || 'cube',
            targetTypeColor: lt.target_type_color || '#2d72d2',
          };
        });

        setAllLinkTypes(linkTypes);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // ── Debounce search ──────────────────────────────────────────────
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim().toLowerCase()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [searchInput]);

  // ── Reset page when search changes ───────────────────────────────
  useEffect(() => { setPage(0); }, [search]);

  // ── Outside click ────────────────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => searchInputRef.current?.focus());
  }, [open]);

  // ── Filter + slice ───────────────────────────────────────────────
  const filtered = useMemo(() => {
    if (!search) return allLinkTypes;
    return allLinkTypes.filter(lt =>
      lt.displayName.toLowerCase().includes(search)
      || lt.name.toLowerCase().includes(search)
      || lt.sourceTypeName.toLowerCase().includes(search)
      || lt.targetTypeName.toLowerCase().includes(search),
    );
  }, [allLinkTypes, search]);

  const total = filtered.length;
  const pageCount = Math.max(1, Math.ceil(total / LINK_TYPES_PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageItems = filtered.slice(
    safePage * LINK_TYPES_PAGE_SIZE,
    safePage * LINK_TYPES_PAGE_SIZE + LINK_TYPES_PAGE_SIZE,
  );

  const handleSelect = useCallback((lt: SelectedLinkType) => {
    onChange(lt);
    setOpen(false);
  }, [onChange]);

  const handleClear = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onClear();
  }, [onClear]);

  return (
    <div className={s.otSelector} ref={ref}>
      <button
        type="button"
        className={[s.otBtn, open ? s.otBtnOpen : ''].join(' ')}
        onClick={() => setOpen(o => !o)}
      >
        {value ? (
          <>
            <LinkPair lt={value} />
            <span className={s.otBtnClear} onClick={handleClear} title="Clear">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </span>
          </>
        ) : (
          <span className={s.otBtnPlaceholder}>Select a link type…</span>
        )}
        <span className={s.otBtnCaret}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </span>
      </button>

      {open && (
        <DropdownShell>
          <SearchBox
            inputRef={searchInputRef}
            value={searchInput}
            onChange={setSearchInput}
            placeholder="Search link types…"
          />

          <DropdownBody>
            {loading ? (
              <div className={s.otEmpty}>Loading…</div>
            ) : pageItems.length === 0 ? (
              search ? (
                <EmptyState
                  title={`No link types match “${search}”`}
                  hint="Try a different search term, or clear the filter."
                />
              ) : (
                <EmptyState
                  title="No link types yet"
                  hint="Define a link type in the Link types tab to use it here."
                />
              )
            ) : (
              pageItems.map(lt => (
                <div key={lt.id} className={s.otItem} onClick={() => handleSelect(lt)}>
                  <LinkPair lt={lt} />
                </div>
              ))
            )}
          </DropdownBody>

          <PaginationFooter
            page={safePage}
            pageSize={LINK_TYPES_PAGE_SIZE}
            shownCount={pageItems.length}
            total={total}
            isEstimate={false}
            hasMore={safePage < pageCount - 1}
            disabled={loading}
            onPrev={() => setPage(p => Math.max(0, p - 1))}
            onNext={() => setPage(p => p + 1)}
          />
        </DropdownShell>
      )}
    </div>
  );
}

// ============================================================================
// OBJECT PICKER
// Server-side search + keyset-cursor pagination (millions of rows possible).
//
// `endpoint` + `params` decouple the picker from any specific data source:
//   - add_link  → /api/model/objects?objectTypeId=…
//   - delete    → /api/model/objects/links?scope=link_sources|link_targets&…
// All endpoints return the same paginated shape (objects, hasMore, nextCursor).
// `params=null` is treated as "not ready yet" (no fetch, empty result).
// ============================================================================

interface ObjectPickerProps {
  endpoint: string;
  /** Static params merged into every request. null = picker is idle. */
  params: Record<string, string> | null;
  objectTypeName: string;
  objectTypeIcon: string;
  objectTypeColor: string;
  value: SelectedObject | null;
  onChange: (obj: SelectedObject | null) => void;
  placeholder: string;
  /** When true, the picker cannot be opened. */
  disabled?: boolean;
  /** Tooltip + collapsed placeholder shown while disabled. */
  disabledHint?: string;
  /** Override the empty-state copy (e.g. "No active links of this type"). */
  emptyHint?: string;
}

interface Cursor { name: string; id: string }

function ObjectPicker({
  endpoint, params,
  objectTypeName, objectTypeIcon, objectTypeColor,
  value, onChange, placeholder,
  disabled = false,
  disabledHint,
  emptyHint,
}: ObjectPickerProps) {
  const [objects, setObjects] = useState<SelectedObject[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');

  const [cursors, setCursors] = useState<(Cursor | null)[]>([null]);
  const [page, setPage] = useState(0);

  const ref = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef(0);

  // Stringified params drive cache invalidation. Memoizing keeps the
  // identity stable across renders so the fetch effect doesn't loop.
  const paramsKey = useMemo(
    () => (params ? JSON.stringify(params) : ''),
    [params],
  );

  // ── Force-close when becoming disabled ───────────────────────────
  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  // ── Debounce search ──────────────────────────────────────────────
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [searchInput]);

  // ── Reset paging when params or search change ────────────────────
  useEffect(() => {
    setPage(0);
    setCursors([null]);
  }, [endpoint, paramsKey, search]);

  // ── Fetch the active page ────────────────────────────────────────
  useEffect(() => {
    if (!params) {
      setObjects([]);
      setTotal(0);
      setHasMore(false);
      return;
    }

    const reqId = ++requestIdRef.current;
    setLoading(true);

    const qs = new URLSearchParams({ ...params, limit: String(PAGE_SIZE) });
    const cursor = cursors[page] ?? null;
    if (cursor) {
      qs.set('cursorName', cursor.name);
      qs.set('cursorId', cursor.id);
    }
    if (search) qs.set('search', search);

    fetch(`${endpoint}?${qs.toString()}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (reqId !== requestIdRef.current || !data) return;
        const list: SelectedObject[] = (data.objects || []).map((o: any) => ({
          id: o.id,
          name: o.name || o.primary_key || o.id,
          primaryKey: o.primary_key || '',
          objectTypeId: o.object_type_id || '',
        }));
        setObjects(list);
        setTotal(data.total || 0);
        setHasMore(!!data.hasMore);

        if (data.hasMore && data.nextCursor) {
          setCursors(prev => {
            const existing = prev[page + 1];
            if (existing && existing.name === data.nextCursor.name && existing.id === data.nextCursor.id) {
              return prev;
            }
            const next = prev.slice(0, page + 1);
            next.push(data.nextCursor);
            return next;
          });
        }
      })
      .finally(() => { if (reqId === requestIdRef.current) setLoading(false); });
  }, [endpoint, paramsKey, params, search, page, cursors]);

  // ── Outside click ────────────────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => searchInputRef.current?.focus());
  }, [open]);

  const handleSelect = useCallback((obj: SelectedObject) => {
    onChange(obj);
    setOpen(false);
  }, [onChange]);

  const handleClear = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onChange(null);
  }, [onChange]);

  const handleToggle = useCallback(() => {
    if (disabled) return;
    setOpen(o => !o);
  }, [disabled]);

  return (
    <div className={s.otSelector} ref={ref}>
      <button
        type="button"
        className={[s.otBtn, open ? s.otBtnOpen : ''].join(' ')}
        onClick={handleToggle}
        disabled={disabled}
        title={disabled ? disabledHint : undefined}
        style={disabled ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
      >
        {value ? (
          <>
            <span className={s.otBtnIcon}>{renderIconByName(objectTypeIcon, 16, objectTypeColor)}</span>
            <span className={s.otBtnName}>{value.name}</span>
            {value.primaryKey && value.primaryKey !== value.name && (
              <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginLeft: 6 }}>
                {value.primaryKey}
              </span>
            )}
            <span className={s.otBtnClear} onClick={handleClear} title="Clear">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </span>
          </>
        ) : disabled && disabledHint ? (
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ color: 'var(--ws-text-tertiary, #8b949e)', flexShrink: 0 }}>
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
            </svg>
            <span className={s.otBtnPlaceholder} style={{ fontStyle: 'italic' }}>{disabledHint}</span>
          </span>
        ) : (
          <span className={s.otBtnPlaceholder}>{placeholder}</span>
        )}
        <span className={s.otBtnCaret}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </span>
      </button>

      {open && (
        <DropdownShell>
          <SearchBox
            inputRef={searchInputRef}
            value={searchInput}
            onChange={setSearchInput}
            placeholder={`Search ${objectTypeName || 'objects'}…`}
          />

          <DropdownBody>
            {loading && objects.length === 0 ? (
              <div className={s.otEmpty}>Loading…</div>
            ) : objects.length === 0 ? (
              search ? (
                <EmptyState
                  title={`No ${objectTypeName || 'objects'} match “${search}”`}
                  hint="Try a different search term, or clear the filter."
                />
              ) : emptyHint ? (
                <EmptyState
                  title={emptyHint}
                  hint={`Nothing of type ${objectTypeName || 'object'} qualifies.`}
                />
              ) : (
                <EmptyState
                  title={`No ${objectTypeName || 'objects'} yet`}
                  hint={`Create a ${objectTypeName || 'object'} instance to pick it here.`}
                />
              )
            ) : (
              objects.map(o => (
                <div key={o.id} className={s.otItem} onClick={() => handleSelect(o)}>
                  <span className={s.otBtnIcon}>{renderIconByName(objectTypeIcon, 14, objectTypeColor)}</span>
                  <span className={s.otItemName}>{o.name}</span>
                  {o.primaryKey && o.primaryKey !== o.name && (
                    <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                      {o.primaryKey}
                    </span>
                  )}
                </div>
              ))
            )}
          </DropdownBody>

          <PaginationFooter
            page={page}
            pageSize={PAGE_SIZE}
            shownCount={objects.length}
            total={total}
            isEstimate
            hasMore={hasMore}
            disabled={loading}
            onPrev={() => setPage(p => Math.max(0, p - 1))}
            onNext={() => setPage(p => p + 1)}
          />
        </DropdownShell>
      )}
    </div>
  );
}

// ============================================================================
// SHARED DROPDOWN CHROME — search + body + pagination footer
// ============================================================================

function DropdownShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={s.otDropdown} style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      {children}
    </div>
  );
}

function DropdownBody({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ maxHeight: 280, overflowY: 'auto' }}>
      {children}
    </div>
  );
}

interface SearchBoxProps {
  inputRef: React.RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}

function SearchBox({ inputRef, value, onChange, placeholder }: SearchBoxProps) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 10px',
        borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
        background: 'var(--ws-bg-elevated, #fff)',
      }}
      onClick={e => e.stopPropagation()}
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ color: 'var(--ws-text-tertiary, #8b949e)', flexShrink: 0 }}>
        <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
      </svg>
      <input
        ref={inputRef}
        type="text"
        placeholder={placeholder}
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') onChange(''); }}
        spellCheck={false}
        style={{
          flex: 1,
          border: 'none',
          outline: 'none',
          background: 'transparent',
          fontSize: 13,
          color: 'var(--ws-text, #24292f)',
          minWidth: 0,
        }}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          title="Clear search"
          style={{
            border: 'none',
            background: 'transparent',
            color: 'var(--ws-text-tertiary, #8b949e)',
            cursor: 'pointer',
            padding: 2,
            display: 'inline-flex',
            alignItems: 'center',
          }}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      )}
    </div>
  );
}

interface PaginationFooterProps {
  page: number;
  pageSize: number;
  shownCount: number;
  total: number;
  /** When true, the total is an estimate (Postgres pg_class.reltuples) — render as `~N`. */
  isEstimate: boolean;
  hasMore: boolean;
  disabled: boolean;
  onPrev: () => void;
  onNext: () => void;
}

function PaginationFooter({
  page, pageSize, shownCount, total, isEstimate, hasMore, disabled, onPrev, onNext,
}: PaginationFooterProps) {
  const rangeLabel = useMemo(() => {
    if (shownCount === 0) return '0 results';
    const from = page * pageSize + 1;
    const to = page * pageSize + shownCount;
    const totalLabel = total > 0
      ? (isEstimate ? `~${total.toLocaleString()}` : total.toLocaleString())
      : `${to}+`;
    return `${from.toLocaleString()}–${to.toLocaleString()} of ${totalLabel}`;
  }, [page, pageSize, shownCount, total, isEstimate]);

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '8px 12px',
      borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
      background: 'var(--ws-bg-elevated, #fff)',
      fontSize: 11,
      color: 'var(--ws-text-secondary, #57606a)',
      flexShrink: 0,
    }}>
      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{rangeLabel}</span>
      <div style={{ display: 'flex', gap: 6 }}>
        <PageButton disabled={page === 0 || disabled} onClick={onPrev} title="Previous page">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6"/>
          </svg>
          Prev
        </PageButton>
        <PageButton disabled={!hasMore || disabled} onClick={onNext} title="Next page">
          Next
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6"/>
          </svg>
        </PageButton>
      </div>
    </div>
  );
}

function PageButton({
  disabled, onClick, title, children,
}: { disabled: boolean; onClick: () => void; title: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={title}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '3px 9px',
        border: '1px solid var(--ws-border, rgba(0,0,0,0.1))',
        borderRadius: 5,
        background: 'var(--ws-bg-elevated, #fff)',
        color: 'var(--ws-text, #24292f)',
        fontSize: 11,
        fontWeight: 500,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.4 : 1,
        fontFamily: 'inherit',
        lineHeight: 1,
      }}
    >
      {children}
    </button>
  );
}

// ============================================================================
// EMPTY STATE
// ============================================================================

interface EmptyStateProps {
  /** Primary message — what the user sees first. */
  title: string;
  /** Optional secondary line — quieter explanatory text. */
  hint?: string;
}

/**
 * Elegant empty state used inside dropdown bodies. The outlined BP cube
 * icon — rendered in a muted tone — gives the panel a sense of voiding
 * without being noisy. Kept compact so the dropdown stays the size users
 * expect (no jarring pop-out when the result set transitions to empty).
 */
function EmptyState({ title, hint }: EmptyStateProps) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        padding: '28px 16px',
        textAlign: 'center',
        color: 'var(--ws-text-tertiary, #8b949e)',
      }}
    >
      <span
        aria-hidden
        style={{
          display: 'inline-flex',
          color: 'var(--ws-text-tertiary, #8b949e)',
          opacity: 0.45,
        }}
      >
        {renderIconByName('cube', 32, 'currentColor')}
      </span>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, maxWidth: 240 }}>
        <span style={{
          fontSize: 12.5,
          fontWeight: 500,
          color: 'var(--ws-text-secondary, #57606a)',
          lineHeight: 1.35,
        }}>
          {title}
        </span>
        {hint && (
          <span style={{
            fontSize: 11,
            color: 'var(--ws-text-tertiary, #8b949e)',
            lineHeight: 1.4,
          }}>
            {hint}
          </span>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// LINK TYPE PAIR DISPLAY
// ============================================================================

function LinkPair({ lt }: { lt: SelectedLinkType }) {
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
      <span className={s.otBtnIcon}>{renderIconByName(lt.sourceTypeIcon, 14, lt.sourceTypeColor)}</span>
      <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {lt.sourceTypeName}
      </span>
      <span style={{ color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 12 }}>→</span>
      <span className={s.otBtnIcon}>{renderIconByName(lt.targetTypeIcon, 14, lt.targetTypeColor)}</span>
      <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {lt.targetTypeName}
      </span>
      <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {lt.displayName}
      </span>
      <JoinMethodBadge method={lt.joinMethod} />
    </span>
  );
}

// ============================================================================
// JOIN METHOD BADGE
// Compact pill that surfaces the link's join_method in any LinkPair render.
// ============================================================================

const JOIN_METHOD_LABEL: Record<LinkJoinMethod, string> = {
  fk: 'FK',
  join_table: 'Join',
  backing_object: 'Backed',
};

const JOIN_METHOD_TONE: Record<LinkJoinMethod, { bg: string; fg: string }> = {
  fk:             { bg: 'rgba(45,114,210,0.10)', fg: '#1f6fbf' },
  join_table:     { bg: 'rgba(13,153,108,0.10)', fg: '#0d996c' },
  backing_object: { bg: 'rgba(184,110,0,0.10)',  fg: '#B86E00' },
};

function JoinMethodBadge({ method }: { method: LinkJoinMethod }) {
  const tone = JOIN_METHOD_TONE[method];
  return (
    <span
      style={{
        marginLeft: 'auto',
        flexShrink: 0,
        padding: '1px 7px',
        borderRadius: 4,
        background: tone.bg,
        color: tone.fg,
        fontSize: 10,
        fontWeight: 600,
        letterSpacing: 0.3,
        textTransform: 'uppercase',
        lineHeight: 1.5,
      }}
    >
      {JOIN_METHOD_LABEL[method]}
    </span>
  );
}

// ============================================================================
// BACKING OBJECT SECTION
// Shown only when the chosen link type is a backing-object variant.
// Surfaces the intermediate OT identity + a one-liner explaining what
// the action will do at runtime. Property mapping for the backing OT
// will live here once we wire the executor — for now it stays an
// informational rail so users can see the third entity at a glance.
// ============================================================================

interface BackingObjectSectionProps {
  backing: BackingObjectTypeInfo;
  linkOperation: LinkOperation;
  backingValue: LinkBackingMappingValue;
  onChangeBacking: (v: LinkBackingMappingValue) => void;
}

function BackingObjectSection({
  backing, linkOperation, backingValue, onChangeBacking,
}: BackingObjectSectionProps) {
  const isDelete = linkOperation === 'delete_link' || linkOperation === 'delete_interface_link';

  return (
    <div
      style={{
        marginTop: 18,
        padding: '14px 16px',
        border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
        borderLeft: `3px solid ${backing.color}`,
        borderRadius: 8,
        background: 'var(--ws-bg-elevated, #fff)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ display: 'inline-flex' }}>
          {renderIconByName(backing.icon, 18, backing.color)}
        </span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 0 }}>
          <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.4, textTransform: 'uppercase', color: 'var(--ws-text-tertiary, #8b949e)' }}>
            Backing object
          </span>
          <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
            {backing.name || 'Unnamed object type'}
          </span>
        </div>
        <JoinMethodBadge method="backing_object" />
      </div>

      <p style={{
        margin: 0,
        fontSize: 12,
        lineHeight: 1.5,
        color: 'var(--ws-text-secondary, #57606a)',
      }}>
        {isDelete ? (
          <>
            Deleting this link removes the matching <strong>{backing.name || 'backing'}</strong> instance
            connecting source and target. The link rows in <code>object_links</code> are cascaded
            automatically — no further mapping is needed.
          </>
        ) : (
          <>
            Creating this link spawns a new <strong>{backing.name || 'backing'}</strong> instance with
            its FKs auto-set to the chosen source and target. Map any additional metadata below.
          </>
        )}
      </p>

      {(backing.fkToSourceColumn || backing.fkToTargetColumn) && (
        <div style={{
          display: 'flex',
          gap: 16,
          fontSize: 11,
          color: 'var(--ws-text-tertiary, #8b949e)',
          fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
        }}>
          {backing.fkToSourceColumn && (
            <span><span style={{ opacity: 0.7 }}>fk → source:</span> {backing.fkToSourceColumn}</span>
          )}
          {backing.fkToTargetColumn && (
            <span><span style={{ opacity: 0.7 }}>fk → target:</span> {backing.fkToTargetColumn}</span>
          )}
        </div>
      )}

      {/* Property mapping table — only meaningful for add_link.
          delete_link doesn't take metadata; the executor finds the
          backing instance(s) by (source, target) and removes them. */}
      {!isDelete && (
        <BackingObjectMapping
          backing={backing}
          value={backingValue}
          onChange={onChangeBacking}
        />
      )}
    </div>
  );
}
