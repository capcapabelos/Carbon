// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/index.ts — Fase 8.1
//
// Barrel side-effect-only. Importar este módulo registra TODOS los
// handshake adapters (backend) disponibles en el registry global.
// Cada adapter se auto-registra al import vía side-effect al final
// de su propio archivo.
//
// Este barrel es el ÚNICO entry point que los consumers deberían usar
// — eliminó el copy-paste de imports per-route que en Fase 7 dejó a
// AWS DynamoDB sin registrar en /api/handshake/{discover-schema,
// by-version} (Bug 1 del audit). Single source de mantenimiento.
//
// Cómo añadir un nuevo servicio
// ─────────────────────────────
//   1. Crear `./<service>.ts` con `register(<adapter>)` al final.
//   2. Añadir `import './<service>';` aquí abajo.
//   3. Ningún consumer (routes API, dispatcher, etc.) necesita cambiar.
//
// Espejo del patrón del UI registry barrel:
//   `lib/handshake/ui/adapters/index.ts`
// ═══════════════════════════════════════════════════════════════════

// Side-effect imports — cada uno registra su adapter en el registry.
import './airtable';
import './awsDynamoDb';
import './excel';
import './googleBigQuery';
import './googleSheets';
import './hubspot';
import './microsoftDynamics';
import './microsoftSql';
import './mysql';
import './oracle';
import './postgres';
import './quickbooks';
import './salesforce';
import './sharepoint';
import './stripe';
import './supabase';
import './telegram';
import './whatsapp';
import './woocommerce';

// Public re-exports — el resto del runtime consume estos.
export * from './types';
export * from './registry';
