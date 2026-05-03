// lib/nodes/credentials/supabase/SupabaseApi.credentials.ts
//
// Fase 22.5 — credential enrichment para handshake paradigm production-grade.
// Pre-22.5 era 55 LOC con host + serviceRole básico. Esta version enriquece con
// (1) `anonKey` opcional para RLS-respecting client ops (separable del
// service_role bypass), (2) `defaultSchema` opcional para projects que operan
// en schema diferente de 'public' (storage/graphql_public/custom), (3)
// descriptions ricas explicando service_role vs anon distinción crítica, (4)
// ICredentialTestRequest apunta a `/rest/v1/` (PostgREST OpenAPI 2.0 root —
// devuelve swagger doc completo, valida key + schema access en single call).
//
// Notes sobre Supabase credential model:
//   · API key model (NO OAuth) — keys son JWTs con role claim baked in:
//       service_role  → bypass RLS, full DB access (DANGEROUS — server-only)
//       anon          → respect RLS policies, public-safe
//       authenticated → respect RLS + user JWT claims
//     Handshake paradigma usa SOLO service_role (server-side, no UI exposure).
//   · Project URL: `https://<ref>.supabase.co` — el `<ref>` (project subdomain)
//     identifica el tenant; spoof detection en schema layer Fase 22.1 valida
//     `spec.host === extractHostname(creds.host)` (cross-tenant abuse defense).
//   · Schema scoping vía `Accept-Profile` header (read) + `Content-Profile`
//     header (write). Default 'public' si no se especifica.
//   · NO multi-statement risk — PostgREST endpoints atómicos por table-resource.
//     NO injection guard module necesario (vs PG/MSSQL/MySQL/Oracle).
//   · Rotation: keys rotables vía Supabase Dashboard. Cambiar service_role
//     invalida ALL handshakes — re-discover schema obligatorio.
//
// Bench LOC: ~125 LOC (target ~120-150, paridad QB 137 / Stripe 122).

import type { ICredentialType, INodeProperties, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class SupabaseApi implements ICredentialType {
  name = 'supabaseApi';
  displayName = 'Supabase API';
  documentationUrl = 'https://supabase.com/docs/guides/api';

  authValue = 'serviceRole';

  properties: INodeProperties[] = [
    {
      displayName: 'Host',
      name: 'host',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'https://your_project.supabase.co',
      description:
        'Supabase project URL (formato: `https://<project_ref>.supabase.co`). El `<project_ref>` ' +
        'identifica el tenant; cross-tenant spoof detection valida que el host del response coincida ' +
        '(Fase 22.1 schema layer). Encuentra el URL en Supabase Dashboard → Project Settings → API. ' +
        'NO incluyas trailing path (ej. `/rest/v1`) — el adapter lo agrega.',
    },
    {
      displayName: 'Service Role Secret',
      name: 'serviceRole',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description:
        'Service role JWT key — formato `eyJhbGciOiJIUzI1NiJ9.<payload>.<signature>`. ' +
        '**CRITICAL**: bypasses Row-Level Security (RLS) policies — full DB access. Server-side ONLY, ' +
        'NUNCA exponer en cliente/UI/logs. Encuentra en Supabase Dashboard → Project Settings → API → ' +
        '"service_role secret". NO usar el `anon` key aquí (respect RLS, not enough access para ' +
        'handshake operations). Rotación invalida TODOS los handshakes — re-discover schema obligatorio.',
    },
    {
      displayName: 'Anon Public Key',
      name: 'anonKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      placeholder: 'eyJhbGc... (optional)',
      description:
        'Optional anon JWT key — respect RLS policies. Not used by handshake executor (server-side ' +
        'requiere service_role bypass), pero útil para RLS testing en development o future ' +
        'authenticated-context scenarios. Vacío = solo service_role usado. Encuentra en Supabase ' +
        'Dashboard → Project Settings → API → "anon public".',
    },
    {
      displayName: 'Default Schema',
      name: 'defaultSchema',
      type: 'string',
      default: 'public',
      placeholder: 'public',
      description:
        'Default PostgREST schema cuando handshake no especifica uno (formato: identifier 1-63 chars). ' +
        '`public` es Supabase default. Otros schemas (`storage`, `graphql_public`, custom) requieren ' +
        'opt-in vía PostgREST `db-schemas` config (Supabase Dashboard → API Settings → Exposed schemas). ' +
        'Schema scoping per-call vía `Accept-Profile`/`Content-Profile` headers.',
    },
    {
      displayName:
        'Service role bypasses Row-Level Security. Use it ONLY in server-side, trusted environments — ' +
        'never expose in client code, public APIs, or logs.',
      name: 'serviceRoleNotice',
      type: 'notice',
      default: '',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        apikey: '={{$credentials.serviceRole}}',
        Authorization: '=Bearer {{$credentials.serviceRole}}',
      },
    },
  };

  // Preflight against `/rest/v1/` — devuelve OpenAPI 2.0 doc completo.
  // Dual purpose: valida key authenticity + schema layer accessibility.
  // Mismo endpoint que el tester Fase 22.5 usa via getOpenAPISpec.
  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.host}}/rest/v1',
      url: '/',
      method: 'GET',
      headers: {
        apikey: '={{$credentials.serviceRole}}',
        Authorization: '=Bearer {{$credentials.serviceRole}}',
        Accept: 'application/openapi+json, application/json',
      },
    },
  };
}

export const supabaseApiCredentials = new SupabaseApi();
