// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/linktypes/LinkTypesManager.tsx
// Orchestrator — switches between LinkTypesList and LinkTypeDetailView
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import LinkTypesList from './LinkTypesList';
import LinkTypeDetailView from './LinkTypeDetailView';
import CreateLinkTypeWizard from '../objecttype/CreateLinkTypeWizard';
import type { LinkTypeRecord } from './types';

interface Props {
  userId: string;
  onCountChange?: (count: number) => void;
  onSelectLinkType?: (lt: LinkTypeRecord) => void;
  initialLinkTypeId?: string | null;
}

export default function LinkTypesManager({ userId, onCountChange, onSelectLinkType, initialLinkTypeId }: Props) {
  const [linkTypes, setLinkTypes] = useState<LinkTypeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(initialLinkTypeId || null);
  const [showWizard, setShowWizard] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/model?userId=${userId}&scope=all_link_types`);
      if (!res.ok) return;
      const data = await res.json();
      const lt = data.linkTypes || [];
      setLinkTypes(lt);
      onCountChange?.(lt.length);
    } catch (err) {
      console.error('[LinkTypesManager] Load error:', err);
    } finally {
      setLoading(false);
    }
  }, [userId, onCountChange]);

  useEffect(() => { load(); }, [load]);

  // Deep-link: auto-select initialLinkTypeId once data loads
  const deepConsumed = useRef(false);
  useEffect(() => {
    if (deepConsumed.current || !initialLinkTypeId || linkTypes.length === 0) return;
    const lt = linkTypes.find(l => l.id === initialLinkTypeId);
    if (lt) {
      deepConsumed.current = true;
      if (onSelectLinkType) onSelectLinkType(lt);
      else setSelectedId(lt.id);
    }
  }, [linkTypes, initialLinkTypeId, onSelectLinkType]);

  const selected = useMemo(() => linkTypes.find(lt => lt.id === selectedId) || null, [linkTypes, selectedId]);

  const handleCreated = useCallback(() => {
    setShowWizard(false);
    load();
  }, [load]);

  // ── Detail view (handled by parent when callback provided) ──
  if (selected && !onSelectLinkType) {
    return (
      <LinkTypeDetailView
        linkType={selected}
        userId={userId}
        onBack={() => setSelectedId(null)}
      />
    );
  }

  // ── List view ──
  return (
    <>
      <LinkTypesList
        linkTypes={linkTypes}
        loading={loading}
        onSelect={(id) => {
          if (onSelectLinkType) {
            const lt = linkTypes.find(l => l.id === id);
            if (lt) onSelectLinkType(lt);
          } else {
            setSelectedId(id);
          }
        }}
        onNew={() => setShowWizard(true)}
      />
      {showWizard && (
        <CreateLinkTypeWizard
          sourceObjectType={{ id: '', name: '', color: '#2d72d2', icon: 'cube' }}
          userId={userId}
          onClose={() => setShowWizard(false)}
          onCreated={handleCreated}
        />
      )}
    </>
  );
}
