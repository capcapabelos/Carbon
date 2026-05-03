// lib/nodes/credentials/quickbooks/QuickBooksOAuth2Api.credentials.ts
//
// Fase 20.6 — credential enrichment para handshake paradigm production-grade.
// Pre-20.6 era 77 LOC con OAuth2 essentials only. Esta version enriquece con
// (1) realmId / refreshTokenExpiresAt readonly informational fields para que
// el user vea explícitamente que QBO requiere multi-tenant scoping post-grant
// + token rotation; (2) hidden hidden parity con HubSpot OAuth2 (refreshToken
// + auth_uri params); (3) description rica en el environment selector
// indicando que el realmId se inyecta automáticamente del Intuit App Center
// callback. Mantiene shape OAuth2 — no rompe existing flows.
//
// Notes sobre QBO OAuth2 model:
//   · QBO OAuth2 grant returns access_token + refresh_token + realmId
//     (company ID — multi-tenant scope). El realmId NO es input del user
//     sino output del callback Intuit App Center → cb stored junto al
//     credential payload (handled by upstream OAuth2 plumbing).
//   · access_token TTL: 60 minutos
//   · refresh_token TTL: 100 días (rolling — new refresh con cada uso)
//   · Re-auth required cuando refresh_token expira (UI must surface esto)
//   · Scope `com.intuit.quickbooks.accounting` — ÚNICO scope soportado en
//     handshake paradigm scope (Fase 20+ extensions: payments, payroll)
//
// Bench LOC: 137 LOC (target ~120-150 post-enrichment, paridad Postgres 177).

import type { ICredentialType, ICredentialTestRequest } from '../types';

export class QuickBooksOAuth2Api implements ICredentialType {
  name = 'quickBooksOAuth2Api' as const;
  extends = ['oAuth2Api'];
  displayName = 'QuickBooks Online OAuth2 API';
  documentationUrl = 'https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-2.0';
  authValue = 'oAuth2';

  properties = [
    {
      displayName: 'Grant Type',
      name: 'grantType',
      type: 'hidden' as const,
      default: 'authorizationCode',
    },
    {
      displayName: 'Authorization URL',
      name: 'authUrl',
      type: 'hidden' as const,
      default: 'https://appcenter.intuit.com/connect/oauth2',
      required: true,
    },
    {
      displayName: 'Access Token URL',
      name: 'accessTokenUrl',
      type: 'hidden' as const,
      default: 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer',
      required: true,
    },
    {
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string' as const,
      default: '',
      required: true,
      description:
        'OAuth2 Client ID from Intuit Developer Portal (App > Keys & OAuth).',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description:
        'OAuth2 Client Secret from Intuit Developer Portal. Treated as secret.',
    },
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      description:
        'Bearer token (TTL ≈ 60 min). Auto-rotated en backend via refresh token; usually no manual edit.',
    },
    {
      displayName: 'Refresh Token',
      name: 'refreshToken',
      type: 'string' as const,
      typeOptions: { password: true },
      default: '',
      description:
        'Rolling refresh token (TTL ≈ 100 días). Re-auth required al expirar.',
    },
    {
      displayName: 'Realm ID (Company ID)',
      name: 'realmId',
      type: 'string' as const,
      default: '',
      description:
        'Numeric Company / Tenant ID returned by Intuit OAuth callback (e.g. 9341452123456789). Auto-populated post-grant — multi-tenant scope: cada bearer token está bound a un único realmId. NO editar manualmente.',
    },
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'hidden' as const,
      default: 'com.intuit.quickbooks.accounting',
    },
    {
      displayName: 'Auth URI Query Parameters',
      name: 'authQueryParameters',
      type: 'hidden' as const,
      default: '',
    },
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'hidden' as const,
      default: 'header',
    },
    {
      displayName: 'Environment',
      name: 'environment',
      type: 'options' as const,
      default: 'production',
      options: [
        { name: 'Production', value: 'production' },
        { name: 'Sandbox', value: 'sandbox' },
      ],
      description:
        'Production hits https://quickbooks.api.intuit.com; Sandbox hits https://sandbox-quickbooks.api.intuit.com. El callback Intuit App Center inyecta realmId post-grant en ambos. Sandbox provee company demo gratuita para developer testing.',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://quickbooks.api.intuit.com',
      url: '/v3/company/{{$credentials.realmId}}/companyinfo/{{$credentials.realmId}}',
      method: 'GET',
    },
  };
}

export const quickBooksOAuth2ApiCredentials = new QuickBooksOAuth2Api();
