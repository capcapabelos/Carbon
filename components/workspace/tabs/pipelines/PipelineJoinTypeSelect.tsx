'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search as SearchIcon, X } from 'lucide-react';
import styles from './pipelineJoinTypeSelect.module.css';

export type JoinType =
  | 'Inner join'
  | 'Left join'
  | 'Outer join'
  | 'Anti join'
  | 'Semi join'
  | 'Cross join';

export const JOIN_TYPES: JoinType[] = [
  'Inner join',
  'Left join',
  'Outer join',
  'Anti join',
  'Semi join',
  'Cross join',
];

export const JOIN_TYPE_DESC: Record<JoinType, string> = {
  'Inner join':
    'Joins two datasets together, keeping only rows that satisfy the provided condition from each table.',
  'Left join':
    'Joins two datasets together, keeping all rows from the left table and only rows which satisfy the provided condition from the right table.',
  'Outer join':
    'Outer joins the provided dataset inputs together, keeping all rows from both datasets. Columns have nulls when there is no row satisfying the provided condition.',
  'Anti join':
    'Anti joins left and right dataset inputs together. This removes all rows from the left table that match the join condition.',
  'Semi join':
    'Semi joins left and right dataset inputs together. This removes all rows from the left table that don’t match the join condition.',
  'Cross join':
    'Returns the Cartesian product of the two datasets — every row from the left table paired with every row from the right table.',
};

type Cell = string | number | null;
type ExampleTable = {
  title?: string;
  columns: { name: string; type: string }[];
  rows: Cell[][];
  footnote?: string;
};
type JoinExample = {
  scenario: string;
  left: ExampleTable;
  right: ExampleTable;
  output: ExampleTable;
};

export const JOIN_EXAMPLES: Record<JoinType, JoinExample> = {
  'Inner join': {
    scenario: 'Match vessels with their currently scheduled voyages. Vessels without a voyage are dropped; voyages assigned to unknown vessels are dropped.',
    left: {
      title: 'fleet',
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'carrier', type: 'String' },
      ],
      rows: [
        ['MV-1023', 'node cargo'],
        ['MV-2210', 'node line'],
        ['MV-4512', 'atlantic maritime'],
        ['MV-5247', 'node cargo'],
      ],
    },
    right: {
      title: 'voyages',
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'route', type: 'String' },
        { name: 'etd', type: 'Date' },
      ],
      rows: [
        ['MV-1023', 'ROT-SIN', '2026-05-08'],
        ['MV-2210', 'HAM-LAX', '2026-05-09'],
        ['MV-7777', 'SIN-SHA', '2026-05-10'],
      ],
    },
    output: {
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'carrier', type: 'String' },
        { name: 'route', type: 'String' },
        { name: 'etd', type: 'Date' },
      ],
      rows: [
        ['MV-1023', 'node cargo', 'ROT-SIN', '2026-05-08'],
        ['MV-2210', 'node line', 'HAM-LAX', '2026-05-09'],
      ],
    },
  },

  'Left join': {
    scenario: 'Enrich the fleet inventory with certification data when available. Every vessel stays in the output, even if it has no certification on file.',
    left: {
      title: 'fleet',
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'carrier', type: 'String' },
        { name: 'tonnage_dwt', type: 'Long' },
      ],
      rows: [
        ['MV-1023', 'node cargo', 152000],
        ['MV-2210', 'node line', 198400],
        ['MV-4512', 'atlantic maritime', 84500],
      ],
    },
    right: {
      title: 'certifications',
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'iso_class', type: 'String' },
        { name: 'expires', type: 'Date' },
      ],
      rows: [
        ['MV-1023', 'A+', '2027-12-31'],
        ['MV-2210', 'A', '2026-08-15'],
      ],
    },
    output: {
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'carrier', type: 'String' },
        { name: 'tonnage_dwt', type: 'Long' },
        { name: 'iso_class', type: 'String' },
        { name: 'expires', type: 'Date' },
      ],
      rows: [
        ['MV-1023', 'node cargo', 152000, 'A+', '2027-12-31'],
        ['MV-2210', 'node line', 198400, 'A', '2026-08-15'],
        ['MV-4512', 'atlantic maritime', 84500, null, null],
      ],
      footnote: 'Right-side columns are filled with Null when no matching certification exists.',
    },
  },

  'Outer join': {
    scenario: 'Reconcile two vessel registries (EU vs global) into a single view. Vessels present in either source appear in the output, with Null where the other side is missing.',
    left: {
      title: 'registry_eu',
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'carrier', type: 'String' },
      ],
      rows: [
        ['MV-1023', 'node cargo'],
        ['MV-2210', 'node line'],
        ['MV-4512', 'atlantic maritime'],
      ],
    },
    right: {
      title: 'registry_global',
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'flag', type: 'String' },
      ],
      rows: [
        ['MV-1023', 'NL'],
        ['MV-2210', 'DK'],
        ['MV-9090', 'PA'],
      ],
    },
    output: {
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'carrier', type: 'String' },
        { name: 'flag', type: 'String' },
      ],
      rows: [
        ['MV-1023', 'node cargo', 'NL'],
        ['MV-2210', 'node line', 'DK'],
        ['MV-4512', 'atlantic maritime', null],
        ['MV-9090', null, 'PA'],
      ],
      footnote: 'Both sides receive Null where the other registry has no matching record.',
    },
  },

  'Anti join': {
    scenario: 'Find vessels in the fleet that have no active contract — useful for spotting idle capacity. Only fleet columns survive; contract data is used as a filter only.',
    left: {
      title: 'fleet',
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'carrier', type: 'String' },
      ],
      rows: [
        ['MV-1023', 'node cargo'],
        ['MV-2210', 'node line'],
        ['MV-4512', 'atlantic maritime'],
        ['MV-5247', 'node cargo'],
      ],
    },
    right: {
      title: 'active_contracts',
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'client', type: 'String' },
      ],
      rows: [
        ['MV-1023', 'node logistics'],
        ['MV-2210', 'port hub'],
      ],
    },
    output: {
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'carrier', type: 'String' },
      ],
      rows: [
        ['MV-4512', 'atlantic maritime'],
        ['MV-5247', 'node cargo'],
      ],
      footnote: 'Right columns are not returned: anti joins use the right table only as a filter.',
    },
  },

  'Semi join': {
    scenario: 'Keep only fleet vessels that have an active contract — the complement of anti join. Right columns stay out of the result; this is a filter, not an enrichment.',
    left: {
      title: 'fleet',
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'carrier', type: 'String' },
      ],
      rows: [
        ['MV-1023', 'node cargo'],
        ['MV-2210', 'node line'],
        ['MV-4512', 'atlantic maritime'],
        ['MV-5247', 'node cargo'],
      ],
    },
    right: {
      title: 'active_contracts',
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'client', type: 'String' },
      ],
      rows: [
        ['MV-1023', 'node logistics'],
        ['MV-2210', 'port hub'],
      ],
    },
    output: {
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'carrier', type: 'String' },
      ],
      rows: [
        ['MV-1023', 'node cargo'],
        ['MV-2210', 'node line'],
      ],
      footnote: 'Unlike inner join, the contract columns (client) are discarded — semi joins return left-side data only.',
    },
  },

  'Cross join': {
    scenario: 'Generate every vessel-route combination for a feasibility study (e.g. checking which vessels can serve which lanes before filtering by draft). No match condition is used.',
    left: {
      title: 'vessels',
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'draft_m', type: 'Decimal' },
      ],
      rows: [
        ['MV-1023', 13.8],
        ['MV-2210', 15.2],
      ],
    },
    right: {
      title: 'routes',
      columns: [
        { name: 'route', type: 'String' },
        { name: 'max_draft_m', type: 'Decimal' },
      ],
      rows: [
        ['ROT-SIN', 16.5],
        ['HAM-LAX', 14.2],
        ['SIN-SHA', 12.0],
      ],
    },
    output: {
      columns: [
        { name: 'vessel_id', type: 'String' },
        { name: 'draft_m', type: 'Decimal' },
        { name: 'route', type: 'String' },
        { name: 'max_draft_m', type: 'Decimal' },
      ],
      rows: [
        ['MV-1023', 13.8, 'ROT-SIN', 16.5],
        ['MV-1023', 13.8, 'HAM-LAX', 14.2],
        ['MV-1023', 13.8, 'SIN-SHA', 12.0],
        ['MV-2210', 15.2, 'ROT-SIN', 16.5],
        ['MV-2210', 15.2, 'HAM-LAX', 14.2],
        ['MV-2210', 15.2, 'SIN-SHA', 12.0],
      ],
      footnote: 'Output size = |left| × |right|. With 2 vessels × 3 routes you get 6 rows.',
    },
  },
};

function JoinTypeIcon({ type, size = 14 }: { type: JoinType; size?: number }) {
  const accent = '#3b82f6';
  switch (type) {
    case 'Inner join':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16">
          <circle cx="6" cy="8" r="4" fill="none" stroke={accent} strokeWidth="1" />
          <circle cx="10" cy="8" r="4" fill="none" stroke={accent} strokeWidth="1" />
          <path d="M8 4.5 a4 4 0 0 0 0 7 a4 4 0 0 0 0 -7" fill={accent} />
        </svg>
      );
    case 'Left join':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16">
          <circle cx="6" cy="8" r="4" fill={accent} />
          <circle cx="10" cy="8" r="4" fill="none" stroke={accent} strokeWidth="1" />
        </svg>
      );
    case 'Outer join':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16">
          <circle cx="6" cy="8" r="4" fill={accent} />
          <circle cx="10" cy="8" r="4" fill={accent} />
        </svg>
      );
    case 'Anti join':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16">
          <defs>
            <mask id={`anti-mask-${size}`}>
              <rect width="16" height="16" fill="#fff" />
              <circle cx="10" cy="8" r="4" fill="#000" />
            </mask>
          </defs>
          <circle cx="6" cy="8" r="4" fill={accent} mask={`url(#anti-mask-${size})`} />
          <circle cx="10" cy="8" r="4" fill="none" stroke={accent} strokeWidth="1" />
          <circle cx="6" cy="8" r="4" fill="none" stroke={accent} strokeWidth="1" />
        </svg>
      );
    case 'Semi join':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16">
          <circle cx="6" cy="8" r="4" fill="none" stroke={accent} strokeWidth="1" />
          <circle cx="10" cy="8" r="4" fill="none" stroke={accent} strokeWidth="1" strokeDasharray="2 1.5" />
          <path d="M8 4.5 a4 4 0 0 0 0 7 a4 4 0 0 0 0 -7" fill={accent} />
        </svg>
      );
    case 'Cross join':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16">
          <circle cx="5" cy="8" r="3" fill={accent} />
          <circle cx="11" cy="8" r="3" fill={accent} />
          <path d="M6.5 6.5 L9.5 9.5 M9.5 6.5 L6.5 9.5" stroke="#fff" strokeWidth="1" strokeLinecap="round" />
        </svg>
      );
  }
}

interface Props {
  value: JoinType;
  onChange: (next: JoinType) => void;
}

export default function PipelineJoinTypeSelect({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [hoverIdx, setHoverIdx] = useState<number>(JOIN_TYPES.indexOf(value));
  const wrapperRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setSearch('');
      setHoverIdx(JOIN_TYPES.indexOf(value));
      const t = setTimeout(() => searchRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
  }, [open, value]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return JOIN_TYPES;
    return JOIN_TYPES.filter(
      (t) => t.toLowerCase().includes(q) || JOIN_TYPE_DESC[t].toLowerCase().includes(q),
    );
  }, [search]);

  const hoverType = filtered[hoverIdx] ?? filtered[0] ?? value;

  return (
    <div className={styles.wrapper} ref={wrapperRef}>
      <button
        type="button"
        className={styles.trigger}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={styles.triggerIcon}><JoinTypeIcon type={value} /></span>
        <span className={styles.triggerLabel}>{value}</span>
        <span className={styles.triggerCaret}><ChevronDown size={11} /></span>
      </button>

      {open && (
        <div className={styles.popover} role="dialog">
          <div className={styles.searchRow}>
            <SearchIcon size={13} className={styles.searchIcon} />
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setHoverIdx(0);
              }}
              placeholder="Search…"
              className={styles.searchInput}
            />
            {search && (
              <button
                type="button"
                className={styles.searchClear}
                onClick={() => {
                  setSearch('');
                  setHoverIdx(0);
                  searchRef.current?.focus();
                }}
                aria-label="Clear search"
              >
                <X size={11} />
              </button>
            )}
          </div>

          <div className={styles.body}>
            <ul className={styles.list} role="listbox">
              {filtered.length === 0 ? (
                <li className={styles.empty}>No join types match “{search}”.</li>
              ) : (
                filtered.map((t, i) => {
                  const isSelected = t === value;
                  const isHover = i === hoverIdx;
                  return (
                    <li
                      key={t}
                      role="option"
                      aria-selected={isSelected}
                      className={`${styles.item} ${isSelected ? styles.itemSelected : ''} ${isHover ? styles.itemHover : ''}`}
                      onMouseEnter={() => setHoverIdx(i)}
                      onClick={() => onChange(t)}
                    >
                      <span className={styles.itemIcon}><JoinTypeIcon type={t} /></span>
                      <div className={styles.itemBody}>
                        <span className={styles.itemName}>{t}</span>
                        <span className={styles.itemDesc}>{JOIN_TYPE_DESC[t]}</span>
                      </div>
                    </li>
                  );
                })
              )}
            </ul>

            <div className={styles.preview}>
              <div className={styles.previewHeader}>
                <span className={styles.previewIcon}><JoinTypeIcon type={hoverType} size={18} /></span>
                <span className={styles.previewTitle}>{hoverType}</span>
              </div>
              <p className={styles.previewDesc}>{JOIN_TYPE_DESC[hoverType]}</p>

              <p className={styles.scenario}>{JOIN_EXAMPLES[hoverType].scenario}</p>

              <div className={styles.exampleBody}>
                <section className={styles.exampleCol}>
                  <h4 className={styles.exampleColHead}>INPUT</h4>
                  <ExampleMiniTable table={JOIN_EXAMPLES[hoverType].left} />
                  <ExampleMiniTable table={JOIN_EXAMPLES[hoverType].right} />
                </section>
                <section className={styles.exampleCol}>
                  <h4 className={styles.exampleColHead}>OUTPUT</h4>
                  <ExampleMiniTable table={JOIN_EXAMPLES[hoverType].output} />
                </section>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ExampleMiniTable({ table }: { table: ExampleTable }) {
  return (
    <div className={styles.miniTableWrap}>
      {table.title && (
        <div className={styles.miniTableTitle}>
          <span className={styles.miniTableTitleIcon}>▦</span>
          <span>{table.title}</span>
        </div>
      )}
      <div className={styles.miniTableScroll}>
        <table className={styles.miniTable}>
          <thead>
            <tr>
              {table.columns.map((c) => (
                <th key={c.name}>
                  <span className={styles.miniColName}>{c.name}</span>
                  <span className={styles.miniColType}>({c.type})</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td key={ci} className={cell === null ? styles.miniCellNull : undefined}>
                    {cell === null ? 'Null' : String(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {table.footnote && <p className={styles.miniFootnote}>{table.footnote}</p>}
    </div>
  );
}
