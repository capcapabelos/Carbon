// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objectnode/ReviewProposalsStep.tsx
// ═══════════════════════════════════════════════════════════════════
// Step 4: Review AI-detected object types before saving.
// Shows each proposed object type as a card with expandable properties,
// link previews, and enable/disable toggles.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback } from 'react';
import styles from '../modelmanager.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface ProposedProperty {
  columnName: string;
  displayName: string;
  dataType: string;
  rawType: string;
  role: 'primary' | 'title' | 'both' | null;
  enabled: boolean;
  searchable: boolean;
}

export interface ProposedAction {
  type: 'create' | 'modify' | 'delete';
  enabled: boolean;
}

export interface ProposedObjectType {
  tempId: string;
  name: string;
  pluralName: string;
  description: string;
  color: string;
  datasetId: string;
  datasetName: string;
  sourceService: string;
  sourceId: string;
  primaryKeyColumn: string;
  titleColumn: string;
  properties: ProposedProperty[];
  actions: ProposedAction[];
  // UI state
  accepted: boolean;
}

export interface ProposedLink {
  name: string;
  displayName: string;
  description: string;
  sourceTypeName: string;
  targetTypeName: string;
  cardinality: string;
  foreignKeyColumn: string;
  accepted: boolean;
}

interface ReviewProposalsStepProps {
  proposals: ProposedObjectType[];
  linkProposals: ProposedLink[];
  onProposalsChange: (proposals: ProposedObjectType[]) => void;
  onLinksChange: (links: ProposedLink[]) => void;
}

// ============================================================================
// CARDINALITY LABELS
// ============================================================================

const CARDINALITY_LABELS: Record<string, string> = {
  one_to_one: '1 : 1',
  one_to_many: '1 : N',
  many_to_one: 'N : 1',
  many_to_many: 'N : N',
};

// ============================================================================
// COMPONENT
// ============================================================================

export default function ReviewProposalsStep({
  proposals, linkProposals, onProposalsChange, onLinksChange,
}: ReviewProposalsStepProps) {
  const [expandedId, setExpandedId] = useState<string | null>(
    proposals.length > 0 ? proposals[0].tempId : null
  );

  const acceptedCount = proposals.filter(p => p.accepted).length;
  const acceptedLinks = linkProposals.filter(l => l.accepted).length;

  const toggleAccept = useCallback((tempId: string) => {
    onProposalsChange(proposals.map(p =>
      p.tempId === tempId ? { ...p, accepted: !p.accepted } : p
    ));
  }, [proposals, onProposalsChange]);

  const toggleAllAccept = useCallback((accept: boolean) => {
    onProposalsChange(proposals.map(p => ({ ...p, accepted: accept })));
  }, [proposals, onProposalsChange]);

  const toggleProperty = useCallback((tempId: string, colName: string) => {
    onProposalsChange(proposals.map(p => {
      if (p.tempId !== tempId) return p;
      return {
        ...p,
        properties: p.properties.map(prop =>
          prop.columnName === colName ? { ...prop, enabled: !prop.enabled } : prop
        ),
      };
    }));
  }, [proposals, onProposalsChange]);

  const toggleLink = useCallback((idx: number) => {
    onLinksChange(linkProposals.map((l, i) =>
      i === idx ? { ...l, accepted: !l.accepted } : l
    ));
  }, [linkProposals, onLinksChange]);

  const updateName = useCallback((tempId: string, name: string) => {
    onProposalsChange(proposals.map(p =>
      p.tempId === tempId ? { ...p, name, pluralName: name + 's' } : p
    ));
  }, [proposals, onProposalsChange]);

  const updateDescription = useCallback((tempId: string, description: string) => {
    onProposalsChange(proposals.map(p =>
      p.tempId === tempId ? { ...p, description } : p
    ));
  }, [proposals, onProposalsChange]);

  return (
    <>
      <div className={styles.wizStepLabel}>STEP 4</div>
      <h2 className={styles.wizStepTitle}>Review detected objects</h2>
      <p className={styles.wizStepDesc}>
        The AI found {proposals.length} object type{proposals.length !== 1 ? 's' : ''} 
        {linkProposals.length > 0 && ` and ${linkProposals.length} relationship${linkProposals.length !== 1 ? 's' : ''}`}. 
        Review, adjust, and select which ones to create.
      </p>

      {/* Summary bar */}
      <div className={styles.reviewSummary}>
        <span className={styles.reviewSummaryCount}>
          {acceptedCount} of {proposals.length} selected
        </span>
        <div className={styles.reviewSummaryActions}>
          <button
            className={styles.reviewSummaryBtn}
            onClick={() => toggleAllAccept(true)}
            disabled={acceptedCount === proposals.length}
          >
            Select all
          </button>
          <button
            className={styles.reviewSummaryBtn}
            onClick={() => toggleAllAccept(false)}
            disabled={acceptedCount === 0}
          >
            Deselect all
          </button>
        </div>
      </div>

      {/* Object type cards */}
      <div className={styles.reviewCards}>
        {proposals.map(proposal => {
          const isExpanded = expandedId === proposal.tempId;
          const enabledProps = proposal.properties.filter(p => p.enabled);
          const primaryProp = proposal.properties.find(p => p.role === 'primary' || p.role === 'both');
          const titleProp = proposal.properties.find(p => p.role === 'title' || p.role === 'both');

          return (
            <div
              key={proposal.tempId}
              className={`${styles.reviewCard} ${proposal.accepted ? styles.reviewCardAccepted : styles.reviewCardRejected}`}
            >
              {/* Card header */}
              <div className={styles.reviewCardHeader}>
                <button
                  className={`${styles.reviewCheckbox} ${proposal.accepted ? styles.reviewCheckboxChecked : ''}`}
                  onClick={() => toggleAccept(proposal.tempId)}
                >
                  {proposal.accepted && (
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  )}
                </button>

                <div
                  className={styles.reviewCardIconCube}
                  style={{ background: `${proposal.color}14`, border: `1px solid ${proposal.color}30` }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={proposal.color} strokeWidth="1.6" strokeLinecap="round">
                    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                    <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
                  </svg>
                </div>

                <div className={styles.reviewCardInfo}>
                  <input
                    className={styles.reviewCardNameInput}
                    value={proposal.name}
                    onChange={e => updateName(proposal.tempId, e.target.value)}
                    spellCheck={false}
                  />
                  <span className={styles.reviewCardMeta}>
                    {enabledProps.length} properties · {proposal.datasetName} · {proposal.sourceService}
                  </span>
                </div>

                <button
                  className={styles.reviewCardExpand}
                  onClick={() => setExpandedId(isExpanded ? null : proposal.tempId)}
                >
                  <svg
                    width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                    style={{ transform: isExpanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}
                  >
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>
              </div>

              {/* Description (always visible) */}
              {proposal.description && (
                <div className={styles.reviewCardDesc}>
                  <input
                    className={styles.reviewCardDescInput}
                    value={proposal.description}
                    onChange={e => updateDescription(proposal.tempId, e.target.value)}
                    placeholder="Description…"
                    spellCheck={false}
                  />
                </div>
              )}

              {/* Key columns badge */}
              <div className={styles.reviewCardKeys}>
                {primaryProp && (
                  <span className={styles.reviewKeyBadge} data-role="primary">
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                      <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zM15 9l-3.42 3.42" />
                    </svg>
                    PK: {primaryProp.columnName}
                  </span>
                )}
                {titleProp && (
                  <span className={styles.reviewKeyBadge} data-role="title">
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                      <path d="M4 7V4h16v3" /><line x1="12" y1="4" x2="12" y2="20" /><line x1="8" y1="20" x2="16" y2="20" />
                    </svg>
                    Title: {titleProp.columnName}
                  </span>
                )}
              </div>

              {/* Expanded: properties table */}
              {isExpanded && (
                <div className={styles.reviewPropsTable}>
                  <div className={styles.reviewPropsHeader}>
                    <span className={styles.reviewPropsHeaderCell} style={{ width: 32 }} />
                    <span className={styles.reviewPropsHeaderCell} style={{ flex: 1 }}>Column</span>
                    <span className={styles.reviewPropsHeaderCell} style={{ flex: 1 }}>Display name</span>
                    <span className={styles.reviewPropsHeaderCell} style={{ width: 80 }}>Type</span>
                    <span className={styles.reviewPropsHeaderCell} style={{ width: 60 }}>Role</span>
                  </div>
                  {proposal.properties.map(prop => (
                    <div
                      key={prop.columnName}
                      className={`${styles.reviewPropsRow} ${!prop.enabled ? styles.reviewPropsRowDisabled : ''}`}
                    >
                      <span className={styles.reviewPropsCell} style={{ width: 32 }}>
                        <button
                          className={`${styles.reviewMiniCheck} ${prop.enabled ? styles.reviewMiniCheckOn : ''}`}
                          onClick={() => toggleProperty(proposal.tempId, prop.columnName)}
                        >
                          {prop.enabled && (
                            <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          )}
                        </button>
                      </span>
                      <span className={styles.reviewPropsCell} style={{ flex: 1 }}>
                        <code className={styles.reviewColName}>{prop.columnName}</code>
                      </span>
                      <span className={styles.reviewPropsCell} style={{ flex: 1 }}>{prop.displayName}</span>
                      <span className={styles.reviewPropsCell} style={{ width: 80 }}>
                        <span className={styles.reviewTypeBadge}>{prop.dataType}</span>
                      </span>
                      <span className={styles.reviewPropsCell} style={{ width: 60 }}>
                        {(prop.role === 'primary' || prop.role === 'both') && (
                          <span className={styles.reviewRoleBadge} data-role="primary">PK</span>
                        )}
                        {(prop.role === 'title' || prop.role === 'both') && (
                          <span className={styles.reviewRoleBadge} data-role="title">Title</span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Link types section */}
      {linkProposals.length > 0 && (
        <>
          <div className={styles.reviewLinksHeader}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
            <span>Detected relationships ({acceptedLinks}/{linkProposals.length})</span>
          </div>
          <div className={styles.reviewLinks}>
            {linkProposals.map((link, idx) => (
              <div
                key={idx}
                className={`${styles.reviewLinkRow} ${link.accepted ? '' : styles.reviewLinkRowDisabled}`}
              >
                <button
                  className={`${styles.reviewMiniCheck} ${link.accepted ? styles.reviewMiniCheckOn : ''}`}
                  onClick={() => toggleLink(idx)}
                >
                  {link.accepted && (
                    <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  )}
                </button>
                <span className={styles.reviewLinkSource}>{link.sourceTypeName}</span>
                <span className={styles.reviewLinkArrow}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                    <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
                  </svg>
                </span>
                <span className={styles.reviewLinkVerb}>{link.name}</span>
                <span className={styles.reviewLinkArrow}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                    <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
                  </svg>
                </span>
                <span className={styles.reviewLinkTarget}>{link.targetTypeName}</span>
                <span className={styles.reviewLinkCardinality}>
                  {CARDINALITY_LABELS[link.cardinality] || link.cardinality}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
