// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/index.ts — Fase 5.10
//
// Barrel + side-effect entry point. Importar este módulo (o cualquier
// re-export desde aquí) registra TODOS los UI adapters disponibles en
// el registry. Cada adapter se auto-registra al import vía side-effect
// al final de su propio archivo.
//
// Cómo añadir un nuevo servicio
// ─────────────────────────────
//   1. Crear `./<service>.tsx` con `registerUIAdapter(<adapter>)` al final
//   2. Añadir `import './<service>';` aquí abajo
//   3. Ningún otro lugar del código necesita cambiar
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

// Public re-exports — el resto del UI consume estos.
export * from './types';
export * from './registry';
