// services/kuzu-service/src/routes/query.ts
// ═══════════════════════════════════════════════════════════════════
// POST /query             { graphId, cypher } → { nodes, edges, elapsed }
// POST /query/scoped      { scope, cypher }   → { nodes, edges, elapsed }
//
// Both run cypher; the difference is hydration mode:
//   - /query        uses cached full hydration (per-graph cache)
//   - /query/scoped builds an ephemeral DB from a HydrationScope
// ═══════════════════════════════════════════════════════════════════

import { Router, type Request, type Response, type NextFunction } from 'express';
import { graphManager } from '../graph-manager';
import { runCypher } from '../cypher-runner';
import { queryDurationHistogram, queryErrorsCounter } from '../metrics';
import { asString, asHydrationScope, asObject } from '../http/validate';
import { badRequest } from '../http/errors';
import { checkCypherSafe } from '../safety';

export const queryRouter = Router();

queryRouter.post('/query', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = asObject(req.body, 'body');
    const graphId = asString(body.graphId, 'graphId', 128);
    const cypher = asString(body.cypher, 'cypher');

    const safety = checkCypherSafe(cypher);
    if (!safety.safe) {
      throw badRequest(safety.hint, { keyword: safety.keyword });
    }

    const t0 = Date.now();
    try {
      const result = await graphManager.withGraph(graphId, async (handle) => {
        return runCypher(handle.conn, cypher);
      });
      queryDurationHistogram.observe({ mode: 'full' }, (Date.now() - t0) / 1000);

      // Don't ship `raw` over the wire — it duplicates nodes/edges
      res.set('Cache-Control', 'no-store').json({
        nodes: result.nodes,
        edges: result.edges,
        elapsed: Date.now() - t0,
      });
    } catch (err) {
      queryErrorsCounter.inc({ mode: 'full' });
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

queryRouter.post('/query/scoped', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = asObject(req.body, 'body');
    const scope = asHydrationScope(body.scope);
    const cypher = asString(body.cypher, 'cypher');

    const safety = checkCypherSafe(cypher);
    if (!safety.safe) {
      throw badRequest(safety.hint, { keyword: safety.keyword });
    }

    const t0 = Date.now();
    try {
      const result = await graphManager.withScopedGraph(scope, async (handle) => {
        return runCypher(handle.conn, cypher);
      });
      queryDurationHistogram.observe({ mode: 'guided' }, (Date.now() - t0) / 1000);

      res.set('Cache-Control', 'no-store').json({
        nodes: result.nodes,
        edges: result.edges,
        elapsed: Date.now() - t0,
      });
    } catch (err) {
      queryErrorsCounter.inc({ mode: 'guided' });
      throw err;
    }
  } catch (err) {
    next(err);
  }
});
