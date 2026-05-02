// scripts/ml/ensure-buckets.ts
//
// Idempotent bootstrap: ensures the two ML buckets exist with the right
// configuration. Run once per environment after deploying PR4.1.
//
// Local dev:
//   npx tsx scripts/ml/ensure-buckets.ts
//
// CI / post-deploy:
//   npm run ml:ensure-buckets   (script wired in package.json)
//
// Safe to re-run — getBucket() short-circuits if the bucket already exists.

import { ensureAllMLBuckets, ML_BUCKETS } from '@/lib/ml/storage';
import { logger } from '@/lib/logger';

async function main(): Promise<void> {
  logger.info({ buckets: Object.values(ML_BUCKETS) }, 'Ensuring ML buckets...');
  await ensureAllMLBuckets();
  logger.info('All ML buckets ensured.');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Failed to ensure ML buckets');
    process.exit(1);
  });
