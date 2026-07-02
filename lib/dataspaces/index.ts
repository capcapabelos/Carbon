/**
 * Módulo Dataspaces (Gaia-X/IDSA sobre EDC) — barrel export.
 * Ver docs/dataspaces/ para el charter y los approaches por fase.
 */
export {
  EdcManagementClient,
  getEdcClientFromEnv,
  DEFAULT_QUERY_SPEC,
} from './edc-client';
export type {
  EdcClientOptions,
  JsonLd,
  IdResponse,
  NegotiationView,
  TransferView,
  EdrDataAddress,
} from './edc-client';
