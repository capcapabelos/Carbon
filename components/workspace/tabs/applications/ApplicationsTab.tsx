// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/applications/ApplicationsTab.tsx
// ═══════════════════════════════════════════════════════════════════
//
//  Palantir-style Application Launcher Modal
//  - Full-screen overlay with categorized application grid
//  - Search/filter functionality
//  - Star/favorite toggle per app
//  - Click to navigate, star to pin in sidebar
//
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { X, Search, Star } from 'lucide-react';
import './ApplicationsTab.css';

// ============================================================================
// TYPES
// ============================================================================

export interface AppDefinition {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: React.ReactNode;
  color: string;
  viewType: string;
}

interface ApplicationsModalProps {
  open: boolean;
  onClose: () => void;
  apps: AppDefinition[];
  favorites: string[];
  onToggleFavorite: (appId: string) => void;
  onOpenApp: (app: AppDefinition) => void;
  darkMode: boolean;
}

// ============================================================================
// CATEGORIES (ordered)
// ============================================================================

const CATEGORY_ORDER = [
  'Analytics & Operations',
  'Application Development',
  'Data Integration',
  'Models',
  'Developer Toolchain',
  'Ontology',
  'Security & Governance',
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function ApplicationsModal({
  open,
  onClose,
  apps,
  favorites,
  onToggleFavorite,
  onOpenApp,
  darkMode,
}: ApplicationsModalProps) {
  const [query, setQuery] = useState('');
  const [selectedApp, setSelectedApp] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);

  // Focus search on open
  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedApp(null);
      setTimeout(() => searchRef.current?.focus(), 100);
    }
  }, [open]);

  // Escape to close
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  // Filter apps
  const filteredApps = useMemo(() => {
    if (!query.trim()) return apps;
    const q = query.toLowerCase();
    return apps.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q)
    );
  }, [apps, query]);

  // Group by category
  const grouped = useMemo(() => {
    const map: Record<string, AppDefinition[]> = {};
    for (const app of filteredApps) {
      if (!map[app.category]) map[app.category] = [];
      map[app.category].push(app);
    }
    // Sort by CATEGORY_ORDER, then alphabetically for unknown categories
    const ordered = Object.entries(map).sort(([a], [b]) => {
      const ia = CATEGORY_ORDER.indexOf(a);
      const ib = CATEGORY_ORDER.indexOf(b);
      if (ia === -1 && ib === -1) return a.localeCompare(b);
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
    return ordered;
  }, [filteredApps]);

  const selectedAppData = selectedApp ? apps.find((a) => a.id === selectedApp) : null;

  if (!open) return null;

  return (
    <div
      ref={backdropRef}
      className={`apps-modal-backdrop ${darkMode ? 'dark' : 'light'}`}
      onClick={(e) => {
        if (e.target === backdropRef.current) onClose();
      }}
    >
      <div className="apps-modal-container">
        {/* Header */}
        <div className="apps-modal-header">
          <div className="apps-modal-search-wrapper">
            <Search size={16} className="apps-modal-search-icon" />
            <input
              ref={searchRef}
              type="text"
              className="apps-modal-search"
              placeholder="Search for applications..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="apps-modal-header-actions">
            <button className="apps-modal-close" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="apps-modal-body">
          {/* Left: App list */}
          <div className="apps-modal-list">
            {/* Count */}
            <div className="apps-modal-count">
              All apps <span className="apps-modal-count-badge">{filteredApps.length}</span>
            </div>

            {grouped.length === 0 && (
              <div className="apps-modal-empty">
                <Search size={20} />
                <span>No applications found</span>
              </div>
            )}

            {grouped.map(([category, categoryApps]) => (
              <div key={category} className="apps-modal-category">
                <div className="apps-modal-category-title">{category}</div>
                {categoryApps.map((app) => {
                  const isFav = favorites.includes(app.id);
                  const isSelected = selectedApp === app.id;
                  return (
                    <div
                      key={app.id}
                      className={`apps-modal-app-row ${isSelected ? 'selected' : ''}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedApp(app.id)}
                      onDoubleClick={() => {
                        onOpenApp(app);
                        onClose();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { onOpenApp(app); onClose(); }
                      }}
                    >
                      <div
                        className="apps-modal-app-icon"
                        style={{ color: app.color }}
                      >
                        {app.icon}
                      </div>
                      <div className="apps-modal-app-info">
                        <div className="apps-modal-app-name">{app.name}</div>
                        <div className="apps-modal-app-desc">{app.description}</div>
                      </div>
                      <button
                        className={`apps-modal-star ${isFav ? 'active' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(app.id);
                        }}
                        title={isFav ? 'Remove from sidebar' : 'Pin to sidebar'}
                      >
                        <Star size={14} fill={isFav ? '#f59e0b' : 'none'} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Right: Detail pane */}
          <div className="apps-modal-detail">
            {selectedAppData ? (
              <div className="apps-modal-detail-content">
                <div
                  className="apps-modal-detail-icon"
                  style={{ color: selectedAppData.color, background: `${selectedAppData.color}15` }}
                >
                  {selectedAppData.icon}
                </div>
                <div className="apps-modal-detail-name">{selectedAppData.name}</div>
                <div className="apps-modal-detail-category">{selectedAppData.category}</div>
                <div className="apps-modal-detail-desc">{selectedAppData.description}</div>
                <button
                  className="apps-modal-detail-open"
                  style={{ background: selectedAppData.color }}
                  onClick={() => {
                    onOpenApp(selectedAppData);
                    onClose();
                  }}
                >
                  Open {selectedAppData.name}
                </button>
              </div>
            ) : (
              <div className="apps-modal-detail-empty">
                <div className="apps-modal-detail-empty-icon">
                  <svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="1">
                    <rect x="4" y="4" width="12" height="12" rx="3" opacity="0.3" />
                    <rect x="24" y="4" width="12" height="12" rx="3" opacity="0.3" />
                    <rect x="4" y="24" width="12" height="12" rx="3" opacity="0.3" />
                    <rect x="24" y="24" width="12" height="12" rx="3" opacity="0.3" />
                  </svg>
                </div>
                <span>Click on an application to see details</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
