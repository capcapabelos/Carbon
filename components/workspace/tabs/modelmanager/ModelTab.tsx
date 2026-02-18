// ═══════════════════════════════════════════════════════════════════
// ModelTab.tsx — v4.0
// DIFF from v3: Adds ObjectTypeView drill-down navigation.
// When a user clicks an object type card, the entire main area
// is replaced with ObjectTypeView. "Back" returns to the grid.
// ═══════════════════════════════════════════════════════════════════
//
// CHANGES FROM v3 (apply as patches or replace full file):
//
// 1. NEW IMPORT — add at top imports:
//
//    import { ObjectTypeView } from './objecttype';
//
// 2. NEW STATE — add after showNewObjectModal state:
//
//    const [selectedObjectTypeId, setSelectedObjectTypeId] = useState<string | null>(null);
//
// 3. ADD onClick TO OBJECT CARDS — the card div that starts with:
//       <div key={obj.id} className={...} onMouseEnter={...} onMouseLeave={...}>
//    Add this handler:
//       onClick={() => setSelectedObjectTypeId(obj.id)}
//       style={{ cursor: 'pointer' }}
//
// 4. WRAP MAIN CONTENT — replace the <div className={styles.main}> block.
//    When selectedObjectTypeId is set, render ObjectTypeView instead.
//    See the full replacement block below.
//
// ═══════════════════════════════════════════════════════════════════

// Full replacement for the {/* ── Main ── */} section:
// Replace everything from <div className={styles.main}> to its closing </div>
// with the block below:

/*
──────────────────────────────────────────────────────────
REPLACE THIS SECTION IN ModelTab.tsx v3:
──────────────────────────────────────────────────────────
*/

// --- START PATCH ---

// [1] Add import at the top of the file, after the other imports:
// import { ObjectTypeView } from './objecttype';

// [2] Add state in the component, after showNewObjectModal:
// const [selectedObjectTypeId, setSelectedObjectTypeId] = useState<string | null>(null);

// [3] Replace the entire <div className={styles.main}> ... </div> block with:

/*

      {selectedObjectTypeId ? (
        <div className={styles.main} style={{ padding: 0 }}>
          <ObjectTypeView
            objectTypeId={selectedObjectTypeId}
            userId={userId}
            onBack={() => setSelectedObjectTypeId(null)}
          />
        </div>
      ) : (
        <div className={styles.main}>
          {-- existing topBar + mainContent unchanged --}
        </div>
      )}

*/

// [4] Add onClick to the object card div (around line 340 in v3):
// Find:    <div key={obj.id} className={`${styles.objectCard} ...`}
//          onMouseEnter={...} onMouseLeave={...}>
// Add:     onClick={() => setSelectedObjectTypeId(obj.id)}

// --- END PATCH ---

// ═══════════════════════════════════════════════════════════════════
// FULL REPLACEMENT FILE BELOW (for convenience if you prefer to
// replace the whole ModelTab.tsx rather than patching)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useUser } from '@clerk/nextjs';
import styles from './modelmanager.module.css';
import { CreateObjectWizard, type ObjectTypeConfig } from './newobject';
import AutoDetectWizard from './objectnode/AutoDetectWizard';
import NewObjectModal from './NewObjectModal';
import { ObjectTypeView } from './objecttype';

// ============================================================================
// LOCAL TYPES
// ============================================================================

interface ObjectTypeRecord {
  id: string;
  name: string;
  pluralName: string;
  description: string;
  color: string;
  sourceService: string;
  sourceName: string;
  datasetName: string;
  datasetId: string;
  propertyCount: number;
  linkCount: number;
  status: 'active' | 'draft' | 'archived';
  createdAt: string;
}

// ============================================================================
// SIDEBAR NAVIGATION CONFIG
// ============================================================================

type SidebarSection = 'discover' | 'history'
  | 'object_types' | 'properties' | 'shared_properties'
  | 'link_types' | 'action_types' | 'groups' | 'interfaces'
  | 'value_types' | 'functions'
  | 'health_issues' | 'cleanup' | 'configuration';

interface NavItem {
  id: SidebarSection;
  label: string;
  icon: React.ReactNode;
  section?: string;
  showCount?: boolean;
}

const icons = {
  discover: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="10" />
      <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88" />
    </svg>
  ),
  history: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" />
    </svg>
  ),
  objectTypes: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  ),
  properties: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" />
      <line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
    </svg>
  ),
  sharedProperties: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" /><line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
    </svg>
  ),
  linkTypes: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  ),
  actionTypes: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </svg>
  ),
  groups: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" />
      <rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" />
    </svg>
  ),
  interfaces: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="2" y="7" width="20" height="14" rx="2" ry="2" /><path d="M16 7V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v3" />
    </svg>
  ),
  valueTypes: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="10" /><path d="M8 12h8M12 8v8" />
    </svg>
  ),
  functions: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3" />
      <path d="M6 21a3 3 0 0 0 3-3V6a3 3 0 0 0-3-3" />
      <line x1="6" y1="12" x2="18" y2="12" />
    </svg>
  ),
  healthIssues: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
    </svg>
  ),
  cleanup: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
      <line x1="2" y1="22" x2="22" y2="22" />
    </svg>
  ),
  configuration: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  ),
};

const NAV_ITEMS: NavItem[] = [
  { id: 'discover', label: 'Discover', icon: icons.discover },
  { id: 'history', label: 'History', icon: icons.history },
  { id: 'object_types', label: 'Object types', icon: icons.objectTypes, section: 'Resources', showCount: true },
  { id: 'properties', label: 'Properties', icon: icons.properties, section: 'Resources', showCount: true },
  { id: 'shared_properties', label: 'Shared properties', icon: icons.sharedProperties, section: 'Resources', showCount: true },
  { id: 'link_types', label: 'Link types', icon: icons.linkTypes, section: 'Resources', showCount: true },
  { id: 'action_types', label: 'Action types', icon: icons.actionTypes, section: 'Resources', showCount: true },
  { id: 'groups', label: 'Groups', icon: icons.groups, section: 'Resources', showCount: true },
  { id: 'interfaces', label: 'Interfaces', icon: icons.interfaces, section: 'Resources', showCount: true },
  { id: 'value_types', label: 'Value types', icon: icons.valueTypes, showCount: true },
  { id: 'functions', label: 'Functions', icon: icons.functions, showCount: true },
  { id: 'health_issues', label: 'Health issues', icon: icons.healthIssues },
  { id: 'cleanup', label: 'Cleanup', icon: icons.cleanup },
  { id: 'configuration', label: 'Model configuration', icon: icons.configuration },
];

const EMPTY_STATES: Record<SidebarSection, { icon: React.ReactNode; title: string; desc: string; action?: string }> = {
  discover: { icon: icons.objectTypes, title: 'Your model has no object types', desc: 'A model creates a complete picture of your organization by mapping datasets to object types, properties, link types, and action types.' },
  history: { icon: icons.history, title: 'No recent activity', desc: 'Changes to your model schema will appear here in chronological order.' },
  object_types: { icon: icons.objectTypes, title: 'Your model has no object types', desc: "A model creates a complete picture of an organization's world by mapping datasets and models to object types, properties, link types, and action types." },
  properties: { icon: icons.properties, title: 'No properties defined', desc: 'Properties describe the attributes of object types. Create an object type first, then define its properties.', action: 'Create a property' },
  shared_properties: { icon: icons.sharedProperties, title: 'No shared properties', desc: 'Shared properties are reusable property definitions that can be applied across multiple object types.', action: 'Create shared property' },
  link_types: { icon: icons.linkTypes, title: 'No link types defined', desc: 'Link types define relationships between object types. For example, "Customer → places → Order".', action: 'Create a link type' },
  action_types: { icon: icons.actionTypes, title: 'No action types defined', desc: 'Action types define operations that can be performed on objects, such as "Approve order" or "Send notification".', action: 'Create an action type' },
  groups: { icon: icons.groups, title: 'No groups defined', desc: 'Groups help organize object types into logical categories for easier navigation.', action: 'Create a group' },
  interfaces: { icon: icons.interfaces, title: 'No interfaces defined', desc: 'Interfaces define shared contracts that multiple object types can implement.', action: 'Create an interface' },
  value_types: { icon: icons.valueTypes, title: 'No value types defined', desc: 'Value types define custom data types beyond the built-in primitives (string, number, boolean, date).', action: 'Create a value type' },
  functions: { icon: icons.functions, title: 'No functions registered', desc: 'Functions provide computed values and transformations that can be used in properties and action types.', action: 'Register a function' },
  health_issues: { icon: icons.healthIssues, title: 'No health issues', desc: 'Your model has no detected issues. Health checks run automatically when schema changes are made.' },
  cleanup: { icon: icons.cleanup, title: 'Nothing to clean up', desc: 'Unused object types, orphan properties, and broken links will appear here for cleanup.' },
  configuration: { icon: icons.configuration, title: 'Model configuration', desc: 'Configure global settings for your model including naming conventions, versioning, and access policies.' },
};

function mapObjectType(ot: any): ObjectTypeRecord {
  return {
    id: ot.id,
    name: ot.name,
    pluralName: ot.plural_name || ot.pluralName || ot.name + 's',
    description: ot.description || '',
    color: ot.color || '#2d72d2',
    sourceService: ot.source_service || ot.sourceService || '',
    sourceName: ot.dataset_name || ot.datasetName || '',
    datasetName: ot.dataset_name || ot.datasetName || '',
    datasetId: ot.dataset_id || ot.datasetId || '',
    propertyCount: ot.property_count ?? ot.propertyCount ?? 0,
    linkCount: ot.link_count ?? ot.linkCount ?? 0,
    status: ot.status || 'active',
    createdAt: ot.created_at || ot.createdAt || new Date().toISOString(),
  };
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ModelTab() {
  const { user } = useUser();
  const userId = user?.id || '';

  const [activeSection, setActiveSection] = useState<SidebarSection>('discover');
  const [searchQuery, setSearchQuery] = useState('');
  const [showWizard, setShowWizard] = useState(false);
  const [showAutoDetect, setShowAutoDetect] = useState(false);
  const [showManualInfo, setShowManualInfo] = useState(false);
  const [showNewObjectModal, setShowNewObjectModal] = useState(false);

  // ── v4 NEW: ObjectTypeView drill-down ──
  const [selectedObjectTypeId, setSelectedObjectTypeId] = useState<string | null>(null);

  // ── Object types state ──
  const [objectTypes, setObjectTypes] = useState<ObjectTypeRecord[]>([]);
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const loadObjectTypes = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/model?userId=${userId}`);
      if (!res.ok) {
        console.error('[ModelTab] API returned', res.status);
        return;
      }
      const text = await res.text();
      // Guard against HTML error pages
      if (text.startsWith('<!') || text.startsWith('<html')) {
        console.error('[ModelTab] API returned HTML instead of JSON');
        return;
      }
      const data = JSON.parse(text);
      if (data.objectTypes) {
        setObjectTypes(data.objectTypes.map(mapObjectType));
      }
    } catch (err) {
      console.error('[ModelTab] Failed to load object types:', err);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => { loadObjectTypes(); }, [loadObjectTypes]);

  const counts = useMemo<Partial<Record<SidebarSection, number>>>(() => {
    const propCount = objectTypes.reduce((s, o) => s + (o.propertyCount || 0), 0);
    const linkCount = objectTypes.reduce((s, o) => s + (o.linkCount || 0), 0);
    return {
      object_types: objectTypes.length,
      properties: propCount,
      shared_properties: 0,
      link_types: linkCount,
      action_types: objectTypes.length * 3,
      groups: 0, interfaces: 0, value_types: 0, functions: 0,
    };
  }, [objectTypes]);

  const handleCreateComplete = useCallback(async (config: ObjectTypeConfig) => {
    try {
      const res = await fetch('/api/model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          name: config.metadata.name,
          pluralName: config.metadata.pluralName,
          description: config.metadata.description,
          color: config.metadata.iconColor,
          sourceId: config.source.sourceId,
          sourceService: config.source.sourceService,
          datasetId: config.source.datasetId,
          datasetName: config.source.datasetName,
          primaryKeyColumn: config.properties.find(p => p.role === 'primary')?.columnName || null,
          titleColumn: config.properties.find(p => p.role === 'title')?.columnName || null,
          properties: config.properties,
          actions: config.actions,
          saveLocation: config.saveLocation,
        }),
      });
      const data = await res.json();
      if (res.ok && data.objectType) {
        setObjectTypes(prev => [...prev, mapObjectType(data.objectType)]);
      } else {
        setObjectTypes(prev => [...prev, {
          id: `ot_${Date.now()}`, name: config.metadata.name, pluralName: config.metadata.pluralName,
          description: config.metadata.description, color: config.metadata.iconColor,
          sourceService: config.source.sourceService, sourceName: config.source.sourceName,
          datasetName: config.source.datasetName, datasetId: config.source.datasetId,
          propertyCount: config.properties.length, linkCount: 0, status: 'active', createdAt: new Date().toISOString(),
        }]);
      }
    } catch (err) {
      console.error('[ModelTab] Create error:', err);
    }
    setShowWizard(false);
    setActiveSection('discover');
  }, [userId]);

  const handleAutoDetectComplete = useCallback((configs: ObjectTypeConfig[]) => {
    loadObjectTypes();
    setShowAutoDetect(false);
    setActiveSection('discover');
  }, [loadObjectTypes]);

  const handleDeleteObjectType = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/model?userId=${userId}&id=${id}&resource=object_type`, { method: 'DELETE' });
      if (res.ok) setObjectTypes(prev => prev.filter(o => o.id !== id));
    } catch (err) {
      console.error('[ModelTab] Delete error:', err);
    }
  }, [userId]);

  const groupedNav = useMemo(() => {
    const groups: { label?: string; items: NavItem[] }[] = [];
    let currentGroup: { label?: string; items: NavItem[] } | null = null;
    for (const item of NAV_ITEMS) {
      if (item.section && (!currentGroup || currentGroup.label !== item.section)) {
        currentGroup = { label: item.section, items: [] };
        groups.push(currentGroup);
      } else if (!item.section) {
        if (currentGroup && currentGroup.label) {
          currentGroup = { items: [] };
          groups.push(currentGroup);
        } else if (!currentGroup) {
          currentGroup = { items: [] };
          groups.push(currentGroup);
        }
      }
      currentGroup!.items.push(item);
    }
    return groups;
  }, []);

  const emptyConfig = EMPTY_STATES[activeSection];

  const filteredObjects = useMemo(() => {
    if (!searchQuery) return objectTypes;
    const q = searchQuery.toLowerCase();
    return objectTypes.filter(o =>
      o.name.toLowerCase().includes(q) ||
      o.description?.toLowerCase().includes(q) ||
      o.sourceService?.toLowerCase().includes(q)
    );
  }, [objectTypes, searchQuery]);

  const hasObjectTypes = objectTypes.length > 0;
  const isDiscoverOrObjects = activeSection === 'discover' || activeSection === 'object_types';

  // ═══════════════════════════════════════════════════
  // v4: If an object type is selected, show ObjectTypeView
  // replacing the entire main area for a full-screen feel
  // ═══════════════════════════════════════════════════

  if (selectedObjectTypeId) {
    return (
      <div className={styles.container}>
        {/* Sidebar stays visible */}
        <div className={styles.sidebar}>
          <div className={styles.topBar}>
            <svg className={styles.topBarLogo} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
            </svg>
            <span className={styles.topBarTitle}>Model Manager</span>
          </div>
          {groupedNav.map((group, gi) => (
            <div key={gi} className={styles.sidebarSection}>
              {group.label && <div className={styles.sidebarSectionLabel}>{group.label}</div>}
              {group.items.map(item => (
                <button
                  key={item.id}
                  className={`${styles.sidebarItem} ${activeSection === item.id ? styles.sidebarItemActive : ''}`}
                  onClick={() => { setActiveSection(item.id); setSelectedObjectTypeId(null); }}
                >
                  <span className={styles.sidebarItemIcon}>{item.icon}</span>
                  <span className={styles.sidebarItemLabel}>{item.label}</span>
                  {item.showCount && (
                    <span className={styles.sidebarItemCount}>{counts[item.id] ?? 0}</span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>

        {/* Main area = ObjectTypeView */}
        <div className={styles.main} style={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
          <ObjectTypeView
            objectTypeId={selectedObjectTypeId}
            userId={userId}
            onBack={() => setSelectedObjectTypeId(null)}
          />
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════
  // Normal grid view (unchanged from v3, except card onClick)
  // ═══════════════════════════════════════════════════

  return (
    <div className={styles.container}>
      {/* ── Sidebar ── */}
      <div className={styles.sidebar}>
        <div className={styles.topBar}>
          <svg className={styles.topBarLogo} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
            <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
          </svg>
          <span className={styles.topBarTitle}>Model Manager</span>
        </div>
        {groupedNav.map((group, gi) => (
          <div key={gi} className={styles.sidebarSection}>
            {group.label && <div className={styles.sidebarSectionLabel}>{group.label}</div>}
            {group.items.map(item => (
              <button
                key={item.id}
                className={`${styles.sidebarItem} ${activeSection === item.id ? styles.sidebarItemActive : ''}`}
                onClick={() => setActiveSection(item.id)}
              >
                <span className={styles.sidebarItemIcon}>{item.icon}</span>
                <span className={styles.sidebarItemLabel}>{item.label}</span>
                {item.showCount && (
                  <span className={styles.sidebarItemCount}>{counts[item.id] ?? 0}</span>
                )}
              </button>
            ))}
          </div>
        ))}
      </div>

      {/* ── Main ── */}
      <div className={styles.main}>
        <div className={styles.topBar}>
          <div className={styles.topBarSearch}>
            <svg className={styles.topBarSearchIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              className={styles.topBarSearchInput}
              placeholder="Search resources…"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              spellCheck={false}
            />
            <span className={styles.topBarSearchKbd}>Ctrl + K</span>
          </div>
          <div className={styles.topBarSpacer} />
          <div className={styles.topBarActions}>
            <button className={styles.topBarNewBtn} onClick={() => setShowNewObjectModal(true)}>
              New ▾
            </button>
          </div>
        </div>

        <div className={styles.mainContent}>
          {isLoading && !hasObjectTypes && isDiscoverOrObjects && (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" style={{ animation: 'spin 1s linear infinite' }}>
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
              </div>
              <h3 className={styles.emptyTitle}>Loading model…</h3>
            </div>
          )}

          {!isLoading && isDiscoverOrObjects && hasObjectTypes ? (
            <div className={styles.discoverContent}>
              <div className={styles.discoverHeader}>
                <h3 className={styles.discoverTitle}>
                  {activeSection === 'discover' ? 'Your model' : 'Object types'}
                </h3>
                <span className={styles.discoverCount}>
                  {filteredObjects.length} object{filteredObjects.length !== 1 ? ' types' : ' type'}
                </span>
              </div>
              <div className={styles.discoverGrid}>
                {filteredObjects.map(obj => {
                  const isH = hoveredCard === obj.id;
                  return (
                    <div
                      key={obj.id}
                      className={`${styles.objectCard} ${isH ? styles.objectCardHover : ''}`}
                      onMouseEnter={() => setHoveredCard(obj.id)}
                      onMouseLeave={() => setHoveredCard(null)}
                      onClick={() => setSelectedObjectTypeId(obj.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      <div className={styles.objectCardTop}>
                        <div className={styles.objectCardIconCube} style={{ background: `${obj.color}12`, border: `1px solid ${obj.color}25` }}>
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={obj.color} strokeWidth="1.6" strokeLinecap="round">
                            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                            <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
                          </svg>
                        </div>
                        <span className={styles.objectCardStatus} data-status={obj.status} />
                      </div>
                      <div className={styles.objectCardName}>{obj.name}</div>
                      {obj.description && <div className={styles.objectCardDesc}>{obj.description}</div>}
                      <div className={styles.objectCardMeta}>
                        <span className={styles.objectCardMetaItem}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                            <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" />
                            <line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
                          </svg>
                          {obj.propertyCount} properties
                        </span>
                        <span className={styles.objectCardMetaItem}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                          </svg>
                          {obj.linkCount} links
                        </span>
                        <span className={styles.objectCardSource}>{obj.sourceService}</span>
                      </div>
                    </div>
                  );
                })}

                <div className={styles.objectCardAdd} onClick={() => setShowNewObjectModal(true)}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                    <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  <span>New object type</span>
                </div>
              </div>
            </div>
          ) : !isLoading ? (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon}>{emptyConfig.icon}</div>
              <h3 className={styles.emptyTitle}>{emptyConfig.title}</h3>
              <p className={styles.emptyDesc}>{emptyConfig.desc}</p>

              {isDiscoverOrObjects && (
                <div className={styles.emptyActions}>
                  <button className={styles.emptyActionPrimary} onClick={() => setShowAutoDetect(true)}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
                    </svg>
                    Auto-detect objects
                  </button>
                  <div className={styles.emptyActionRow}>
                    <button className={styles.emptyAction} onClick={() => setShowWizard(true)}>
                      Create an object type manually
                    </button>
                    <div className={styles.infoIconWrap}>
                      <button className={styles.infoIconBtn} onClick={() => setShowManualInfo(!showManualInfo)} aria-label="More info">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                          <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
                        </svg>
                      </button>
                      {showManualInfo && (
                        <div className={styles.infoPopover}>
                          <div className={styles.infoPopoverTitle}>Manual object creation</div>
                          <div className={styles.infoPopoverText}>
                            Create a single object type by manually selecting a backing dataset, configuring its metadata, properties, and actions step by step.
                          </div>
                          <button className={styles.infoPopoverClose} onClick={() => setShowManualInfo(false)}>Got it</button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {!isDiscoverOrObjects && emptyConfig.action && (
                <button className={styles.emptyAction} onClick={() => setShowWizard(true)}>
                  {emptyConfig.action}
                </button>
              )}
            </div>
          ) : null}
        </div>
      </div>

      {showNewObjectModal && (
        <NewObjectModal
          onClose={() => setShowNewObjectModal(false)}
          onManual={() => { setShowNewObjectModal(false); setShowWizard(true); }}
          onAutoDetect={() => { setShowNewObjectModal(false); setShowAutoDetect(true); }}
        />
      )}

      {showWizard && (
        <CreateObjectWizard
          onClose={() => setShowWizard(false)}
          onComplete={handleCreateComplete}
          isFirstTime={objectTypes.length === 0}
          userId={userId}
        />
      )}

      {showAutoDetect && (
        <AutoDetectWizard
          onClose={() => setShowAutoDetect(false)}
          onComplete={handleAutoDetectComplete}
          userId={userId}
        />
      )}
    </div>
  );
}