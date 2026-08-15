// app/(app)/[slug]/catalog/governance/roles/RoleFormModal.tsx
//
// Crear un `principal_role`, o mirar los paquetes que tiene atados.
//
// ── ⭐ LO QUE ESTE FORMULARIO NO PIDE, Y POR QUÉ ────────────────────
// **No hay selector de privilegios**, y no es una simplificación de la UI: es que un
// `principal_role` no tiene privilegios. Los tiene el PAQUETE (`catalog_role`), y cada
// grant va sobre un securable concreto. Un checklist de privilegios aquí produciría una
// promesa que la base no puede guardar.
//
// **Tampoco hay «hereda de»**, que era lo que pedía la maqueta. En Polaris la herencia
// entre roles no existe: el mecanismo es el N:M con los paquetes, que es lo que permite
// definir un permiso una vez y prestarlo a varios equipos. Traducir uno por otro habría
// dibujado una jerarquía que el motor de decisión no aplica.
//
// ⇒ Lo que sí se autora aquí es lo que la tabla `principal_roles` guarda de verdad:
// **nombre y descripción**. Nada más, porque nada más hay.
'use client';

import { useMemo, useState } from 'react';
import { Modal, TextInput, TextArea, InlineNotification, Tag } from '@carbon/react';
import type { CatalogRole, CatalogRoleBinding, RolResuelto } from '@/lib/query/governance';
import styles from './roles.module.css';

interface Props {
  open: boolean;
  mode: 'create' | 'edit';
  initial: RolResuelto | null;
  paquetesDisponibles: CatalogRole[];
  bindings: CatalogRoleBinding[];
  onCancel: () => void;
  onCreated: (input: { name: string; description: string }) => Promise<void>;
}

export default function RoleFormModal({ open, mode, initial, paquetesDisponibles, bindings, onCancel, onCreated }: Props) {
  const [name, setName] = useState(initial?.role.name ?? '');
  const [description, setDescription] = useState(initial?.role.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // Cuántos roles comparten cada paquete: lo que decide si conceder ahí arrastra.
  const compartidoPor = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of bindings) m.set(b.catalog_role_id, (m.get(b.catalog_role_id) ?? 0) + 1);
    return m;
  }, [bindings]);

  const esCrear = mode === 'create';

  const submit = async (): Promise<void> => {
    const limpio = name.trim();
    if (!limpio) { setError('El nombre es obligatorio.'); return; }
    setEnviando(true);
    setError(null);
    try {
      await onCreated({ name: limpio, description: description.trim() });
    } catch (e) {
      // El motivo del servidor, tal cual: puede ser un nombre duplicado, una falta de
      // privilegio o un fallo del canje con el realm, y los tres se arreglan en sitios
      // distintos. Un «no se pudo crear» genérico los haría indistinguibles.
      setError((e as Error).message);
      setEnviando(false);
    }
  };

  return (
    <Modal
      open={open}
      modalHeading={esCrear ? 'Crear rol' : initial?.role.name ?? 'Rol'}
      primaryButtonText={esCrear ? 'Crear' : 'Cerrar'}
      secondaryButtonText={esCrear ? 'Cancelar' : undefined}
      primaryButtonDisabled={enviando || (esCrear && !name.trim())}
      onRequestClose={onCancel}
      onRequestSubmit={esCrear ? submit : onCancel}
      onSecondarySubmit={onCancel}
    >
      {error && (
        <InlineNotification kind="error" lowContrast hideCloseButton title="No se pudo guardar" subtitle={error} />
      )}

      {esCrear ? (
        <>
          <TextInput
            id="role-name"
            labelText="Nombre"
            placeholder="p. ej. data-stewards"
            helperText="Es el nombre que se escribe en un GRANT. Único dentro del workspace."
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <TextArea
            id="role-desc"
            labelText="Descripción"
            placeholder="Qué equipo o función es"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <InlineNotification
            kind="info"
            lowContrast
            hideCloseButton
            title="El rol nace sin permisos"
            subtitle="Un rol no lleva privilegios encima: se le atan paquetes, y los privilegios se conceden al paquete sobre un objeto concreto."
          />
        </>
      ) : (
        <>
          <p className={styles.subtitle}>{initial?.role.description || 'Sin descripción.'}</p>

          <h4 style={{ marginBlock: '1rem 0.5rem' }}>Paquetes atados</h4>
          {initial && initial.paquetes.length === 0 ? (
            <p className={styles.metaCell}>Ninguno — este rol no concede nada todavía.</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {initial?.paquetes.map((p) => {
                const n = compartidoPor.get(p.id) ?? 1;
                return (
                  <li key={p.id} style={{ marginBlockEnd: '0.5rem' }}>
                    <strong>{p.name}</strong>{' '}
                    {n > 1
                      ? <Tag type="red" size="sm">compartido con {n - 1} rol{n - 1 === 1 ? '' : 'es'}</Tag>
                      : <Tag type="green" size="sm">exclusivo</Tag>}
                    <div className={styles.metaCell}>{p.description || '—'}</div>
                  </li>
                );
              })}
            </ul>
          )}

          {initial && initial.arrastraA.length > 0 && (
            <InlineNotification
              kind="warning"
              lowContrast
              hideCloseButton
              title="Conceder aquí arrastra"
              subtitle={`Un GRANT en los paquetes de este rol también se lo daría a: ${initial.arrastraA.join(', ')}.`}
            />
          )}

          <h4 style={{ marginBlock: '1rem 0.5rem' }}>Paquetes disponibles</h4>
          <p className={styles.metaCell}>
            {paquetesDisponibles.length} en el workspace. Atar y desatar paquetes llega en el siguiente paso;
            hoy esta pantalla los LEE, y crear un rol ya escribe de verdad.
          </p>
        </>
      )}
    </Modal>
  );
}
