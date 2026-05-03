// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/contract-loader.ts
//
// Fase 9.1.2.0 — Async load + project. Combina la I/O de
// `loadActionType` (loader.ts) con la proyección pura de
// `toConnectorContract` (contract-artifact.ts) para devolver el
// artifact canónico de una versión específica.
//
// Este es el primer entry point que expone `ConnectorContract` al
// mundo real fuera del wrapper interno. Lo consumirán:
//   · API endpoint `/api/actiontypes/[id]/contract` (Fase 9.1.2.1)
//   · UI de versions / contract previews (Fase 9.1.3-4)
//   · cualquier capa futura que necesite hablar el lenguaje del
//     contract sin tocar `LoadedActionType` directamente
//
// Si `versionId` es undefined → carga la versión current (vía la
// chain de fallback existente en `loadActionType`: opts.versionId >
// record.current_version_id > record.config). El contract devuelto
// lleva `ref.versionId = null` solo en el fallback defensivo
// pre-backfill — útil para que UI consumers detecten anomalías.
// ═══════════════════════════════════════════════════════════════════

import { loadActionType } from './loader';
import { toConnectorContract, type ConnectorContract } from './contract-artifact';

export async function loadContractByVersion(
  actionTypeId: string,
  versionId?: string,
): Promise<ConnectorContract> {
  const loaded = await loadActionType(actionTypeId, { versionId });
  return toConnectorContract(loaded);
}
