// ═══════════════════════════════════════════════════════════════════
// app/api/executors/contracts/route.ts
//
// Fase 8.7 — Expone el mapa `{ serviceName: supportedContracts[] }`
// derivado del executor registry, para consumo client-side del
// ConnectorPicker.
//
// Sin este endpoint, el wizard solo conocía el contract derivado de
// la operation (deriveContractFromOperation), que puede producir un
// valor que el service no soporta (p.ej. redis/set → 'outbound',
// pero redis solo soporta ['governed']). Esto causa que el default
// quede en un contract inválido y que el wizard no skipee el step
// Mapping cuando debería.
//
// Leve + idempotente: no requiere auth (los nombres de services son
// públicos en la UI del wizard). Cacheable agresivamente en el client
// — el mapa solo cambia cuando se agregan services o se reclasifican
// (deploy boundary).
// ═══════════════════════════════════════════════════════════════════

import { NextResponse } from 'next/server';
import {
  listAllSupportedContracts,
  listAllDefaultContracts,
} from '@/lib/executors/registry';

// Fase 8.7/8.8 — forzamos dynamic + no-store para que el dev server
// siempre recompute el mapa desde el registry fresco. Cuando reclasificamos
// services en batch, el cache previo del endpoint mostraba la clasificación
// vieja aunque el código fuente ya estuviera actualizado.
export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Response shape
// ──────────────
// {
//   contracts: { [serviceName]: Contract[] },             // supportedContracts
//   defaults:  { [serviceName]: { [opKey]: Contract } },  // per-operation override
// }
export async function GET() {
  return NextResponse.json(
    {
      contracts: listAllSupportedContracts(),
      defaults:  listAllDefaultContracts(),
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
