// components/dashboard/canvas/handles/index.ts
// Exportaciones del sistema de handles

// Main renderer
export { CanvasHandleRenderer, type CanvasHandleRendererProps } from './CanvasHandleRenderer';

// Render types
export { CanvasHandleMainInput } from '@/components/dashboard/canvas/handles/render-types/CanvasHandleMainInput';
export { CanvasHandleMainOutput } from './render-types/CanvasHandleMainOutput';
export { CanvasHandleNonMainInput } from './render-types/CanvasHandleNonMainInput';
export { CanvasHandleNonMainOutput } from './render-types/CanvasHandleNonMainOutput';

// Parts
export { CanvasHandleDot, type CanvasHandleDotProps } from './parts/CanvasHandleDot';
export { CanvasHandleDiamond, type CanvasHandleDiamondProps } from './parts/CanvasHandleDiamond';
export { CanvasHandlePlus, type CanvasHandlePlusProps, type PlusType, type PlusPosition } from './parts/CanvasHandlePlus';