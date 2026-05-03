// ═══════════════════════════════════════════════════════════════════
// lib/services/sharepoint/index.ts — Fase 15.1
//
// Barrel re-export del schema layer SharePoint. Consumers (locator
// API routes, backend handshake adapter) importan desde aquí.
// ═══════════════════════════════════════════════════════════════════

export {
  getToken,
  listSites,
  listLists,
  getListSchema,
  sharepointTypeToNativeKey,
} from './schema';

export type {
  SharePointSiteInfo,
  SharePointListInfo,
  SharePointColumnInfo,
  SharePointListSchema,
  SharePointNativeType,
  ListSitesOptions,
  ListListsOptions,
  GetListSchemaOptions,
} from './schema';
