"""LLM serving package (Foundation-models PR2.1 — streaming).

Mirror of the TypeScript ``lib/ml/llm/*`` modules. Python-side lives in
ml-runner because Vercel functions can't sustain long-running SSE
streams — Railway has no timeout, so streaming endpoints live here.

Modules:
  - registry  : user-facing id → upstream model + caps
  - pricing   : USD cost per million tokens
  - rate_limit: Redis token-bucket (shared keyspace with Vercel)
  - anthropic : httpx async stream against the Messages API
  - usage     : async insert into ml_llm_usage
"""
