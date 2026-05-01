// ═══════════════════════════════════════════════════════════════════
// _deprecation.ts — shared marker para las 7 rutas orquestador telegram.
//
// Fase 23.5: estas rutas duplicaban funcionalidad del executor handshake
// (Fase 23.4). Mantenemos como back-compat un release; remoción Fase 24+.
//
// Cada ruta debería:
//   1. Importar `DEPRECATION_HEADERS` y spread en el response init
//   2. Loggear `markDeprecated('<route-name>')` una vez por request
//
// Sunset target: 2026-09-30 (~5 meses post-Fase 23 cierre 2026-04-30,
// paridad con Supabase Fase 22.5 patrón cross-service)
// ═══════════════════════════════════════════════════════════════════

export const DEPRECATION_HEADERS = {
  'Deprecation':            'true',
  'Sunset':                 'Wed, 30 Sep 2026 00:00:00 GMT',
  'Link':                   '</api/handshake/sign>; rel="successor-version"',
  'X-Deprecation-Notice':   'Use the Telegram handshake adapter (Fase 23.2). This endpoint will be removed in Fase 24+.',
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
    `[deprecated] /api/integrations/orquestador/telegram/${routeName} — ` +
    `use the Telegram handshake adapter instead. Sunset: 2026-09-30.`,
  );
}
