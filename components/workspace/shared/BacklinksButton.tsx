'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useWorkspace } from '../WorkspaceShell';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

interface BacklinksButtonProps {
  resourceId: string;
  resourceType: string;
  className?: string;
  style?: React.CSSProperties;
}

export function BacklinksButton({ resourceId, resourceType, className, style }: BacklinksButtonProps) {
  const [backlinks, setBacklinks] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const { navigateTo } = useWorkspace();
  const menuRef = useRef<HTMLDivElement>(null);

  // Fetch only when opened or prefetch if needed. Let's fetch on mount to show badge count.
  useEffect(() => {
    if (!resourceId) return;
    let isMounted = true;
    setIsLoading(true);
    fetch(`/api/pages/backlinks?resourceId=${resourceId}&resourceType=${resourceType}`)
      .then(r => r.json())
      .then(data => {
        if (isMounted && data.backlinks) {
          setBacklinks(data.backlinks);
        }
      })
      .catch(err => console.error('Failed to fetch backlinks:', err))
      .finally(() => { if (isMounted) setIsLoading(false); });
    
    return () => { isMounted = false; };
  }, [resourceId, resourceType]);

  // Click outside to close
  useEffect(() => {
    if (!isOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isOpen]);

  if (backlinks.length === 0 && !isLoading) {
    return null; // Don't show if there are no backlinks
  }

  return (
    <div style={{ position: 'relative', display: 'inline-block', ...style }} className={className} ref={menuRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          background: isOpen ? 'var(--ws-bg-active)' : 'var(--ws-bg-elevated)',
          border: '1px solid var(--ws-border)',
          borderRadius: 6,
          padding: '4px 8px',
          color: 'var(--ws-text-secondary)',
          fontSize: 12,
          fontWeight: 500,
          cursor: 'pointer',
          transition: 'all 0.1s'
        }}
        title="Referenced in Notepads"
      >
        <span style={{ display: 'flex', alignItems: 'center' }}>{renderIconByName('page-layout', 14, '#2d72d2')}</span>
        <span>{isLoading ? '...' : backlinks.length}</span>
      </button>

      {isOpen && backlinks.length > 0 && (
        <div style={{
          position: 'absolute',
          top: '100%',
          right: 0,
          marginTop: 4,
          background: 'var(--ws-bg-elevated)',
          border: '1px solid var(--ws-border-strong)',
          borderRadius: 8,
          boxShadow: '0 8px 24px var(--ws-shadow-heavy)',
          width: 260,
          maxHeight: 300,
          overflowY: 'auto',
          zIndex: 1000,
          padding: 6
        }}>
          <div style={{ padding: '6px 10px', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
            Referenced In
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {backlinks.map((link) => (
              <button
                key={link.id}
                onClick={() => {
                  setIsOpen(false);
                  navigateTo({
                    type: 'pages',
                    label: 'Pages',
                    deepState: {
                      pageFileId: link.pageId,
                      pageName: link.pageName,
                      projectId: link.projectId
                    }
                  });
                }}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  background: 'transparent',
                  border: 'none',
                  padding: '8px 10px',
                  borderRadius: 6,
                  cursor: 'pointer',
                  textAlign: 'left',
                  width: '100%'
                }}
                onMouseEnter={e => e.currentTarget.style.background = 'var(--ws-bg-hover)'}
                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
              >
                <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ws-text)' }}>{link.pageName}</div>
                <div style={{ fontSize: 11, color: 'var(--ws-text-muted)', marginTop: 2 }}>
                  Updated {new Date(link.updatedAt).toLocaleDateString()}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
