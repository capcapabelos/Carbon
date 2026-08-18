// components/sources-carbon/ConnectionOverview.tsx
// Versión Carbon de components/sources/ConnectionOverview.tsx — landing de
// Ingestion Pipeline (antes "Data Gateway" en el título — el resto del
// código/props sigue hablando de "Data Gateway"/sources por compatibilidad
// con el backend, sólo cambió el rótulo visible). Mismo contrato de props
// (drop-in): tarjetas de alta + tabla de conexiones recientes, ahora con
// Tile/Tag/DataTable de Carbon.
'use client';

import { useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import {
  ClickableTile,
  Layer,
  Tag,
  Button,
  Tabs,
  TabList,
  Tab,
  DataTable,
  Table,
  TableContainer,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
} from '@carbon/react';
import { Cloud, Upload, DataTable as DataTableIcon, ArrowRight } from '@carbon/icons-react';
import { useSlidingTabIndicator } from '@/lib/hooks/useSlidingTabIndicator';
import SourcesMotif from './SourcesMotif';
import styles from './sources.module.css';

export interface ConnectedSource {
  id: string;
  integrationId: string;
  name: string;
  logo: string;
  type: string;
  syncCount: number;
  connectionType: string;
  lastEdited?: string;
  lastViewed?: string;
  isFavorite?: boolean;
  credentialId?: string;
  trashed?: boolean;
}

interface ConnectionOverviewProps {
  recentSources: ConnectedSource[];
  onNewSource: () => void;
  onSelectSource: (source: ConnectedSource) => void;
  onToggleFavorite?: (sourceId: string) => void;
  onUploadStatic?: () => void;
  onGenerateTestData?: () => void;
}

const SETUP_CARDS = [
  {
    id: 'external',
    icon: Cloud,
    title: 'Conectar sistema externo',
    description: 'Configura una conexión en vivo desde la plataforma a tu sistema de producción.',
    recommended: true,
    action: 'new-source' as const,
  },
  {
    id: 'upload',
    icon: Upload,
    title: 'Subir datos estáticos',
    description: 'Sube manualmente una extracción puntual de tu sistema de producción.',
    recommended: false,
    action: 'upload' as const,
  },
  {
    id: 'generate',
    icon: DataTableIcon,
    title: 'Generar datos de prueba',
    description: 'Sintetiza una pequeña cantidad de datos para empezar a crear pipelines y workflows.',
    recommended: false,
    action: 'generate' as const,
  },
];

const headers = [
  { key: 'file', header: 'Archivos' },
  { key: 'creator', header: 'Creador' },
  { key: 'edited', header: 'Última edición' },
  { key: 'viewed', header: 'Último acceso' },
];

export default function ConnectionOverview({
  recentSources,
  onNewSource,
  onSelectSource,
  onUploadStatic,
  onGenerateTestData,
}: ConnectionOverviewProps) {
  const rows = useMemo(
    () => recentSources.slice(0, 50).map((s) => ({ id: s.id, file: s.name, creator: '—', edited: s.lastEdited || '—', viewed: s.lastViewed || '—' })),
    [recentSources],
  );
  const bySourceId = useMemo(() => new Map(recentSources.map((s) => [s.id, s])), [recentSources]);

  const [recentTab, setRecentTab] = useState(0);
  const recentTabsRef = useRef<HTMLDivElement>(null);
  const recentTabIndicator = useSlidingTabIndicator(recentTabsRef, recentTab);

  return (
    <div className={styles.overviewPage}>
      {/* ── Banda ─────────────────────────────────────────────────────────
          Superficie gris a sangre cuya REGLA INFERIOR cruza las tarjetas por
          la mitad: la banda termina media tarjeta antes que ellas y las
          tarjetas la desbordan (ver --setup-overhang en sources.module.css).
          El motivo dorado vive aquí dentro, detrás de la columna.

          `<Layer>` es OBLIGATORIO, no decorativo: la banda pinta
          --cds-layer-01 y las tarjetas de Carbon son --cds-layer-01 por
          defecto, así que sin él la mitad superior de cada tarjeta se fundiría
          con la banda. Layer las sube a --cds-layer-02; el borde que se les
          añadió en el CSS es lo que salva la mitad INFERIOR, que cae sobre el
          fondo de página. Banda, Layer y borde son una sola decisión. */}
      <div className={styles.overviewBand}>
        <SourcesMotif />
        <Layer className={`${styles.overviewContainer} ${styles.bandColumn}`}>
          <div className={styles.overviewHeader}>
            <h2 className={styles.overviewTitle}>Data Origins</h2>
            <p className={styles.overviewSubtitle}>
              Sincroniza y gestiona flujos de datos entre la plataforma y tus sistemas externos.
            </p>
          </div>

          <div className={styles.setupSection}>
            <span className={styles.sectionLabel}>Configurar nuevas conexiones</span>
            <div className={styles.setupCards}>
              {SETUP_CARDS.map((card) => {
                const handler =
                  card.action === 'new-source' ? onNewSource
                  : card.action === 'upload' ? onUploadStatic
                  : onGenerateTestData;
                return (
                  <ClickableTile
                    key={card.id}
                    className={styles.setupCard}
                    onClick={handler}
                    disabled={!handler}
                    renderIcon={card.icon}
                  >
                    <div className={styles.setupCardTitleRow}>
                      <span className={styles.setupCardTitle}>{card.title}</span>
                      {card.recommended && <Tag type="blue" size="sm">Recomendado</Tag>}
                    </div>
                    <p className={styles.setupCardDesc}>{card.description}</p>
                  </ClickableTile>
                );
              })}
            </div>
          </div>
        </Layer>
      </div>

      <div className={`${styles.overviewContainer} ${styles.overviewBelow} ${styles.recentSection}`}>
        <div className={styles.recentHeader}>
          <div ref={recentTabsRef} className={styles.tabBarSlide}>
            <Tabs selectedIndex={recentTab} onChange={({ selectedIndex }) => setRecentTab(selectedIndex)}>
              <TabList aria-label="Connections view">
                <Tab>Recientes</Tab>
                <Tab>Favoritos</Tab>
              </TabList>
            </Tabs>
            <span className={styles.tabIndicator} style={{ left: recentTabIndicator.left, width: recentTabIndicator.width }} />
          </div>
          {recentSources.length > 5 && (
            <Button kind="ghost" size="sm" renderIcon={ArrowRight}>Ver todo</Button>
          )}
        </div>

        {recentSources.length === 0 ? (
          <div className={styles.emptyState}>
            <p className={styles.emptyStateDesc}>No hay conexiones recientes. Conecta tu primer source para comenzar.</p>
            <Button kind="primary" size="sm" onClick={onNewSource}>New source</Button>
          </div>
        ) : (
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
                      // (not synchronously during render) — if `recentSources`
                      // swaps to a non-overlapping set, `tRows` can render one
                      // stale frame holding ids no longer in `bySourceId`.
                      // Skip; the effect fires immediately after and
                      // re-renders with the correct set.
                      const source = bySourceId.get(row.id);
                      if (!source) return null;
                      return (
                        <TableRow
                          {...getRowProps({ row })}
                          key={row.id}
                          className={styles.clickableRow}
                          onClick={() => onSelectSource(source)}
                        >
                          {row.cells.map((cell) => {
                            if (cell.info.header === 'file') {
                              return (
                                <TableCell key={cell.id}>
                                  <div className={styles.sourceCell}>
                                    <div className={styles.sourceCellLogo}>
                                      <Image src={source.logo} alt={source.name} fill style={{ objectFit: 'contain', transform: source.id === 'azure' ? 'scale(2.2)' : undefined }} />
                                    </div>
                                    <div className={styles.sourceCellInfo}>
                                      <span className={styles.sourceCellName}>{source.name}</span>
                                      <span className={styles.sourceCellType}>{source.type}</span>
                                    </div>
                                  </div>
                                </TableCell>
                              );
                            }
                            return <TableCell key={cell.id}>{cell.value}</TableCell>;
                          })}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </DataTable>
        )}
      </div>
    </div>
  );
}
