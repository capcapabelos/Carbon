// ═══════════════════════════════════════════════════════════════════
// ReviewChangesModal.tsx — Review pending changes before saving
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './modelmanager.module.css';
import { renderIconByName } from './objecttype/IconColorPicker';

// ── Types ──

export interface PendingChange {
  id: string;
  entityType: 'object_type' | 'link_type' | 'property';
  entityName: string;
  entityIcon?: string;
  entityColor?: string;
  status: 'created' | 'modified' | 'deleted';
  editCount: number;
  sections: ChangeSection[];
  warnings: string[];
  errors: string[];
}

export interface ChangeSection {
  title: string; // e.g. "CONFIGURATION", "PROPERTIES", "GENERAL INFORMATION"
  fields: ChangeField[];
}

export interface ChangeField {
  label: string;
  oldValue?: string;
  newValue: string;
  type?: 'badge' | 'text'; // badge = colored chip, text = plain
}

interface Props {
  changes: PendingChange[];
  onClose: () => void;
  onDiscard: () => void;
  onSave: () => void;
  saving?: boolean;
}

type TabId = 'all' | 'warnings' | 'errors' | 'migrations' | 'conflicts';

export default function ReviewChangesModal({ changes, onClose, onDiscard, onSave, saving }: Props) {
  const [activeTab, setActiveTab] = useState<TabId>('all');
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set(changes.map(c => c.id)));
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());

  const totalEdits = changes.reduce((sum, c) => sum + c.editCount, 0);
  const totalWarnings = changes.reduce((sum, c) => sum + c.warnings.length, 0);
  const totalErrors = changes.reduce((sum, c) => sum + c.errors.length, 0);

  const toggleCard = (id: string) => {
    setExpandedCards(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleSection = (key: string) => {
    setExpandedSections(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  // Filter changes by active tab
  const filtered = activeTab === 'all' ? changes
    : activeTab === 'warnings' ? changes.filter(c => c.warnings.length > 0)
    : activeTab === 'errors' ? changes.filter(c => c.errors.length > 0)
    : [];

  const tabs: { id: TabId; label: string; count?: number; icon?: string; color?: string; disabled?: boolean }[] = [
    { id: 'all', label: 'All changes', count: totalEdits },
    { id: 'warnings', label: 'Warnings', count: totalWarnings, icon: 'warning-sign', color: '#C87619' },
    { id: 'errors', label: 'Errors', count: totalErrors, icon: 'error', color: '#CD4246' },
    { id: 'migrations', label: 'Migrations', disabled: true },
    { id: 'conflicts', label: 'Conflicts', disabled: true },
  ];

  const statusLabel = (s: string) => {
    switch (s) {
      case 'created': return 'Created';
      case 'modified': return 'Modified';
      case 'deleted': return 'Deleted';
      default: return s;
    }
  };

  const statusColor = (s: string) => {
    switch (s) {
      case 'created': return '#2D8659';
      case 'modified': return '#2d72d2';
      case 'deleted': return '#CD4246';
      default: return '#8b949e';
    }
  };

  return createPortal(
    <div className={styles.rcOverlay}>
      <div className={styles.rcModal}>
        {/* Header */}
        <div className={styles.rcHeader}>
          <span className={styles.rcHeaderTitle}>Review changes</span>
          <button className={styles.rcClose} onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Tabs */}
        <div className={styles.rcTabs}>
          {tabs.map(t => (
            <button
              key={t.id}
              className={`${styles.rcTab} ${activeTab === t.id ? styles.rcTabActive : ''} ${t.disabled ? styles.rcTabDisabled : ''}`}
              onClick={() => !t.disabled && setActiveTab(t.id)}
              disabled={t.disabled}
            >
              {t.icon && renderIconByName(t.icon, 13, t.color || '#8b949e')}
              {t.id === 'migrations' && (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#8b949e" strokeWidth="2" strokeLinecap="round">
                  <polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 014-4h14" />
                  <polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 01-4 4H3" />
                </svg>
              )}
              {t.id === 'conflicts' && renderIconByName('grid-view', 13, '#8b949e')}
              <span>{t.label}</span>
              {t.count !== undefined && (
                <span className={styles.rcTabCount}>{t.count}</span>
              )}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className={styles.rcBody}>
          {filtered.length === 0 ? (
            <div className={styles.rcEmpty}>
              {activeTab === 'warnings' ? 'No warnings.' : activeTab === 'errors' ? 'No errors.' : 'No changes.'}
            </div>
          ) : (
            filtered.map(change => (
              <div key={change.id} className={styles.rcCard}>
                {/* Card header */}
                <div className={styles.rcCardHeader} onClick={() => toggleCard(change.id)}>
                  <div className={styles.rcCardHeaderLeft}>
                    {renderIconByName(change.entityIcon || 'cube', 16, change.entityColor || '#2d72d2')}
                    <span className={styles.rcCardName}>{change.entityName}</span>
                  </div>
                  <div className={styles.rcCardHeaderRight}>
                    <span className={styles.rcCardStatus} style={{ color: statusColor(change.status) }}>
                      {statusLabel(change.status)}
                    </span>
                    {change.editCount > 0 && (
                      <span className={styles.rcCardEdits}>{change.editCount} edit{change.editCount !== 1 ? 's' : ''}</span>
                    )}
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="2" strokeLinecap="round"
                      style={{ transform: expandedCards.has(change.id) ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}>
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </div>
                </div>

                {/* Card body (expanded) */}
                {expandedCards.has(change.id) && (
                  <div className={styles.rcCardBody}>
                    {/* Warnings */}
                    {change.warnings.map((w, i) => (
                      <div key={`w${i}`} className={styles.rcWarningRow}>
                        {renderIconByName('warning-sign', 12, '#C87619')}
                        <span>{w}</span>
                      </div>
                    ))}
                    {/* Errors */}
                    {change.errors.map((e, i) => (
                      <div key={`e${i}`} className={styles.rcErrorRow}>
                        {renderIconByName('error', 12, '#CD4246')}
                        <span>{e}</span>
                      </div>
                    ))}

                    {/* Sections */}
                    {change.sections.map((sec, si) => {
                      const secKey = `${change.id}-${si}`;
                      const isExpanded = expandedSections.has(secKey) || expandedSections.size === 0;
                      return (
                        <div key={si} className={styles.rcSection}>
                          <button
                            className={styles.rcSectionHeader}
                            onClick={() => toggleSection(secKey)}
                          >
                            <span className={styles.rcSectionTitle}>{sec.title}</span>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="2" strokeLinecap="round"
                              style={{ transform: isExpanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}>
                              <polyline points="6 9 12 15 18 9" />
                            </svg>
                          </button>
                          {isExpanded && (
                            <div className={styles.rcSectionBody}>
                              {sec.fields.map((f, fi) => (
                                <div key={fi} className={styles.rcFieldRow}>
                                  <span className={styles.rcFieldLabel}>{f.label}</span>
                                  {f.type === 'badge' ? (
                                    <span className={styles.rcFieldBadge}>{f.newValue}</span>
                                  ) : (
                                    <span className={styles.rcFieldValue}>{f.newValue}</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className={styles.rcFooter}>
          <button className={styles.rcDiscardBtn} onClick={onDiscard}>Discard</button>
          <div className={styles.rcFooterRight}>
            <button
              className={styles.rcSaveBtn}
              onClick={onSave}
              disabled={saving || totalErrors > 0}
            >
              {saving ? 'Saving...' : 'Save to ontology'}
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
