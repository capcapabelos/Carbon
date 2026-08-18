// app/(app)/[slug]/warehouse/components/ItemPermissionsTab.tsx
//
// ⭐⭐⭐ Pestaña «Permissions» — los grants de OBJETO sobre este item, de verdad.
//
// Es la otra mitad de la historia de Roles: el editor de un rol no asigna privilegios
// (ver RoleFormModal.tsx) porque un privilegio no se sostiene solo — se concede **aquí**,
// sobre el objeto al que aplica. Esta pantalla es el `securableKind: 'dataset'` del plano.
//
// ── LO QUE PASA DETRÁS DE «Grant access» ───────────────────────────
// `POST /api/governance/grants` con el NOMBRE del rol, y la puerta hace cuatro cosas que
// no se ven y que son la diferencia entre conceder y escalar:
//
//   ①  rechaza personas — se concede a ROLES, y un email o un `user_…` se devuelven con
//      un motivo que dice qué hacer;
//   ②  comprueba que el privilegio SE PUEDE conceder en este nivel (`assertGrantable`):
//      un `TABLE_CREATE` sobre un dataset entraría en la tabla y no concedería nada —
//      un permiso inerte con aspecto de concedido;
//   ③  comprueba que QUIEN concede tiene derecho (`decideGrantAuthority`) sobre la cadena
//      de ESTE objeto — administrar el workspace no basta para repartir la propiedad;
//   ④  escribe en un `catalog_role` **dedicado**, porque en producción sólo 2 de 7 son
//      exclusivos y hacerlo en un compartido se lo daría también a otros roles.
//
// Por eso la respuesta enseña POR DÓNDE fue (`via.catalogRole`): sin eso, quien concede
// no puede saber que su grant acabó en un paquete recién creado y no en el que creía.
'use client';

import { useMemo, useState } from 'react';
import { Button, Modal, Select, SelectItem, OverflowMenu, OverflowMenuItem, Tag, InlineNotification, SkeletonText } from '@carbon/react';
import { Add } from '@carbon/icons-react';
import {
  useCatalogRoleBindings,
  useCatalogRoles,
  useConcederGrant,
  useGrants,
  usePrincipalRoles,
  useRevocarGrant,
  type PrivilegeGrant,
} from '@/lib/query/governance';
import { ALL_PRIVILEGES, isGrantableOn } from '@/lib/governance/privilege';
import { fmtDate } from './shared';
import styles from '../warehouse.module.css';

interface ItemPermissionsTabProps {
  objectName: string;
  /** El `datasets.id` — el securable sobre el que se concede. */
  datasetId: string;
}

export default function ItemPermissionsTab({ objectName, datasetId }: ItemPermissionsTabProps) {
  const roles = usePrincipalRoles();
  const paquetes = useCatalogRoles();
  const bindings = useCatalogRoleBindings();
  const grants = useGrants();
  const conceder = useConcederGrant();
  const revocar = useRevocarGrant();

  const [grantOpen, setGrantOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<PrivilegeGrant | null>(null);
  const [rol, setRol] = useState('');
  const [privilegio, setPrivilegio] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ultimoVia, setUltimoVia] = useState<string | null>(null);

  const cargando = roles.isLoading || grants.isLoading || paquetes.isLoading || bindings.isLoading;
  const errorLectura = [roles, paquetes, bindings, grants].find((q) => q.error)?.error as Error | undefined;

  /** Sólo los grants de ESTE objeto. La herencia desde el schema o el catálogo no se
   *  pinta aquí: esta pestaña dice qué se concedió sobre el objeto, no qué le alcanza. */
  const mios = useMemo(
    () => (grants.data ?? []).filter((g) => g.securable_kind === 'dataset' && g.securable_id === datasetId),
    [grants.data, datasetId],
  );

  /** De qué rol viene cada grant: el paquete lo dice, vía su binding. */
  const rolDePaquete = useMemo(() => {
    const nombreRol = new Map((roles.data ?? []).map((r) => [r.id, r.name]));
    const m = new Map<string, string[]>();
    for (const b of bindings.data ?? []) {
      const n = nombreRol.get(b.principal_role_id);
      if (n) m.set(b.catalog_role_id, [...(m.get(b.catalog_role_id) ?? []), n]);
    }
    return m;
  }, [bindings.data, roles.data]);

  const paqueteNombre = useMemo(
    () => new Map((paquetes.data ?? []).map((p) => [p.id, p.name])),
    [paquetes.data],
  );

  /** ⭐ Sólo los privilegios que TIENEN SENTIDO sobre un dataset. Ofrecer el resto sería
   *  dejar que alguien conceda algo inerte y se quede tranquilo. */
  const privilegiosPosibles = useMemo(
    () => ALL_PRIVILEGES.filter((p) => isGrantableOn(p, 'dataset')).sort(),
    [],
  );

  const yaConcedido = mios.some(
    (g) => g.privilege === privilegio && (rolDePaquete.get(g.catalog_role_id) ?? []).includes(rol),
  );
  const puedeConceder = Boolean(rol) && Boolean(privilegio) && !yaConcedido && !conceder.isPending;

  const abrir = (): void => {
    setRol(''); setPrivilegio(''); setError(null); setUltimoVia(null); setGrantOpen(true);
  };

  const enviar = async (): Promise<void> => {
    if (!puedeConceder) return;
    setError(null);
    try {
      const r = await conceder.mutateAsync({
        principalRole: rol, privilege: privilegio, securableKind: 'dataset', securableId: datasetId,
      });
      setUltimoVia(`${r.via.catalogRole}${r.via.creado ? ' (paquete creado ahora)' : ''}`);
      setGrantOpen(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (errorLectura) {
    return (
      <div className={styles.permWrap}>
        <InlineNotification
          kind="error" lowContrast hideCloseButton
          title="No se pudieron leer los permisos de este objeto"
          subtitle={errorLectura.message}
        />
      </div>
    );
  }

  return (
    <div className={styles.permWrap}>
      <div className={styles.permHeaderRow}>
        <p className={styles.sectionLabel}>
          {cargando ? '…' : `${mios.length} permiso${mios.length === 1 ? '' : 's'} concedido${mios.length === 1 ? '' : 's'}`}
        </p>
        <Button kind="primary" size="sm" renderIcon={Add} onClick={abrir}>Grant access</Button>
      </div>

      {ultimoVia && (
        <InlineNotification
          kind="success" lowContrast
          title="Concedido"
          subtitle={`Vía el paquete dedicado ${ultimoVia}.`}
          onCloseButtonClick={() => setUltimoVia(null)}
        />
      )}

      {cargando ? (
        <SkeletonText paragraph lineCount={3} />
      ) : mios.length === 0 ? (
        <p className={styles.emptyHint}>Ningún rol tiene permisos concedidos sobre {objectName} todavía.</p>
      ) : (
        <div className={styles.plainTableWrap}>
          <table className={styles.plainTable}>
            <thead>
              <tr>
                <th>Rol</th>
                <th>Privilegio</th>
                <th>Vía paquete</th>
                <th>Concedido</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {mios.map((g) => {
                const destinatarios = rolDePaquete.get(g.catalog_role_id) ?? [];
                return (
                  <tr key={`${g.catalog_role_id}-${g.privilege}`}>
                    <td className={styles.plainTableEmph}>
                      {destinatarios.length === 0 ? '(paquete sin rol atado)' : destinatarios.join(', ')}
                      {/* ⚠️ Más de un rol en un mismo paquete = este grant lo tienen todos. */}
                      {destinatarios.length > 1 && (
                        <Tag type="red" size="sm" style={{ marginInlineStart: 6 }}>arrastra a {destinatarios.length}</Tag>
                      )}
                    </td>
                    <td>{g.privilege}</td>
                    <td className={styles.plainTableMuted}>{paqueteNombre.get(g.catalog_role_id) ?? g.catalog_role_id}</td>
                    <td className={styles.plainTableMuted}>{fmtDate(g.created_at)}</td>
                    <td>
                      <OverflowMenu size="sm" aria-label={`Acciones de ${g.privilege}`} flipped>
                        <OverflowMenuItem itemText="Revocar" isDelete onClick={() => setRevokeTarget(g)} />
                      </OverflowMenu>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {grantOpen && (
        <Modal
          open
          modalHeading="Grant access"
          primaryButtonText={conceder.isPending ? 'Concediendo…' : 'Grant'}
          secondaryButtonText="Cancel"
          primaryButtonDisabled={!puedeConceder}
          onRequestClose={() => setGrantOpen(false)}
          onRequestSubmit={enviar}
          onSecondarySubmit={() => setGrantOpen(false)}
        >
          <p className={styles.permModalIntro}>
            Elige un <strong>rol</strong> y qué puede hacer sobre <strong>{objectName}</strong>. Se concede a
            roles, nunca a personas — la gente entra en el rol desde Governance → Roles.
          </p>

          {error && (
            <InlineNotification kind="error" lowContrast hideCloseButton title="No se pudo conceder" subtitle={error} />
          )}

          <div className={styles.permModalFields}>
            <Select id="grant-role" labelText="Rol" value={rol} onChange={(e) => setRol(e.target.value)}>
              <SelectItem value="" text="Selecciona un rol" />
              {(roles.data ?? []).map((r) => (
                <SelectItem key={r.id} value={r.name} text={r.name} />
              ))}
            </Select>

            <Select id="grant-privilege" labelText="Privilegio" value={privilegio} onChange={(e) => setPrivilegio(e.target.value)}>
              <SelectItem value="" text="Selecciona un privilegio" />
              {privilegiosPosibles.map((p) => (
                <SelectItem key={p} value={p} text={p} />
              ))}
            </Select>

            {yaConcedido && (
              <p className={styles.permModalHint}>{rol} ya tiene este privilegio sobre {objectName}.</p>
            )}
          </div>
        </Modal>
      )}

      {revokeTarget && (
        <Modal
          open
          danger
          modalHeading="¿Revocar acceso?"
          primaryButtonText="Revocar"
          secondaryButtonText="Cancelar"
          primaryButtonDisabled={revocar.isPending}
          onRequestClose={() => setRevokeTarget(null)}
          onRequestSubmit={async () => { await revocar.mutateAsync(revokeTarget); setRevokeTarget(null); }}
          onSecondarySubmit={() => setRevokeTarget(null)}
        >
          <p>
            <strong>{(rolDePaquete.get(revokeTarget.catalog_role_id) ?? ['(sin rol)']).join(', ')}</strong> perderá{' '}
            <strong>{revokeTarget.privilege}</strong> sobre {objectName}.
            {(rolDePaquete.get(revokeTarget.catalog_role_id) ?? []).length > 1
              && ' ⚠️ El paquete lo comparten varios roles: lo perderán todos.'}
          </p>
        </Modal>
      )}
    </div>
  );
}
