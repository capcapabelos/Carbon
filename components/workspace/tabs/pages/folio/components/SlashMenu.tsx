'use client';

import React, { useEffect, useMemo } from 'react';

export interface SlashMenuProps {
  query: string;
  selectedIdx: number;
  position: { x: number; y: number };
  onSelect: (id: string) => void;
  onHover: (idx: number) => void;
}

const si = (d: string) => <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg>;

const SLASH_ITEMS = [
  { id: 'paragraph', label: 'Text', icon: si('M4 7V4h16v3M9 20h6M12 4v16'), category: 'Basic' },
  { id: 'h1', label: 'Heading 1', icon: <span style={{ fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-mono, monospace)' }}>H1</span>, category: 'Basic' },
  { id: 'h2', label: 'Heading 2', icon: <span style={{ fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-mono, monospace)' }}>H2</span>, category: 'Basic' },
  { id: 'h3', label: 'Heading 3', icon: <span style={{ fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-mono, monospace)' }}>H3</span>, category: 'Basic' },
  { id: 'checklist', label: 'To-do list', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/></svg>, category: 'Basic' },
  { id: 'quote', label: 'Quote', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.76-2.02-2-2H5C3.74 3 3 3.77 3 5v3c0 1.25.75 2 2 2h2c0 4-2 6-4 6zM15 21c3 0 7-1 7-8V5c0-1.25-.76-2.02-2-2h-3c-1.27 0-2 .77-2 2v3c0 1.25.75 2 2 2h2c0 4-2 6-4 6z"/></svg>, category: 'Basic' },
  { id: 'callout', label: 'Callout', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>, category: 'Basic' },
  { id: 'divider', label: 'Divider', icon: si('M3 12h18'), category: 'Basic' },
  { id: 'toggle', label: 'Toggle', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6"/></svg>, category: 'Basic' },
  { id: 'code-block', label: 'Code block', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>, category: 'Media' },
  { id: 'image', label: 'Image', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>, category: 'Media' },
  { id: 'video', label: 'Video', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>, category: 'Media' },
  { id: 'file', label: 'File attachment', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"/></svg>, category: 'Media' },
  { id: 'bookmark', label: 'Bookmark', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 012-2h10a2 2 0 012 2z"/></svg>, category: 'Media' },
  { id: 'table', label: 'Table', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg>, category: 'Advanced' },
  { id: 'math-equation', label: 'Math equation', icon: <span style={{ fontSize: 14, fontWeight: 600, fontFamily: 'var(--font-mono, monospace)', fontStyle: 'italic' }}>fx</span>, category: 'Advanced' },
  { id: 'mermaid', label: 'Diagram', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><path d="M10 7h4M14 7v3a4 4 0 004 4h3"/></svg>, category: 'Advanced' },
  { id: 'columns', label: 'Columns', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/></svg>, category: 'Advanced' },
  { id: 'page-break', label: 'Page break', icon: <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12h4M17 12h4M8 12h2M14 12h.01"/><path d="M5 4h14a2 2 0 012 2v3M3 15v3a2 2 0 002 2h14a2 2 0 002-2v-3"/></svg>, category: 'Advanced' },
];

export const SlashMenu: React.FC<SlashMenuProps> = ({ query, selectedIdx, position, onSelect, onHover }) => {
  const filtered = useMemo(() => {
    const q = query.toLowerCase();
    return q ? SLASH_ITEMS.filter(i => i.label.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)) : SLASH_ITEMS;
  }, [query]);

  const safeIdx = Math.min(selectedIdx, Math.max(0, filtered.length - 1));

  // Expose select function for Enter key to window (as FolioEditor listens at document level)
  useEffect(() => {
    (window as any).__slashMenuSelect = () => {
      if (filtered[safeIdx]) {
        onSelect(filtered[safeIdx].id);
      }
    };
    return () => {
      delete (window as any).__slashMenuSelect;
    };
  }, [filtered, safeIdx, onSelect]);

  if (filtered.length === 0) return null;

  return (
    <div style={{
      position: 'absolute',
      left: position.x,
      top: position.y,
      width: 280,
      maxHeight: 320,
      overflowY: 'auto',
      background: 'var(--ws-bg-elevated)',
      border: '1px solid var(--ws-border-strong)',
      borderRadius: 10,
      boxShadow: '0 8px 32px var(--ws-shadow-heavy)',
      zIndex: 100,
      padding: '6px 0',
    }}>
      <div style={{ padding: '4px 12px 6px', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
        {query ? `Results for "/${query}"` : 'Insert block'}
      </div>
      {filtered.map((item, i) => (
        <button
          key={item.id}
          onMouseDown={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            onSelect(item.id);
          }}
          onMouseEnter={() => onHover(i)}
          style={{
            display: 'flex', alignItems: 'center', gap: 10,
            width: '100%', padding: '8px 14px', border: 'none',
            background: i === safeIdx ? 'var(--ws-bg-hover)' : 'transparent',
            color: 'var(--ws-text)', fontSize: 13, cursor: 'pointer',
            fontFamily: 'inherit', textAlign: 'left',
            borderLeft: i === safeIdx ? '2px solid var(--ws-primary)' : '2px solid transparent',
            transition: 'background 0.1s',
          }}
        >
          <span style={{ width: 28, height: 28, borderRadius: 6, background: 'var(--ws-bg-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, flexShrink: 0 }}>
            {item.icon}
          </span>
          <span style={{ fontWeight: 500 }}>{item.label}</span>
        </button>
      ))}
    </div>
  );
};
