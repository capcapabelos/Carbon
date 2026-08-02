'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// La sección «Biblioteca de Pruebas», entera. Con ella el chasis queda
// completo: cero iframes.
//
// Origen: pages/TestLibrary/TestLibraryPage.tsx
//       + components/TestLibrary/TestDefinitionList/TestDefinitionList.component.tsx
//
// Estructura literal de la suya:
//   PageHeader «Reglas de calidad de datos» + subtítulo + botón Añadir
//   filtros rápidos: Tipo de entidad · Plataformas de prueba
//   tabla: Nombre · Descripción · Tipo de entidad · Plataformas · Habilitado ·
//          Acciones
//
// ── Qué son estas filas ──────────────────────────────────────────────
// No son pruebas ejecutadas: son las REGLAS disponibles, el vocabulario con el
// que se escriben las pruebas que listan las otras secciones. Es la única
// sección del port con datos de fábrica desde el minuto uno — la instancia
// trae 25, todas `provider: system`.
//
// ── Tres desviaciones ────────────────────────────────────────────────
// 1. Tres columnas de más —Dimensión, Parámetros, Origen—. Su tabla no las
//    tiene y son justo lo que hace útil un catálogo de reglas: con qué
//    dimensión cuenta (el puente con la tarjeta «Dimensiones de Datos»), qué
//    parámetros pide y si la escribió el sistema o una persona.
// 2. `Habilitado` es una etiqueta, no un interruptor: cambiarlo es un PATCH
//    sobre metadata y el bot de Carbon no escribe metadata (N2-bis).
// 3. La paginación es por CURSOR, no por número de página: es lo que da la
//    API. Se guarda la pila de cursores para poder retroceder; con cursores
//    no se puede saltar a la página 7 ni saber cuántas hay, y fingirlo sería
//    inventarse una navegación que la API no sostiene.
// ═══════════════════════════════════════════════════════════════════
import { Button, Card } from 'antd';
import React, { useCallback, useEffect, useState } from 'react';
import { Select, S } from './TestCasesTab';
import { GREEN_3 } from './constants';

interface Row {
  id?: string;
  name: string;
  fqn: string | null;
  description: string | null;
  entityType: string | null;
  platforms: string[];
  enabled: boolean;
  dimension: string | null;
  parameters: string[];
  provider: string | null;
}

interface Payload {
  disabled: string | null; rows: Row[]; total: number;
  nextCursor: string | null; error: string | null;
}

/** `TEST_DEFINITION_FILTERS` — los dos filtros rápidos de su barra.
 *  ⚠️ Los valores van en MAYÚSCULAS: son los del enum `EntityType`, y la API
 *  distingue (`table` en minúscula devuelve 0 filas sin quejarse). */
const ENTITY_OPTIONS = [
  { label: 'Todo', value: '' },
  { label: 'Tabla', value: 'TABLE' },
  { label: 'Columna', value: 'COLUMN' },
];
/** `TEST_CASE_PLATFORM_OPTION` — sin traducir, son nombres de herramienta. */
const PLATFORM_OPTIONS = [
  { label: 'Todo', value: '' },
  ...['dbt', 'Deequ', 'GreatExpectations', 'OpenMetadata', 'Other', 'Soda'].map(v => ({ label: v, value: v })),
];

const ENTITY_LABELS: Record<string, string> = { TABLE: 'Tabla', COLUMN: 'Columna' };

const PAGE_SIZE = 25;

export default function TestLibraryView() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [entityType, setEntityType] = useState('');
  const [platform, setPlatform] = useState('');
  // Pila de cursores: `[]` es la primera página; cada avance apila el cursor
  // con el que se pidió la siguiente, y retroceder es desapilar. Es la única
  // forma de tener «anterior» con una API de cursor hacia delante.
  const [cursors, setCursors] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ pageSize: String(PAGE_SIZE) });
      const after = cursors[cursors.length - 1];
      if (after) qs.set('after', after);
      if (entityType) qs.set('entityType', entityType);
      if (platform) qs.set('platform', platform);
      const res = await fetch(`/api/semantic/test-definitions?${qs}`);
      setData(res.ok ? await res.json() : null);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [cursors, entityType, platform]);
  useEffect(() => { void load(); }, [load]);

  /** Cambiar un filtro vuelve a la primera página: el cursor de la página 3
   *  del listado sin filtrar no significa nada en el listado filtrado. */
  const changeFilter = (set: (v: string) => void) => (v: string) => { setCursors([]); set(v); };

  const rows = data?.rows ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card>
        <div style={S.header}>
          <div>
            <h2 style={S.title}>Reglas de calidad de datos</h2>
            <p style={{ ...S.subtitle, marginBottom: 0 }}>
              Administre y configure definiciones de prueba para reglas de calidad de datos.
            </p>
          </div>
          <Button type="primary" disabled
                  title="Crear una definición de prueba es escribir metadata en OpenMetadata; el bot de Carbon sólo escribe configuración (frontera N2-bis)">
            Añadir Definición de prueba
          </Button>
        </div>
      </Card>

      <div style={S.filters}>
        <Select label="Tipo de entidad" value={entityType} options={ENTITY_OPTIONS}
                onChange={changeFilter(setEntityType)} />
        <Select label="Plataformas de prueba" value={platform} options={PLATFORM_OPTIONS}
                onChange={changeFilter(setPlatform)} />
      </div>

      <Card>
        {data?.disabled && <p style={S.muted}>Catálogo no conectado — {data.disabled}</p>}
        {data?.error && <p style={{ ...S.muted, color: '#F24822' }}>No disponible — {data.error}</p>}

        <div style={{ overflowX: 'auto' }}>
          <table style={S.table}>
            <thead>
              <tr>
                <th style={S.th}>Nombre</th>
                <th style={S.th}>Descripción</th>
                <th style={S.th}>Tipo de entidad</th>
                <th style={S.th}>Plataformas de prueba</th>
                <th style={S.th}>Dimensión</th>
                <th style={S.th}>Parámetros</th>
                <th style={S.th}>Origen</th>
                <th style={S.th}>Habilitado</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={8} style={S.empty}>Cargando…</td></tr>}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={8} style={S.empty}>No hay datos disponibles.</td></tr>
              )}
              {!loading && rows.map(r => (
                <tr key={r.fqn ?? r.id ?? r.name}>
                  <td style={S.td} title={r.fqn ?? ''}>{r.name}</td>
                  <td style={{ ...S.td, ...S.reason }} title={r.description ?? ''}>{r.description || '--'}</td>
                  <td style={S.td}>{r.entityType ? (ENTITY_LABELS[r.entityType] ?? r.entityType) : '--'}</td>
                  <td style={S.td}>{r.platforms.length ? r.platforms.join(', ') : '--'}</td>
                  <td style={S.td}>{r.dimension ?? '--'}</td>
                  <td style={{ ...S.td, ...S.mono }}>{r.parameters.length ? r.parameters.join(', ') : '--'}</td>
                  <td style={S.td}>{r.provider === 'system' ? 'Sistema' : (r.provider ?? '--')}</td>
                  <td style={S.td}>
                    <span style={{
                      ...S.badge,
                      color: r.enabled ? GREEN_3 : '#8b949e',
                      background: r.enabled ? `${GREEN_3}22` : 'rgba(139,148,158,0.13)',
                      border: `1px solid ${r.enabled ? `${GREEN_3}55` : 'rgba(139,148,158,0.35)'}`,
                    }}
                          title="Habilitar o deshabilitar una regla es escribir metadata en OpenMetadata; el bot de Carbon no puede (N2-bis)">
                      {r.enabled ? 'Sí' : 'No'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={S.pager}>
          <span style={S.muted}>{data?.total ?? 0} en total</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button type="button" style={S.pageBtn} disabled={cursors.length === 0 || loading}
                    onClick={() => setCursors(c => c.slice(0, -1))}>‹</button>
            <span style={{ fontSize: 12 }}>Página {cursors.length + 1}</span>
            <button type="button" style={S.pageBtn} disabled={!data?.nextCursor || loading}
                    onClick={() => setCursors(c => [...c, data!.nextCursor!])}>›</button>
          </span>
        </div>
      </Card>
    </div>
  );
}
