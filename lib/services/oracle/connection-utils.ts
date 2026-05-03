// ═══════════════════════════════════════════════════════════════════
// lib/services/oracle/connection-utils.ts — Fase 26 (TNS parser DRY)
//
// Shared connection-string utilities para Oracle. Pre-Fase 26, las
// funciones `parseTNSDescriptor` + `tnsToEasyConnect` estaban duplicadas
// idénticamente entre:
//   · `lib/services/oracle/schema.ts`  (handshake schema layer)
//   · `lib/workers/adapters/database/oracle-adapter.ts`  (polling worker)
//
// Mismo regex, mismo lógica, ~40 LOC × 2 = 80 LOC duplicados. Refactor
// extract a este módulo neutral consumido por ambos lados — single source
// of truth, drift prevention.
//
// Parser scope
// ────────────
// Oracle Cloud (ATP/ADW) entrega TNS descriptors largos como:
//   (DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(HOST=adb.us-ashburn-1.oraclecloud.com)
//   (PORT=1522))(CONNECT_DATA=(SERVICE_NAME=db123_high.adb.oraclecloud.com)))
//
// El thin driver `oracledb` puede rechazarlos (NJS-515). Pattern: detect
// error → parse descriptor → fallback a Easy Connect Plus
// `tcps://host:port/service` que SIEMPRE funciona — proven in production.
//
// El parser es defensive (regex-only, no AST); cualquier input raro
// returns null → caller usa el connection string original sin transform.
// ═══════════════════════════════════════════════════════════════════

export interface ParsedTNS {
  host:        string;
  port:        number;
  serviceName: string;
  protocol:    string;
}

/**
 * Extrae host/port/service_name/protocol de un TNS descriptor.
 *
 * Returns null si:
 *   · input no es string
 *   · descriptor falta host/port/service_name (componentes mandatory)
 *   · regex parse arroja exception
 *
 * Defaults `protocol = 'tcps'` cuando no especificado (Oracle Cloud default).
 */
export function parseTNSDescriptor(tns: string): ParsedTNS | null {
  if (typeof tns !== 'string') return null;
  try {
    const normalized = tns.replace(/\s+/g, '').toLowerCase();
    const hostMatch = normalized.match(/\(host=([^)]+)\)/);
    if (!hostMatch) return null;
    const portMatch = normalized.match(/\(port=(\d+)\)/);
    if (!portMatch) return null;
    const serviceMatch = normalized.match(/\(service_name=([^)]+)\)/);
    if (!serviceMatch) return null;
    const protocolMatch = normalized.match(/\(protocol=([^)]+)\)/);
    return {
      host:        hostMatch[1]!,
      port:        parseInt(portMatch[1]!, 10),
      serviceName: serviceMatch[1]!,
      protocol:    protocolMatch?.[1] ?? 'tcps',
    };
  } catch {
    return null;
  }
}

/**
 * Convierte un TNS descriptor a Easy Connect Plus
 * (`tcps://host:port/service_name`).
 *
 * Returns null cuando:
 *   · input no es string
 *   · no empieza por `(description` (no es TNS)
 *   · `parseTNSDescriptor` falla
 *
 * Caller usa el original cuando null, fallback a este resultado cuando
 * el original throws driver-level error (NJS-515 retry pattern).
 */
export function tnsToEasyConnect(connectionString: string): string | null {
  if (typeof connectionString !== 'string') return null;
  const trimmed = connectionString.trim();
  if (!trimmed.toLowerCase().startsWith('(description')) return null;
  const parsed = parseTNSDescriptor(trimmed);
  if (!parsed) return null;
  return `${parsed.protocol}://${parsed.host}:${parsed.port}/${parsed.serviceName}`;
}
