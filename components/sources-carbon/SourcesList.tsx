// components/sources-carbon/SourcesList.tsx
// Versión Carbon de components/sources/SourcesList.tsx — mismo contrato de
// props (drop-in). El menú de fila usa el `OverflowMenu` real de Carbon en
// vez del anclaje manual por portal de SourceRowMenu; el modal de "mover a
// papelera" es MoveSourceToTrashModal (ya migrado, misma carpeta).
'use client';

import { useState, useMemo } from 'react';
import Image from 'next/image';
import {
  Button,
  Search,
  Tag,
  IconButton,
  OverflowMenu,
  OverflowMenuItem,
  DataTable,
  Table,
  TableContainer,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
} from '@carbon/react';
import { Add, Renew, Star, StarFilled } from '@carbon/icons-react';
import type { ConnectedSource } from './ConnectionOverview';
import MoveSourceToTrashModal from './MoveSourceToTrashModal';
import styles from './sources.module.css';

interface SourcesListProps {
  sources: ConnectedSource[];
  onNewSource: () => void;
  onSelectSource: (source: ConnectedSource) => void;
  onEditSource?: (source: ConnectedSource) => void;
  onMoveToTrash?: (source: ConnectedSource) => Promise<void>;
  onDisconnect?: (source: ConnectedSource) => void;
  onToggleFavorite?: (sourceId: string) => void;
  onConfigureTables?: (source: ConnectedSource) => void;
  onOpenContentSelector?: (source: ConnectedSource) => void;
}

const headers = [
  { key: 'name', header: 'Nombre', isSortable: true },
  { key: 'syncCount', header: 'Sync Count', isSortable: true },
  { key: 'connectionType', header: 'Tipo de conexión' },
  { key: 'actions', header: '' },
  { key: 'fav', header: '' },
];

export default function SourcesList({
  sources,
  onNewSource,
  onSelectSource,
  onEditSource,
  onMoveToTrash,
  onToggleFavorite,
}: SourcesListProps) {
  const [searchName, setSearchName] = useState('');
  const [searchType, setSearchType] = useState('');
  const [removeTarget, setRemoveTarget] = useState<ConnectedSource | null>(null);

  const filtered = useMemo(() => sources.filter((s) => {
    const matchName = !searchName || s.name.toLowerCase().includes(searchName.toLowerCase());
    const matchType = !searchType || s.type.toLowerCase().includes(searchType.toLowerCase());
    return matchName && matchType;
  }), [sources, searchName, searchType]);

  const bySourceId = useMemo(() => new Map(filtered.map((s) => [s.id, s])), [filtered]);
  const rows = useMemo(
    () => filtered.map((s) => ({ id: s.id, name: s.name, syncCount: s.syncCount, connectionType: s.connectionType, actions: '', fav: '' })),
    [filtered],
  );

  if (sources.length === 0) {
    return (
      <div className={styles.emptyStateFull}>
        <Renew size={32} className={styles.emptyStateIcon} />
        <h3 className={styles.emptyStateTitle}>No hay sources configurados</h3>
        <p className={styles.emptyStateDesc}>
          Conecta tu primer source para sincronizar datos con la plataforma.
          Soportamos bases de datos, APIs REST, servicios cloud y más.
        </p>
        <Button kind="primary" size="sm" renderIcon={Add} onClick={onNewSource}>New source</Button>
      </div>
    );
  }

  return (
    <div className={styles.sourcesContainer}>
      <div className={styles.sourcesLayout}>
        <aside className={styles.sourcesSidebar}>
          <span className={styles.sectionLabel}>Filtrar por</span>
          <Search size="sm" labelText="Nombre" placeholder="Buscar por nombre…" value={searchName} onChange={(e) => setSearchName(e.target.value)} className={styles.filterSearch} />
          <Search size="sm" labelText="Tipo" placeholder="Buscar tipo…" value={searchType} onChange={(e) => setSearchType(e.target.value)} className={styles.filterSearch} />
        </aside>

        <div className={styles.sourcesTableWrap}>
          <DataTable rows={rows} headers={headers} isSortable size="sm" useZebraStyles>
            {({ rows: tRows, headers: tHeaders, getHeaderProps, getRowProps, getTableProps }) => (
              <TableContainer>
                <Table {...getTableProps()}>
                  <TableHead>
                    <TableRow>
                      {tHeaders.map((header) => (
                        <TableHeader {...getHeaderProps({ header })} key={header.key}>{header.header}</TableHeader>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {tRows.map((row) => {
                      // DataTable resyncs `tRows` from `rows` via a useEffect
                      // (not synchronously during render) — a search that
                      // swaps to a non-overlapping result set can render one
                      // stale frame where `tRows` still holds old-search ids
                      // no longer in `bySourceId`. Skip; the effect fires
                      // immediately after and re-renders with the correct set.
                      const source = bySourceId.get(row.id);
                      if (!source) return null;
                      return (
                        <TableRow {...getRowProps({ row })} key={row.id}>
                          {row.cells.map((cell) => {
                            if (cell.info.header === 'name') {
                              return (
                                <TableCell key={cell.id}>
                                  <button type="button" className={styles.sourceCell} onClick={() => onSelectSource(source)}>
                                    <div className={styles.sourceCellLogo}>
                                      <Image src={source.logo} alt={source.name} fill style={{ objectFit: 'contain', transform: source.id === 'azure' ? 'scale(2.2)' : undefined }} />
                                    </div>
                                    <div className={styles.sourceCellInfo}>
                                      <span className={styles.sourceCellName}>
                                        {source.name}
                                        {source.trashed && <Tag type="red" size="sm">Trashed</Tag>}
                                      </span>
                                      <span className={styles.sourceCellType}>{source.type}</span>
                                    </div>
                                  </button>
                                </TableCell>
                              );
                            }
                            if (cell.info.header === 'syncCount') {
                              return (
                                <TableCell key={cell.id}>
                                  {source.syncCount === 0 ? 'No syncs' : source.syncCount === 1 ? '1 sync' : `${source.syncCount} syncs`}
                                </TableCell>
                              );
                            }
                            if (cell.info.header === 'connectionType') {
                              return <TableCell key={cell.id}><Tag type="gray" size="sm">{source.connectionType}</Tag></TableCell>;
                            }
                            if (cell.info.header === 'actions') {
                              return (
                                <TableCell key={cell.id}>
                                  <OverflowMenu size="sm" aria-label="Source actions" flipped>
                                    <OverflowMenuItem itemText="Edit" onClick={() => (onEditSource ?? onSelectSource)(source)} />
                                    {source.trashed ? (
                                      <OverflowMenuItem itemText="Already in trash" disabled />
                                    ) : (
                                      <OverflowMenuItem itemText="Move to trash" isDelete hasDivider onClick={() => setRemoveTarget(source)} />
                                    )}
                                  </OverflowMenu>
                                </TableCell>
                              );
                            }
                            // fav
                            return (
                              <TableCell key={cell.id}>
                                <IconButton
                                  kind="ghost"
                                  size="sm"
                                  label={source.isFavorite ? 'Unfavorite' : 'Favorite'}
                                  onClick={(e: React.MouseEvent) => { e.stopPropagation(); onToggleFavorite?.(source.id); }}
                                >
                                  {source.isFavorite ? <StarFilled size={16} /> : <Star size={16} />}
                                </IconButton>
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </DataTable>

          {filtered.length === 0 && sources.length > 0 && (
            <p className={styles.noResults}>No se encontraron sources con esos filtros.</p>
          )}
        </div>
      </div>

      {removeTarget && (
        <MoveSourceToTrashModal
          sourceName={removeTarget.name}
          onCancel={() => setRemoveTarget(null)}
          onConfirm={async () => {
            if (!onMoveToTrash) { setRemoveTarget(null); return; }
            await onMoveToTrash(removeTarget);
            setRemoveTarget(null);
          }}
        />
      )}
    </div>
  );
}
