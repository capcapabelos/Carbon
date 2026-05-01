// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/version-pin.ts
//
// Fase 9.1.1.4 — Pure helper shared por los tres call-sites de version
// pinning. Lógica defensiva centralizada: typeof + non-empty check.
//
// Sites que la consumen:
//   · wrapper  (lib/executors/actiontype/index.ts)
//       resolvePinnedVersionId(request.parameters?.__actionTypeVersionId)
//   · worker   (lib/workers/canvas-execution-worker.ts)
//       resolvePinnedVersionId(node.data?.actionTypeVersionId)
//   · builder  (components/dashboard/canvas/body/CanvasBody.tsx)
//       resolvePinnedVersionId(nodeData.actionTypeVersionId) ??
//       resolvePinnedVersionId(nodeData.data?.actionTypeVersionId)
//
// Extraído para que cualquier endurecimiento futuro (e.g. validación
// UUID strict, telemetría de inputs malformados) tenga un único
// touchpoint.
// ═══════════════════════════════════════════════════════════════════

/**
 * Resuelve defensivamente un action_type version id pineado desde un
 * input untyped (JSONB del canvas, request params, palette drop).
 *
 * Retorna el string iff es `string` y non-empty. Cualquier otro tipo
 * (number, boolean, null, undefined, object, array) → undefined.
 *
 * Pure function, sin side effects. Safe para importar desde server
 * code (wrapper) y client code (builder) por igual.
 */
export function resolvePinnedVersionId(input: unknown): string | undefined {
  return typeof input === 'string' && input.length > 0 ? input : undefined;
}

/**
 * Resuelve defensivamente un action_type version number pineado.
 * Versions se numeran desde 1 monótonamente (action_type_versions
 * table), así que valores válidos = positive integers ≥ 1.
 *
 * Retorna el number iff es positive integer (rechaza 0, decimales,
 * NaN, Infinity, negativos, strings, null, etc).
 *
 * Sites consumidores:
 *   · builder    (CanvasBody.createNode) — extracción al drop / import
 *   · renderer   (N8nNodeRenderer)       — render del VersionBadge
 *
 * Pure, sin side effects. Client-safe (no I/O).
 */
export function resolvePinnedVersionNumber(input: unknown): number | undefined {
  return typeof input === 'number' && Number.isInteger(input) && input > 0
    ? input
    : undefined;
}
