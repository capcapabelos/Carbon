// components/sources-carbon/explore/ConnectionSettingsTab.tsx
// Carbon version of the "Connection settings" tab — previously inline JSX in
// SourceDetailView.tsx built on integrations.module.css (raw <input readOnly>,
// hand-rolled folder link buttons, a second dead copy of the resource tree
// with a non-wired filter input and Refresh button). Rebuilt with:
//   · Sub-section nav        → TabsVertical / TabListVertical
//   · Read-only fields        → TextInput (readOnly, helperText)
//   · "Connection verified"    → InlineNotification
//   · Folder links             → ClickableTile
//   · Preview panel (Connection details only) → the same ResourceTreeSidebar
//     Explore source uses — real Refresh/filter instead of the old dead ones.

'use client';

import { useMemo, useState } from 'react';
import {
  TabsVertical, TabListVertical, Tab, TabPanels, TabPanel,
  TextInput, Tile, ClickableTile, InlineNotification,
} from '@carbon/react';
import { Folder, ArrowRight } from '@carbon/icons-react';
import ResourceTreeSidebar from './ResourceTreeSidebar';
import type { SourceResource } from './ExploreSourceTab';
import dstyles from './sourceDetail.module.css';

type ConnSection = 'name-location' | 'connection-details' | 'export-config' | 'code-import' | 'output-folder';

const CONN_SECTIONS: { id: ConnSection; label: string }[] = [
  { id: 'name-location', label: 'Name and location' },
  { id: 'connection-details', label: 'Connection details' },
  { id: 'export-config', label: 'Export configuration' },
  { id: 'code-import', label: 'Code import configuration' },
  { id: 'output-folder', label: 'Output folder' },
];

interface ConnectionSettingsTabProps {
  sourceName: string;
  isDatabaseCategory: boolean;
  credentialDisplay: Record<string, any>;
  resolvedFolderName: string;
  resolvedSourcePath: string;
  onNavigateToSourceFolder: () => void;
  // Preview panel (Connection details section only)
  resources: SourceResource[];
  isLoading: boolean;
  onRefresh?: () => void;
  credentialsUnverified?: boolean;
}

function FolderLink({ folderName, subtitle, onClick }: { folderName: string; subtitle: string; onClick: () => void }) {
  return (
    <ClickableTile href="#" onClick={(e) => { e.preventDefault(); onClick(); }}>
      <div className={dstyles.connFolderTile}>
        <Folder size={20} style={{ fill: 'var(--cds-support-info)', flexShrink: 0 }} />
        <div className={dstyles.connFolderTileInfo}>
          <div className={dstyles.connFolderTileName}>{folderName}</div>
          <div className={dstyles.connFolderTilePath}>{subtitle}</div>
        </div>
        <ArrowRight size={16} style={{ flexShrink: 0, fill: 'var(--cds-icon-secondary)' }} />
      </div>
    </ClickableTile>
  );
}

export default function ConnectionSettingsTab({
  sourceName,
  isDatabaseCategory,
  credentialDisplay,
  resolvedFolderName,
  resolvedSourcePath,
  onNavigateToSourceFolder,
  resources,
  isLoading,
  onRefresh,
  credentialsUnverified = false,
}: ConnectionSettingsTabProps) {
  const [section, setSection] = useState<ConnSection>('name-location');
  const [treeFilter, setTreeFilter] = useState('');
  const sectionIndex = Math.max(0, CONN_SECTIONS.findIndex((s) => s.id === section));

  const credentialFields = useMemo(
    () => Object.entries(credentialDisplay).filter(([key]) => !key.startsWith('_') && key !== 'credentialId'),
    [credentialDisplay],
  );

  return (
    <div className={dstyles.connLayout}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <TabsVertical
          height="100%"
          selectedIndex={sectionIndex}
          onChange={({ selectedIndex }: { selectedIndex: number }) => setSection(CONN_SECTIONS[selectedIndex].id)}
        >
          <TabListVertical aria-label="Connection settings sections">
            {CONN_SECTIONS.map((s) => <Tab key={s.id}>{s.label}</Tab>)}
          </TabListVertical>
          <TabPanels>
            {/* ── Name and location ── */}
            <TabPanel>
              <div className={dstyles.connMain}>
                <div className={dstyles.connSectionBody}>
                  <h3 className={dstyles.sectionTitle} style={{ marginBottom: 'var(--cds-spacing-05)' }}>Name and project</h3>
                  <Tile className={dstyles.connTile}>
                    <h4 className={dstyles.connTileHeading}>Source name</h4>
                    <TextInput
                      id="conn-source-name"
                      labelText="Name"
                      value={sourceName}
                      readOnly
                      helperText="Provide a unique, distinguishable name that differs from other resources in this location."
                    />
                  </Tile>
                  <Tile className={dstyles.connTile}>
                    <h4 className={dstyles.connTileHeading}>Source location</h4>
                    <FolderLink folderName={resolvedFolderName} subtitle={resolvedSourcePath} onClick={onNavigateToSourceFolder} />
                  </Tile>
                </div>
              </div>
            </TabPanel>

            {/* ── Connection details ── */}
            <TabPanel>
              <div className={dstyles.connMain}>
                <div className={dstyles.connSectionBody}>
                  <div className={dstyles.connHeadingRow}>
                    <h3 className={dstyles.sectionTitle}>Source setup</h3>
                    <span className={dstyles.connCompute}>Compute: Trino worker</span>
                  </div>
                  {isDatabaseCategory && (
                    <InlineNotification
                      kind="info"
                      lowContrast
                      hideCloseButton
                      title="Connection is active and verified."
                      style={{ marginBottom: 'var(--cds-spacing-05)' }}
                    />
                  )}
                  <Tile className={dstyles.connTile}>
                    <h4 className={dstyles.connTileHeading}>Connection settings</h4>
                    {credentialFields.length === 0 ? (
                      <p className={dstyles.connEmptyTileText}>Connection details are managed by the platform. Credentials are encrypted at rest.</p>
                    ) : (
                      <div className={dstyles.connFieldGrid}>
                        {credentialFields.map(([key, value]) => {
                          const isSensitive = /password|secret|key|token/i.test(key);
                          const label = key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
                          return (
                            <TextInput
                              key={key}
                              id={`conn-field-${key}`}
                              labelText={label}
                              value={isSensitive ? '••••••••' : String(value || '')}
                              readOnly
                            />
                          );
                        })}
                      </div>
                    )}
                  </Tile>
                </div>
              </div>
            </TabPanel>

            {/* ── Export configuration ── */}
            <TabPanel>
              <div className={dstyles.connMain}>
                <div className={dstyles.connSectionBody}>
                  <h3 className={dstyles.sectionTitle} style={{ marginBottom: 'var(--cds-spacing-05)' }}>Export configuration</h3>
                  <Tile className={dstyles.connEmptyTile}>
                    <p className={dstyles.connEmptyTileText}>No export configurations. Use &quot;New&quot; under Table exports in the Overview tab to create one.</p>
                  </Tile>
                </div>
              </div>
            </TabPanel>

            {/* ── Code import configuration ── */}
            <TabPanel>
              <div className={dstyles.connMain}>
                <div className={dstyles.connSectionBody}>
                  <h3 className={dstyles.sectionTitle} style={{ marginBottom: 'var(--cds-spacing-05)' }}>Code import configuration</h3>
                  <Tile className={dstyles.connEmptyTile}>
                    <p className={dstyles.connEmptyTileText}>No code imports configured. Enable code imports from the Overview tab.</p>
                  </Tile>
                </div>
              </div>
            </TabPanel>

            {/* ── Output folder ── */}
            <TabPanel>
              <div className={dstyles.connMain}>
                <div className={dstyles.connSectionBody}>
                  <h3 className={dstyles.sectionTitle} style={{ marginBottom: 'var(--cds-spacing-05)' }}>Output folder</h3>
                  <Tile className={dstyles.connTile}>
                    <h4 className={dstyles.connTileHeading}>Sync output location</h4>
                    <FolderLink
                      folderName={resolvedFolderName}
                      subtitle="Datasets synced from this source will be placed in this folder."
                      onClick={onNavigateToSourceFolder}
                    />
                  </Tile>
                </div>
              </div>
            </TabPanel>
          </TabPanels>
        </TabsVertical>
      </div>

      {/* ── Previewing source sidebar (Connection details only) ── */}
      {section === 'connection-details' && (
        <ResourceTreeSidebar
          resources={resources}
          isLoading={isLoading}
          filter={treeFilter}
          onFilterChange={setTreeFilter}
          onRefresh={onRefresh}
          credentialsUnverified={credentialsUnverified}
          description="These resources are a preview of what can be synced."
        />
      )}
    </div>
  );
}
