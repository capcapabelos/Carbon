// app/(app)/[slug]/catalog/governance/roles/RolesClient.tsx
//
// Governance › Roles — los `principal_roles` del catálogo, de verdad.
//
// ── ⭐⭐ QUÉ CAMBIÓ, Y POR QUÉ NO ES UN CAMBIO DE FUENTE DE DATOS ───
// Esta pantalla era una maqueta con estado local (`SEED_ROLES`). No se ha «conectado»:
// se ha SUSTITUIDO, porque el modelo que dibujaba no existe en el plano real.
//
//   maqueta                        real (Polaris)
//   ─────────────────────────      ───────────────────────────────────────────────
//   rol hereda de otro rol    →    principal_role ──N:M──▶ catalog_role
//   rol tiene privilegios     →    el PAQUETE tiene grants, y cada grant va
//                                  sobre un SECURABLE (workspace/catalog/schema/dataset)
//   17 privilegios inventados →    los 42 de lib/governance/privilege.ts
//
// Dejar la herencia entre roles como «traducción» habría sido superponer un paradigma
// sobre otro, y la pantalla habría enseñado una jerarquía que el motor de decisión no
// aplica — es decir, habría mentido con datos reales, que es peor que una maqueta.
//
// ── ⭐⭐⭐ LO QUE ESTA PANTALLA ENSEÑA Y LA MAQUETA NO PODÍA ────────
// **A quién más alcanza un GRANT.** Un `catalog_role` puede estar atado a varios
// `principal_roles` —medido en producción: sólo 2 de 7 son exclusivos—, así que conceder
// en un paquete compartido se lo da también a los demás, sin error y sin aviso. La
// columna «Arrastra a» es ese hallazgo hecho visible ANTES de conceder.
'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Button,
  Tag,
  Modal,
  Search,
  DataTable,
  Table,
  TableContainer,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
  OverflowMenu,
  OverflowMenuItem,
  InlineNotification,
  SkeletonText,
} from '@carbon/react';
import { Add, UserRole, Warning } from '@carbon/icons-react';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import { platformNavHref } from '@/lib/workspace/openInWorkspaceShell';
import AppTopBar from '@/components/workspace-carbon/shared/AppTopBar';
import PlatformSidebar, { PLATFORM_SIDEBAR_WIDTH, PLATFORM_SIDEBAR_WIDTH_COLLAPSED } from '@/components/platform-shell/PlatformSidebar';
import { usePersistedSidebarExpanded } from '@/components/platform-shell/usePersistedSidebarExpanded';
import {
  resolverRoles,
  useBorrarPrincipalRole,
  useCatalogRoleBindings,
  useCatalogRoles,
  useCrearPrincipalRole,
  useGrants,
  usePrincipalRoleMembers,
  usePrincipalRoles,
  type RolResuelto,
} from '@/lib/query/governance';
import RoleFormModal from './RoleFormModal';
import catalogStyles from '../../catalog.module.css';
import styles from './roles.module.css';

const TOPBAR_ICON_COLOR = '#6929C4';
const TOPBAR_ICON_BG = '#F6F2FF';

function relativeTime(iso: string): string {
  if (!iso) return '—';
  const sec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return 'Just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function RolesClient() {
  const router = useRouter();
  const slug = useWorkspaceSlug();
  const [sidebarExpanded, setSidebarExpanded] = usePersistedSidebarExpanded();

  const roles = usePrincipalRoles();
  const paquetes = useCatalogRoles();
  const bindings = useCatalogRoleBindings();
  const miembros = usePrincipalRoleMembers();
  const grants = useGrants();

  const crear = useCrearPrincipalRole();
  const borrar = useBorrarPrincipalRole();

  const [search, setSearch] = useState('');
  const [roleForm, setRoleForm] = useState<{ mode: 'create' | 'edit'; initial?: RolResuelto } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RolResuelto | null>(null);

  const cargando = roles.isLoading || paquetes.isLoading || bindings.isLoading || miembros.isLoading || grants.isLoading;
  // ⚠️ El primer error que aparezca, tal cual. Un 502 aquí significa que el canje con el
  // realm falló —persona sin vincular, canje sin configurar— y NO «no tienes permiso»:
  // enseñar su motivo es lo que evita mandar a revisar la retícula de grants, que es
  // donde el problema no está.
  const error = [roles, paquetes, bindings, miembros, grants].find((q) => q.error)?.error as Error | undefined;

  const resueltos = useMemo(
    () => resolverRoles(roles.data ?? [], paquetes.data ?? [], bindings.data ?? [], grants.data ?? [], miembros.data ?? []),
    [roles.data, paquetes.data, bindings.data, grants.data, miembros.data],
  );

  const filtrados = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return resueltos;
    return resueltos.filter((r) =>
      r.role.name.toLowerCase().includes(q)
      || r.role.description.toLowerCase().includes(q)
      || r.paquetes.some((p) => p.name.toLowerCase().includes(q)));
  }, [resueltos, search]);

  const conArrastre = resueltos.filter((r) => r.arrastraA.length > 0);

  return (
    <>
      <PlatformSidebar
        activeId="catalog.governance.roles"
        expanded={sidebarExpanded}
        onExpandedChange={setSidebarExpanded}
        onNavigate={(id) => {
          const href = platformNavHref(id, slug);
          if (href) router.push(href);
        }}
      />
      <div
        className={catalogStyles.shell}
        style={{ marginInlineStart: sidebarExpanded ? PLATFORM_SIDEBAR_WIDTH : PLATFORM_SIDEBAR_WIDTH_COLLAPSED }}
      >
        <div className={catalogStyles.topBarTint}>
          <AppTopBar
            iconNode={<UserRole size={24} style={{ color: TOPBAR_ICON_COLOR }} />}
            iconColor={TOPBAR_ICON_COLOR}
            iconBg={TOPBAR_ICON_BG}
            onIconClick={() => router.push(buildWorkspacePath(slug, '/catalog'))}
            content={<span className={catalogStyles.breadcrumb}>Governance / Roles</span>}
          />
        </div>

        <div className={catalogStyles.body}>
          <div className={catalogStyles.content}>
            <div className={styles.sections}>
              <div className={styles.header}>
                <div>
                  <div className={styles.titleRow}>
                    <h1 className={styles.title}>Roles</h1>
                    <span className={styles.catalogKicker}>
                      <img src="/logos/emerald.svg" alt="" width={24} height={24} className={styles.catalogIcon} />
                      Emerald Catalog
                    </span>
                  </div>
                  <p className={styles.subtitle}>
                    Un rol no tiene privilegios: tiene <strong>paquetes</strong>. Los privilegios se
                    conceden a un paquete sobre un objeto concreto —workspace, catálogo, schema o
                    tabla— y le llegan al rol por los paquetes que tenga atados.
                  </p>
                </div>
                <Button
                  kind="primary"
                  size="sm"
                  renderIcon={Add}
                  disabled={Boolean(error)}
                  onClick={() => setRoleForm({ mode: 'create' })}
                >
                  Create role
                </Button>
              </div>

              {error && (
                <InlineNotification
                  kind="error"
                  lowContrast
                  hideCloseButton
                  title="No se pudo leer el plano de permisos"
                  subtitle={error.message}
                />
              )}

              {/* ⭐⭐ El aviso que sólo los datos reales pueden dar. */}
              {!error && conArrastre.length > 0 && (
                <InlineNotification
                  kind="warning"
                  lowContrast
                  hideCloseButton
                  title={`${conArrastre.length} rol${conArrastre.length === 1 ? '' : 'es'} comparte${conArrastre.length === 1 ? '' : 'n'} paquete`}
                  subtitle="Conceder un privilegio en un paquete compartido también se lo da a los demás roles que lo tienen atado, sin error y sin aviso. Usa un paquete dedicado para las concesiones explícitas."
                />
              )}

              <div className={styles.toolbar}>
                <Search
                  size="sm"
                  className={styles.search}
                  labelText="Search roles"
                  placeholder="Buscar por nombre, descripción o paquete"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <span className={styles.countLabel}>
                  {filtrados.length} de {resueltos.length} rol{resueltos.length === 1 ? '' : 'es'}
                </span>
              </div>

              {cargando ? (
                <SkeletonText paragraph lineCount={5} />
              ) : filtrados.length === 0 ? (
                resueltos.length === 0 ? (
                  <div className={styles.emptyState}>
                    <UserRole size={32} className={styles.emptyStateIcon} />
                    <h3 className={styles.emptyStateTitle}>Ningún rol todavía</h3>
                    <p className={styles.emptyStateDesc}>
                      {error
                        ? 'No se pudo leer el plano de permisos.'
                        : 'Crea un rol para empezar a atarle paquetes de permisos.'}
                    </p>
                  </div>
                ) : (
                  <p className={styles.noResults}>Ningún rol coincide con &quot;{search}&quot;.</p>
                )
              ) : (
                <DataTable
                  rows={filtrados.map((r) => ({ id: r.role.id, name: '', paquetes: '', privileges: '', arrastra: '', members: '', updated: '', actions: '' }))}
                  headers={[
                    { key: 'name', header: 'Rol' },
                    { key: 'paquetes', header: 'Paquetes' },
                    { key: 'privileges', header: 'Privilegios' },
                    { key: 'arrastra', header: 'Arrastra a' },
                    { key: 'members', header: 'Sujetos' },
                    { key: 'updated', header: 'Creado' },
                    { key: 'actions', header: '' },
                  ]}
                  size="lg"
                  useZebraStyles
                  isSortable={false}
                >
                  {({ rows, headers, getHeaderProps, getRowProps, getTableProps }) => (
                    <TableContainer>
                      <Table {...getTableProps()}>
                        <TableHead>
                          <TableRow>
                            {headers.map((header) => (
                              <TableHeader {...getHeaderProps({ header })} key={header.key}>
                                {header.header}
                              </TableHeader>
                            ))}
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {rows.map((row) => {
                            const r = filtrados.find((x) => x.role.id === row.id);
                            if (!r) return null;
                            return (
                              <TableRow {...getRowProps({ row })} key={row.id}>
                                <TableCell key={`${row.id}-name`}>
                                  <div className={styles.nameCell}>
                                    <span className={styles.roleName}>{r.role.name}</span>
                                    <span className={styles.roleKey}>{r.role.description || '—'}</span>
                                  </div>
                                </TableCell>
                                <TableCell key={`${row.id}-paquetes`}>
                                  {r.paquetes.length === 0 ? (
                                    <span className={styles.metaCell}>—</span>
                                  ) : (
                                    r.paquetes.map((p) => (
                                      <Tag key={p.id} type="cool-gray" size="sm">{p.name}</Tag>
                                    ))
                                  )}
                                </TableCell>
                                <TableCell key={`${row.id}-privileges`}>
                                  <div className={styles.privCountCell}>
                                    <span className={styles.privCountTotal}>{r.privilegiosDistintos}</span>
                                    {r.grants.length > r.privilegiosDistintos && (
                                      <span className={styles.privCountInherited}>
                                        ({r.grants.length} grants)
                                      </span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell key={`${row.id}-arrastra`}>
                                  {r.arrastraA.length === 0 ? (
                                    <Tag type="green" size="sm">exclusivo</Tag>
                                  ) : (
                                    <span
                                      className={styles.metaCell}
                                      title={`Conceder en sus paquetes también se lo daría a: ${r.arrastraA.join(', ')}`}
                                    >
                                      <Warning size={16} style={{ verticalAlign: 'text-bottom', marginInlineEnd: 4 }} />
                                      {r.arrastraA.join(', ')}
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell key={`${row.id}-members`} className={styles.metaCell}>
                                  {r.personas > 0 && `${r.personas} persona${r.personas === 1 ? '' : 's'}`}
                                  {r.personas > 0 && r.servicios > 0 && ' · '}
                                  {r.servicios > 0 && `${r.servicios} servicio${r.servicios === 1 ? '' : 's'}`}
                                  {r.personas === 0 && r.servicios === 0 && '—'}
                                </TableCell>
                                <TableCell key={`${row.id}-updated`} className={styles.metaCell}>
                                  {relativeTime(r.role.created_at)}
                                </TableCell>
                                <TableCell key={`${row.id}-actions`}>
                                  <OverflowMenu size="sm" aria-label={`Acciones de ${r.role.name}`} flipped>
                                    <OverflowMenuItem itemText="Editar paquetes" onClick={() => setRoleForm({ mode: 'edit', initial: r })} />
                                    <OverflowMenuItem itemText="Eliminar" isDelete hasDivider onClick={() => setDeleteTarget(r)} />
                                  </OverflowMenu>
                                </TableCell>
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
        </div>
      </div>

      {roleForm && (
        <RoleFormModal
          open
          mode={roleForm.mode}
          initial={roleForm.initial ?? null}
          paquetesDisponibles={paquetes.data ?? []}
          bindings={bindings.data ?? []}
          onCancel={() => setRoleForm(null)}
          onCreated={async (input) => { await crear.mutateAsync(input); setRoleForm(null); }}
        />
      )}

      {deleteTarget && (
        <Modal
          open
          danger
          modalHeading={`¿Eliminar "${deleteTarget.role.name}"?`}
          primaryButtonText="Eliminar"
          // ⚠️ Un rol con sujetos dentro se BLOQUEA, no se avisa: borrarlo retiraría
          // permisos a gente que está trabajando, y el `ON DELETE CASCADE` se llevaría sus
          // membresías sin dejar rastro de a quién.
          primaryButtonDisabled={deleteTarget.personas + deleteTarget.servicios > 0 || borrar.isPending}
          secondaryButtonText="Cancelar"
          onRequestClose={() => setDeleteTarget(null)}
          onRequestSubmit={async () => { await borrar.mutateAsync(deleteTarget.role.id); setDeleteTarget(null); }}
          onSecondarySubmit={() => setDeleteTarget(null)}
        >
          {deleteTarget.personas + deleteTarget.servicios > 0 ? (
            <p>
              <strong>{deleteTarget.personas + deleteTarget.servicios} sujeto(s)</strong> están dentro de este
              rol. Sácalos primero — borrarlo ahora les retiraría permisos sin dejar constancia de a quién.
            </p>
          ) : (
            <p>
              Se retirarán también sus {deleteTarget.paquetes.length} vínculo(s) a paquetes. Los paquetes y
              sus grants no se tocan: los pueden estar usando otros roles.
            </p>
          )}
        </Modal>
      )}
    </>
  );
}
