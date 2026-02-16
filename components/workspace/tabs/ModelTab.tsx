// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/ModelTab.tsx — v1.0
// ═══════════════════════════════════════════════════════════════════
// Model Manager tab — manage ontology models, schemas, versions
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import {
  Cuboid, Plus, Search, ChevronRight, MoreHorizontal,
  GitBranch, Clock, CheckCircle2, AlertCircle, Layers,
  ArrowUpRight, Copy, Trash2, Edit3, Eye, Download,
  Activity, Tag,
} from 'lucide-react';

const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';

interface Model {
  id: string;
  name: string;
  version: string;
  status: 'active' | 'draft' | 'archived';
  entities: number;
  relationships: number;
  lastModified: string;
  color: string;
  description: string;
}

const MOCK_MODELS: Model[] = [
  {
    id: '1', name: 'Core Business Model', version: 'v2.4',
    status: 'active', entities: 24, relationships: 67,
    lastModified: '2h ago', color: '#06B6D4',
    description: 'Primary ontology model for business entities and relationships',
  },
  {
    id: '2', name: 'Supply Chain Schema', version: 'v1.8',
    status: 'active', entities: 15, relationships: 42,
    lastModified: '1d ago', color: '#22c55e',
    description: 'Supplier, logistics, and inventory tracking model',
  },
  {
    id: '3', name: 'Customer 360', version: 'v3.1',
    status: 'draft', entities: 31, relationships: 89,
    lastModified: '3h ago', color: '#BF5AF2',
    description: 'Unified customer profile with interaction history',
  },
  {
    id: '4', name: 'Financial Instruments', version: 'v1.2',
    status: 'archived', entities: 9, relationships: 18,
    lastModified: '2w ago', color: '#f59e0b',
    description: 'Deprecated financial asset classification schema',
  },
];

const STATUS_CONFIG: Record<string, { color: string; icon: any; label: string }> = {
  active: { color: '#22c55e', icon: CheckCircle2, label: 'Active' },
  draft: { color: '#f59e0b', icon: Edit3, label: 'Draft' },
  archived: { color: '#8E8E93', icon: Clock, label: 'Archived' },
};

export default function ModelTab() {
  const { darkMode } = useDarkMode();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'active' | 'draft' | 'archived'>('all');
  const [hovered, setHovered] = useState<string | null>(null);

  const filtered = MOCK_MODELS.filter(m => {
    if (filter !== 'all' && m.status !== filter) return false;
    if (query && !m.name.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  return (
    <div style={{
      height: '100%', display: 'flex', flexDirection: 'column',
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif',
    }}>
      {/* ── Header ── */}
      <div style={{
        padding: '20px 24px 0',
        flexShrink: 0,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{
              width: 36, height: 36, borderRadius: 10,
              background: 'linear-gradient(135deg, #FF6B6B22, #FF6B6B0a)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              border: '1px solid #FF6B6B28',
            }}>
              <Cuboid size={18} style={{ color: '#FF6B6B' }} />
            </div>
            <div>
              <h1 style={{
                fontSize: 18, fontWeight: 700, letterSpacing: '-0.03em',
                color: darkMode ? '#f0f0f0' : '#1d1d1f', margin: 0,
              }}>Model Manager</h1>
              <p style={{
                fontSize: 12, color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)',
                margin: '2px 0 0',
              }}>
                Manage ontology models, schemas, and versions
              </p>
            </div>
          </div>
          <button style={{
            display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px',
            borderRadius: 9, border: 'none', cursor: 'pointer',
            background: '#FF6B6B', color: '#fff',
            fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit',
            transition: `all 0.15s ${EASE}`,
          }}
            onMouseEnter={e => { e.currentTarget.style.background = '#ff5252'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
            onMouseLeave={e => { e.currentTarget.style.background = '#FF6B6B'; e.currentTarget.style.transform = 'translateY(0)'; }}
          >
            <Plus size={14} /> New Model
          </button>
        </div>

        {/* ── Toolbar: Search + Filters ── */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16,
        }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 6, flex: 1,
            padding: '7px 11px', borderRadius: 9,
            background: darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.025)',
            border: `1px solid ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'}`,
          }}>
            <Search size={14} style={{ color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.25)', flexShrink: 0 }} />
            <input value={query} onChange={e => setQuery(e.target.value)}
              placeholder="Search models…" spellCheck={false}
              style={{
                flex: 1, background: 'transparent', border: 'none', outline: 'none',
                fontSize: 13, color: darkMode ? '#ddd' : '#1d1d1f', fontFamily: 'inherit',
              }} />
          </div>

          {/* Status filters */}
          <div style={{ display: 'flex', gap: 3, background: darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)', borderRadius: 8, padding: 3 }}>
            {(['all', 'active', 'draft', 'archived'] as const).map(f => (
              <button key={f} onClick={() => setFilter(f)} style={{
                padding: '5px 11px', borderRadius: 6, border: 'none', cursor: 'pointer',
                fontSize: 11.5, fontWeight: 550, fontFamily: 'inherit',
                background: filter === f
                  ? darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'
                  : 'transparent',
                color: filter === f
                  ? (darkMode ? '#eee' : '#1d1d1f')
                  : (darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)'),
                transition: `all 0.12s ${EASE}`,
                textTransform: 'capitalize',
              }}>{f}</button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Model Cards ── */}
      <div style={{ flex: 1, overflow: 'auto', padding: '0 24px 24px' }}>
        <div style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
          gap: 14,
        }}>
          {filtered.map(model => {
            const status = STATUS_CONFIG[model.status];
            const StatusIcon = status.icon;
            const isH = hovered === model.id;

            return (
              <div key={model.id}
                onMouseEnter={() => setHovered(model.id)}
                onMouseLeave={() => setHovered(null)}
                style={{
                  padding: 20, borderRadius: 16, cursor: 'pointer',
                  background: isH
                    ? darkMode ? `linear-gradient(135deg, ${model.color}08, ${model.color}04)` : `linear-gradient(135deg, ${model.color}05, ${model.color}02)`
                    : darkMode ? 'rgba(255,255,255,0.018)' : 'rgba(255,255,255,0.5)',
                  border: `1px solid ${isH ? `${model.color}30` : (darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)')}`,
                  transition: `all 0.2s ${EASE}`,
                  transform: isH ? 'translateY(-2px)' : 'translateY(0)',
                  boxShadow: isH ? `0 8px 24px ${model.color}10` : 'none',
                }}>
                {/* Top row: icon + status */}
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 14 }}>
                  <div style={{
                    width: 40, height: 40, borderRadius: 11,
                    background: `linear-gradient(135deg, ${model.color}20, ${model.color}08)`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    border: `1px solid ${model.color}25`,
                  }}>
                    <Cuboid size={19} style={{ color: model.color }} />
                  </div>
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 5,
                    padding: '3px 8px', borderRadius: 6,
                    background: `${status.color}12`,
                    fontSize: 10.5, fontWeight: 600, color: status.color,
                  }}>
                    <StatusIcon size={11} />
                    {status.label}
                  </div>
                </div>

                {/* Name + version */}
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 7, marginBottom: 5 }}>
                  <h3 style={{
                    fontSize: 15, fontWeight: 650, letterSpacing: '-0.02em',
                    color: darkMode ? '#f0f0f0' : '#1d1d1f', margin: 0,
                  }}>{model.name}</h3>
                  <span style={{
                    fontSize: 11, fontWeight: 600, fontFamily: 'monospace',
                    color: model.color, opacity: 0.7,
                  }}>{model.version}</span>
                </div>

                <p style={{
                  fontSize: 12, fontWeight: 400, lineHeight: 1.4, margin: '0 0 14px',
                  color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.4)',
                }}>{model.description}</p>

                {/* Stats */}
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 14,
                  paddingTop: 12,
                  borderTop: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Layers size={12} style={{ color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.25)' }} />
                    <span style={{ fontSize: 11.5, fontWeight: 550, color: darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)' }}>
                      {model.entities} entities
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <GitBranch size={12} style={{ color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.25)' }} />
                    <span style={{ fontSize: 11.5, fontWeight: 550, color: darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)' }}>
                      {model.relationships} rels
                    </span>
                  </div>
                  <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Clock size={11} style={{ color: darkMode ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.18)' }} />
                    <span style={{ fontSize: 10.5, color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)' }}>
                      {model.lastModified}
                    </span>
                  </div>
                </div>

                {/* Action row on hover */}
                {isH && (
                  <div style={{
                    display: 'flex', gap: 4, marginTop: 12,
                    animation: `modelFadeIn 0.15s ${EASE}`,
                  }}>
                    {[
                      { icon: Eye, label: 'View' },
                      { icon: Edit3, label: 'Edit' },
                      { icon: Copy, label: 'Clone' },
                      { icon: Download, label: 'Export' },
                    ].map(a => (
                      <button key={a.label} title={a.label} onClick={e => e.stopPropagation()}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 4,
                          padding: '4px 8px', borderRadius: 6, border: 'none',
                          cursor: 'pointer', fontSize: 11, fontWeight: 500,
                          fontFamily: 'inherit',
                          background: darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)',
                          color: darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)',
                          transition: `all 0.1s ${EASE}`,
                        }}
                        onMouseEnter={e => { e.currentTarget.style.background = `${model.color}18`; e.currentTarget.style.color = model.color; }}
                        onMouseLeave={e => { e.currentTarget.style.background = darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)'; e.currentTarget.style.color = darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)'; }}
                      >
                        <a.icon size={12} />{a.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {/* Create new card */}
          <div style={{
            padding: 20, borderRadius: 16, cursor: 'pointer',
            display: 'flex', flexDirection: 'column', alignItems: 'center',
            justifyContent: 'center', gap: 10, minHeight: 180,
            background: 'transparent',
            border: `2px dashed ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)'}`,
            transition: `all 0.2s ${EASE}`,
            color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)',
          }}
            onMouseEnter={e => {
              e.currentTarget.style.borderColor = '#FF6B6B40';
              e.currentTarget.style.background = '#FF6B6B06';
              e.currentTarget.style.color = '#FF6B6B';
            }}
            onMouseLeave={e => {
              e.currentTarget.style.borderColor = darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)';
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)';
            }}
          >
            <Plus size={24} />
            <span style={{ fontSize: 13, fontWeight: 550 }}>Create New Model</span>
          </div>
        </div>
      </div>

      <style>{`@keyframes modelFadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }`}</style>
    </div>
  );
}