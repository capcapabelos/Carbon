#!/usr/bin/env tsx
// Aplica UN fichero de migración contra `DATABASE_URL_DIRECT`.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/aplicar-migracion.ts <fichero.sql>
//
// El fichero trae su propio BEGIN/COMMIT y sus bloques de auto-verificación, así
// que esto no envuelve nada: lo manda tal cual y deja que el SQL decida. Si una
// verificación lanza, el COMMIT no llega y no queda nada a medias.
import { readFileSync } from 'node:fs';
import { Client } from 'pg';

async function main() {
  const fichero = process.argv[2];
  if (!fichero) { console.error('uso: aplicar-migracion.ts <fichero.sql>'); process.exit(2); }
  const sql = readFileSync(fichero, 'utf8');
  console.log(`\n  aplicando ${fichero} (${sql.length} bytes)…\n`);

  const c = new Client({ connectionString: process.env.DATABASE_URL_DIRECT!, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query(sql);
    console.log('  ✅ aplicada — las auto-verificaciones del fichero pasaron\n');
  } catch (e: any) {
    console.error(`  ⛔ ${e.message}\n`);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
}

main().catch((e) => { console.error(e); process.exit(2); });
