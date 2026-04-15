// services/kuzu-service/src/routes/evict.ts
// ═══════════════════════════════════════════════════════════════════
// POST /evict   { graphId } → { evicted: boolean }
//
// Force-removes a graph from cache. The Vercel app calls this directly
// only as a fallback / admin tool — normal invalidation flows through
// the Redis subscriber (step 5).
// ═══════════════════════════════════════════════════════════════════

import { Router, type Request, type Response, type NextFunction } from 'express';
import { graphManager } from '../graph-manager';
import { asObject, asString } from '../http/validate';

export const evictRouter = Router();

evictRouter.post('/evict', (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = asObject(req.body, 'body');
    const graphId = asString(body.graphId, 'graphId', 128);
    const wasCached = graphManager.stats().graphIds.includes(graphId);
    graphManager.evict(graphId, 'invalidation');
    res.set('Cache-Control', 'no-store').json({ evicted: wasCached });
  } catch (err) {
    next(err);
  }
});
