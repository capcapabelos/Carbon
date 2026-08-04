// components/workspace/tabs/organization/StorageSection.tsx
/**
 * Storage — el espacio de datos de la organización.
 *
 * La pestaña Organization contestaba **quién entra** (miembros, roles, grupos).
 * Le faltaba la otra mitad de lo que pregunta un cliente empresarial: **dónde
 * viven mis bytes y quién más los puede leer**. Esto es esa mitad.
 *
 * ── ⭐ LA REGLA DE ESTA PANTALLA: NO PROMETER AISLAMIENTO ──────────────
 * Hay tres estados y son tres palabras distintas a propósito:
 *
 *   · sin espacio  — las tablas viven en el bucket COMPARTIDO con las demás
 *                    organizaciones. Es el estado de todas hoy.
 *   · reservado    — el bucket propio existe, pero las tablas siguen naciendo
 *                    en el compartido: falta el warehouse por organización.
 *   · aislado      — el dato está separado de verdad.
 *
 * Pintar un check verde en cuanto existe el bucket sería la clase de mentira
 * que un cliente descubre en una auditoría y no en una demo. El estado lo
 * calcula el servidor (`/api/organization/storage`), no este componente.
 *
 * ── Y LA REGIÓN NO SE PUEDE CAMBIAR ───────────────────────────────────
 * Cambiarla es copiar objetos y re-registrar tablas. Por eso se elige en un
 * paso explícito, con el aviso delante, y no hay botón de editar después.
 */

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Database, Globe, Loader2, ShieldCheck } from 'lucide-react';
import styles from './organization.module.css';

type Estado = 'sin-espacio' | 'reservado' | 'aislado';

interface RegionOption { value: string; label: string }

interface StorageState {
  bucket: string | null;
  estado: Estado;
  error: string | null;
  datasets: number;
  almacenamientoActual: string;
  regiones: RegionOption[];
}

const ESTADO_LABEL: Record<Estado, string> = {
  'sin-espacio': 'Almacenamiento compartido',
  reservado: 'Espacio reservado',
  aislado: 'Aislado',
};

/** El texto que dice la VERDAD de cada estado, sin adornos. */
const ESTADO_DESC: Record<Estado, string> = {
  'sin-espacio':
    'Las tablas de esta organización viven en el almacenamiento compartido, junto a las de otras organizaciones. El acceso está gobernado por la puerta del catálogo, pero el aislamiento es lógico, no físico.',
  reservado:
    'El espacio propio existe, pero las tablas todavía nacen en el almacenamiento compartido: falta conectar el catálogo a este espacio. Reservar no es aislar.',
  aislado:
    'El dato de esta organización vive en su propio espacio, separado del de las demás.',
};

export default function StorageSection({ isAdmin }: { isAdmin: boolean }) {
  const [state, setState] = useState<StorageState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [region, setRegion] = useState('');
  const [eu, setEu] = useState(false);

  const cargar = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/organization/storage');
      const j = await res.json();
      if (!res.ok) throw new Error(j?.message ?? 'No se pudo leer el estado del almacenamiento');
      setState(j as StorageState);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void cargar(); }, [cargar]);

  const crear = useCallback(async () => {
    if (!region) return;
    setCreating(true);
    try {
      const res = await fetch('/api/organization/storage', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ region, jurisdiction: eu ? 'eu' : 'default' }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.message ?? 'No se pudo crear el espacio');
      setState(j as StorageState);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreating(false);
    }
  }, [region, eu]);

  if (loading) {
    return (
      <div className={styles.panelInner}>
        <Loader2 size={16} className={styles.loader} /> Leyendo el estado del almacenamiento…
      </div>
    );
  }

  const s = state;

  return (
    <div className={styles.panelInner}>
      <div className={styles.panelTitle}>Espacio de datos</div>
      <div className={styles.panelHint}>
        Dónde viven los bytes de esta organización, en qué región, y bajo qué compromiso de
        residencia. Es la mitad de la gobernanza que no se resuelve con permisos.
      </div>

      {error && <div className={styles.errorMsg} style={{ marginTop: 12 }}>{error}</div>}

      {s && (
        <>
          {/* ── La tarjeta del espacio ── */}
          <div className={styles.storageCard}>
            <div className={styles.storageCardHead}>
              <Database size={16} />
              <div className={styles.storageCardTitle}>
                {s.bucket ?? 'Sin nombre acuñado'}
                <span
                  className={`${styles.storageChip} ${
                    s.estado === 'aislado' ? styles.storageChipOk : styles.storageChipWarn
                  }`}
                >
                  {ESTADO_LABEL[s.estado]}
                </span>
              </div>
            </div>

            <div className={styles.storageCardDesc}>{ESTADO_DESC[s.estado]}</div>

            <div className={styles.storageMeta}>
              <span><Globe size={12} /> Almacenamiento actual: <b>{s.almacenamientoActual}</b></span>
              <span><Database size={12} /> {s.datasets} tablas</span>
            </div>
          </div>

          {/* ── El alta, sólo si no hay espacio propio ── */}
          {s.estado === 'sin-espacio' && (
            <div className={styles.storageCard}>
              <div className={styles.storageCardTitle}>Crear el espacio propio</div>
              <div className={styles.panelHint}>
                Se crea un almacén dedicado para esta organización. A partir de ahí, sus datos
                dejan de compartir espacio con los de otras.
              </div>

              <div className={styles.infoBanner} style={{ marginTop: 14 }}>
                <AlertTriangle size={14} />
                <span>
                  <b>La región no se puede cambiar después.</b> Mover un espacio de región
                  significa copiar todos los objetos y volver a registrar las tablas. Elige
                  pensando en dónde están tus usuarios y qué exige tu contrato.
                </span>
              </div>

              <div style={{ marginTop: 14, display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <div>
                  <div className={styles.formLabel}>Región</div>
                  <select
                    className={styles.formSelect}
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    disabled={!isAdmin || creating}
                  >
                    <option value="">Elige una región…</option>
                    {s.regiones.map((r) => (
                      <option key={r.value} value={r.value}>{r.label}</option>
                    ))}
                  </select>
                </div>

                <label className={styles.storageCheck}>
                  <input
                    type="checkbox"
                    checked={eu}
                    onChange={(e) => setEu(e.target.checked)}
                    disabled={!isAdmin || creating}
                  />
                  <span>
                    <ShieldCheck size={12} /> Residencia europea
                    <em className={styles.formLabelHint}>
                      Compromiso legal de que los objetos no salen de la UE. Es distinto de la
                      región: la región dice dónde están; esto dice dónde <b>pueden</b> estar.
                    </em>
                  </span>
                </label>

                <button
                  className={styles.primaryBtn}
                  onClick={() => void crear()}
                  disabled={!isAdmin || !region || creating}
                >
                  {creating ? 'Creando…' : 'Crear espacio'}
                </button>
              </div>

              {!isAdmin && (
                <div className={styles.panelHint} style={{ marginTop: 10 }}>
                  Sólo un administrador de la organización puede crear el espacio: es una
                  decisión de región, residencia y coste, y no se deshace.
                </div>
              )}
            </div>
          )}

          {/* ── Lo que falta para que «reservado» sea «aislado» ── */}
          {s.estado === 'reservado' && (
            <div className={styles.infoBanner} style={{ marginTop: 14 }}>
              <AlertTriangle size={14} />
              <span>
                El espacio está creado pero <b>todavía no recibe datos</b>. Las tablas nuevas
                siguen naciendo en el almacenamiento compartido hasta que el catálogo apunte
                aquí. No hay nada que hacer desde esta pantalla: es trabajo de plataforma.
              </span>
            </div>
          )}

          {s.error && (
            <div className={styles.panelHint} style={{ marginTop: 12 }}>
              No se pudo comprobar el estado en el proveedor: {s.error}
            </div>
          )}
        </>
      )}
    </div>
  );
}
