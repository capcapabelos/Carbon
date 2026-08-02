// app/api/semantic/alerts/route.ts
// ═══════════════════════════════════════════════════════════════════
// La lista de «Alertas de Observabilidad» de OpenMetadata.
//   GET → { rows, total }
//
// Detrás: `GET /api/v1/events/subscriptions?alertType=Observability`
// (`getAllAlerts` con el filtro que aplica su ObservabilityAlertsPage).
//
// ── Dos filtros que no son cosméticos ────────────────────────────────
// 1. `alertType=Observability`. Sin él salen TAMBIÉN las alertas de
//    notificación —cambios de metadata, tareas, conversaciones—, que viven en
//    otra pantalla de OM. Mezclarlas aquí haría creer que hay alertas de
//    calidad configuradas cuando no las hay.
// 2. `provider !== 'system'`. OM crea suscripciones propias para su
//    funcionamiento interno; su UI las esconde y aquí también. Un usuario no
//    puede editarlas ni le dicen nada.
//
// ⚠️ MEDIDO en la instancia viva (2026-08-02): las DOS suscripciones que hay
// son `ActivityFeedAlert` (alertType `ActivityFeed`) y `WorkflowEventConsumer`
// (`GovernanceWorkflowChangeEvent`), las dos con `provider: system`. O sea:
// CERO alertas de observabilidad, y las dos que se veían antes eran fontanería
// interna de OM. La pantalla anterior las listaba como si fueran del usuario —
// justo lo que estos dos filtros arreglan. Una lista vacía aquí es la verdad.
//
// Esta ruta REEMPLAZA el trozo de alertas que servía
// `api/semantic/observability`: aquélla las traía sin filtrar y sin paginar
// porque era un resumen; ésta es la pantalla.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { listEventSubscriptions, openMetadataStatus, OpenMetadataError } from '@/lib/semantic/openmetadata/client';

export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const status = openMetadataStatus();
  if (!status.enabled) {
    return NextResponse.json({ disabled: status.reason, rows: [], total: 0, error: null });
  }

  try {
    const res = await listEventSubscriptions({ limit: 100, alertType: 'Observability' });
    const rows = (res.data ?? []).filter(a => a.provider !== 'system');

    return NextResponse.json({
      disabled: null,
      // El total es el de las visibles, no el `paging.total` de OM — que
      // cuenta también las del sistema que acabamos de esconder.
      total: rows.length,
      error: null,
      rows: rows.map(a => ({
        id: a.id,
        name: a.displayName || a.name,
        fqn: a.fullyQualifiedName ?? null,
        description: a.description ?? null,
        enabled: a.enabled ?? false,
        // «Desencadenador» en su tabla = los recursos de la regla de filtrado.
        trigger: a.filteringRules?.resources ?? [],
        destinations: (a.destinations ?? []).map(d => d.type).filter(Boolean),
      })),
    });
  } catch (e) {
    const msg = e instanceof OpenMetadataError ? `${e.status}: ${e.message}` : String(e);
    return NextResponse.json({ disabled: null, rows: [], total: 0, error: msg });
  }
}
