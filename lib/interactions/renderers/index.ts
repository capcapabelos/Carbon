// lib/interactions/renderers/index.ts — System 3: Canvas Rendering Pipeline
//
// Export everything for consumers.

export { CanvasNodeDrawer, DEFAULT_NODE_CONFIG } from './CanvasNodeDrawer';
export type { NodeProjector, NodeDrawConfig } from './CanvasNodeDrawer';

export { CanvasEdgeDrawer, DEFAULT_EDGE_CONFIG } from './CanvasEdgeDrawer';
export type { EdgeProjector, EdgeDrawConfig } from './CanvasEdgeDrawer';

export { CanvasGraphRenderer, DEFAULT_RENDERER_CONFIG } from './CanvasGraphRenderer';
export type { CanvasGraphRendererConfig, ViewportTransform, RenderStats } from './CanvasGraphRenderer';

export { ProxyGraphRenderer, DEFAULT_PROXY_CONFIG } from './ProxyGraphRenderer';
export type { RendererMode, ResolvedMode, ProxyRendererConfig, ProxyRendererState } from './ProxyGraphRenderer';