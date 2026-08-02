'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// La sección «Alertas», entera.
// Origen: pages/ObservabilityAlertsPage/ObservabilityAlertsPage.tsx
//
// Estructura literal de la suya:
//   PageHeader «Alerta de Observabilidad» + subtítulo + botón Añadir
//   tabla: Nombre · Desencadenador · Descripción · Acciones
//
// ── Dos desviaciones, y las dos son a favor del usuario ──────────────
// 1. Se añade la columna **Estado** (Habilitada/Deshabilitada). Su tabla no la
//    tiene —hay que entrar al detalle de la alerta para verlo—, pero la vista
//    que Carbon ya servía sí la enseñaba, y quitarla al portar habría sido una
//    regresión. Es la primera pregunta que se le hace a una alerta.
// 2. La columna **Acciones** se pinta pero inerte. Editar o borrar una
//    suscripción es escribir en OM, y el bot de Carbon sólo escribe
//    configuración (frontera N2-bis del runbook): un botón que devuelve 403 es
//    peor que uno que dice por qué no está.
//
// El «Desencadenador» son los recursos de la regla de filtrado
// (`filteringRules.resources`) — el mismo campo que enseña su tabla.
// ═══════════════════════════════════════════════════════════════════
import { Button, Card } from 'antd';
import React, { useCallback, useEffect, useState } from 'react';
import { S } from './TestCasesTab';
import { GREEN_3 } from './constants';

interface Row {
  id?: string;
  name: string;
  fqn: string | null;
  description: string | null;
  enabled: boolean;
  trigger: string[];
  destinations: string[];
}

interface Payload { disabled: string | null; rows: Row[]; total: number; error: string | null }

export default function ObservabilityAlertsView() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/semantic/alerts');
      setData(res.ok ? await res.json() : null);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rows = data?.rows ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card>
        <div style={S.header}>
          <div>
            <h2 style={S.title}>Alerta de Observabilidad</h2>
            <p style={{ ...S.subtitle, marginBottom: 0 }}>
              Manténgase actualizado con alertas oportunas utilizando webhooks.
            </p>
          </div>
          <Button type="primary" disabled
                  title="Crear una alerta es escribir en OpenMetadata; el bot de Carbon sólo escribe configuración (frontera N2-bis)">
            Añadir Alerta
          </Button>
        </div>
      </Card>

      <Card>
        {data?.disabled && <p style={S.muted}>Catálogo no conectado — {data.disabled}</p>}
        {data?.error && <p style={{ ...S.muted, color: '#F24822' }}>No disponible — {data.error}</p>}

        <div style={{ overflowX: 'auto' }}>
          <table style={S.table}>
            <thead>
              <tr>
                <th style={S.th}>Nombre</th>
                <th style={S.th}>Desencadenador</th>
                <th style={S.th}>Destino</th>
                <th style={S.th}>Descripción</th>
                <th style={S.th}>Estado</th>
                <th style={S.th}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={6} style={S.empty}>Cargando…</td></tr>}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={6} style={S.empty}>No hay alertas de observabilidad configuradas.</td></tr>
              )}
              {!loading && rows.map(r => (
                <tr key={r.fqn ?? r.id ?? r.name}>
                  <td style={S.td}>{r.name}</td>
                  <td style={{ ...S.td, ...S.mono }}>{r.trigger.length ? r.trigger.join(', ') : '--'}</td>
                  <td style={S.td}>{r.destinations.length ? r.destinations.join(', ') : '--'}</td>
                  <td style={S.td}>{r.description || '--'}</td>
                  <td style={S.td}>
                    <span style={{
                      ...S.badge,
                      color: r.enabled ? GREEN_3 : '#8b949e',
                      background: r.enabled ? `${GREEN_3}22` : 'rgba(139,148,158,0.13)',
                      border: `1px solid ${r.enabled ? `${GREEN_3}55` : 'rgba(139,148,158,0.35)'}`,
                    }}>
                      {r.enabled ? 'Habilitada' : 'Deshabilitada'}
                    </span>
                  </td>
                  <td style={S.td}
                      title="Editar o borrar una alerta es escribir en OpenMetadata; el bot de Carbon sólo escribe configuración (frontera N2-bis)">
                    --
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p style={{ ...S.muted, marginTop: 10 }}>
          {data?.total ?? 0} en total. El alta y la edición viven en OpenMetadata: son un
          formulario propio y, además, escritura de metadata — que el bot de Carbon no tiene.
        </p>
      </Card>
    </div>
  );
}
