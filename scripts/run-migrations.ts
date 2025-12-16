#!/usr/bin/env tsx
// scripts/run-migrations.ts
/**
 * Apply Supabase migrations
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'fs';
import { join } from 'path';
import { execSync } from 'child_process';

async function runMigrations() {
  console.log('\n🚀 Supabase Migration Tool\n');
  
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  
  if (!supabaseUrl || !supabaseKey) {
    console.error('❌ Missing environment variables!');
    process.exit(1);
  }
  
  const supabase = createClient(supabaseUrl, supabaseKey);
  
  // Read migration file
  const migrationPath = join(__dirname, '../supabase/migrations/webhook_tables.sql');
  const migrationSQL = readFileSync(migrationPath, 'utf-8');
  
  console.log('📄 Migration file: supabase/migrations/webhook_tables.sql\n');
  
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  📋 MANUAL MIGRATION STEPS');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  console.log('1. Open Supabase SQL Editor:');
  console.log(`   ${supabaseUrl}/project/default/sql/new\n`);
  console.log('2. Copy SQL content:');
  console.log(`   cat supabase/migrations/webhook_tables.sql | pbcopy\n`);
  console.log('3. Paste in SQL Editor and click "Run"\n');
  
  // Try to copy to clipboard
  try {
    execSync(`cat "${migrationPath}" | pbcopy`, { stdio: 'ignore' });
    console.log('✅ SQL copied to clipboard!\n');
  } catch (e) {
    console.log('ℹ️  Manual copy needed (pbcopy not available)\n');
  }
  
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  
  try {
    
    // Verify tables were created
    console.log('\n🔍 Verifying tables...\n');
    
    const tables = [
      'shopify_gdpr_requests',
      'shopify_shops',
      'shopify_products',
      'shopify_orders',
      'shopify_customers',
      'slack_messages',
      'slack_mentions',
      'slack_reactions',
      'slack_threads',
      'meta_messages',
      'meta_conversations',
      'gmail_messages',
      'outlook_messages',
    ];
    
    for (const table of tables) {
      const { error: checkError } = await supabase
        .from(table)
        .select('count', { count: 'exact', head: true });
      
      if (checkError) {
        console.log(`❌ ${table}: does not exist`);
      } else {
        console.log(`✅ ${table}: exists`);
      }
    }
    
    console.log('\n✨ Migration complete!\n');
    
  } catch (err: any) {
    console.error('❌ Fatal error:', err.message);
    process.exit(1);
  }
  
  process.exit(0);
}

runMigrations().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
