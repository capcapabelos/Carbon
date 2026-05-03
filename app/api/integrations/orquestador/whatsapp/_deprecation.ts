// ═══════════════════════════════════════════════════════════════════
// _deprecation.ts — shared marker para las 6 rutas orquestador whatsapp.
//
// Fase 28.5: estas rutas duplicaban funcionalidad del executor handshake
// (Fase 28.4). Mantenemos como back-compat un release; remoción Fase 29+.
//
// Cada ruta debería:
//   1. Importar `DEPRECATION_HEADERS` y spread en el response init
//   2. Loggear `markDeprecated('<route-name>')` una vez por request
//
// Sunset target: 2026-09-30 (~5 meses post-Fase 28 cierre 2026-04-30,
// paridad con Telegram 23.5 / Supabase 22.5 patrón cross-service)
// ═══════════════════════════════════════════════════════════════════

export const DEPRECATION_HEADERS = {
  'Deprecation':            'true',
  'Sunset':                 'Wed, 30 Sep 2026 00:00:00 GMT',
  'Link':                   '</api/handshake/sign>; rel="successor-version"',
  'X-Deprecation-Notice':   'Use the WhatsApp Business Cloud handshake adapter (Fase 28.2). This endpoint will be removed in Fase 29+.',
} as const;

const loggedThisRuntime = new Set<string>();

/**
 * Log deprecation warning ONCE per route per process. Cheap idempotent
 * console.warn — los logs muestran el route name + sunset date, útil
 * para detectar callers en producción antes de la remoción.
 */
export function markDeprecated(routeName: string): void {
  if (loggedThisRuntime.has(routeName)) return;
  loggedThisRuntime.add(routeName);
  // eslint-disable-next-line no-console
  console.warn(
    `[deprecated] /api/integrations/orquestador/whatsapp/${routeName} — ` +
    `use the WhatsApp handshake adapter instead. Sunset: 2026-09-30.`,
  );
}
