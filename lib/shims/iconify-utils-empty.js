// Empty stub for @iconify/utils. Turbopack equivalent of the webpack
// `resolve.alias['@iconify/utils'] = false` in next.config.ts, which keeps
// mermaid's optional emoji/icon path from pulling @iconify/utils into the
// bundle (its import breaks the build). CommonJS so any named access reads as
// undefined instead of throwing, matching webpack's `false` semantics.
module.exports = {};
