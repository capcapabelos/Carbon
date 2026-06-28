#!/usr/bin/env tsx
// scripts/apply-migration.ts
// Apply a Supabase migration directly against SUPABASE_DB_URL (a Postgres
// connection string in .env.local). Migrations are idempotent (IF NOT EXISTS
// guards), so re-running is safe.
//
//   npx tsx scripts/apply-migration.ts supabase/migrations/<file>.sql

import { Client } from 'pg';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';

function loadEnv(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  for (const f of ['.env.local', '.env']) {
    try {
      const env = readFileSync(join(__dirname, '..', f), 'utf-8');
      for (const line of env.split('\n')) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (m && m[1] === key) {
          let v = m[2];
          if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
          return v;
        }
      }
    } catch { /* file may not exist */ }
  }
  return undefined;
}

async function main() {
  const fileArg = process.argv[2];
  if (!fileArg) {
    console.error('Usage: npx tsx scripts/apply-migration.ts <path-to-migration.sql>');
    process.exit(1);
  }
  const dbUrl = loadEnv('SUPABASE_DB_URL');
  if (!dbUrl) {
    console.error('❌ SUPABASE_DB_URL not found in env / .env.local');
    process.exit(1);
  }
  const path = resolve(fileArg);
  const sql = readFileSync(path, 'utf-8');

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  console.log(`\n📄 Applying ${fileArg} …`);
  try {
    await client.query(sql);
    console.log('✅ Migration applied.');
  } finally {
    const { rows } = await client.query(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name LIKE 'restapi_%'
        ORDER BY table_name`,
    );
    console.log('🔍 restapi_* tables present:', rows.map((r: any) => r.table_name).join(', ') || '(none)');
    await client.end();
  }
}

main().catch((e) => { console.error('❌', e?.message || e); process.exit(1); });
