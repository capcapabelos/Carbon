// hooks/index.ts
// Export all canvas-related hooks

export { useContextMenu } from '@/components/dashboard/canvas/use/useContextMenu';
export type { UseContextMenuReturn, ContextMenuItem } from '@/components/dashboard/canvas/use/useContextMenu';

export { useCanvasLayout } from '@/components/dashboard/canvas/use/useCanvasLayout';
export type { UseCanvasLayoutReturn } from '@/components/dashboard/canvas/use/useCanvasLayout';

export { useCanvasTraversal } from '@/components/dashboard/canvas/use/useCanvasTraversal';
export type { UseCanvasTraversalReturn } from '@/components/dashboard/canvas/use/useCanvasTraversal';

export { useKeybindings, useNodeKeymap } from '@/components/dashboard/canvas/use/useKeybindings';

export { useCanvasNodeHover, createTriggerHitBox } from '@/components/dashboard/canvas/use/useCanvasNodeHover';
export type { UseCanvasNodeHoverOptions, UseCanvasNodeHoverReturn } from '@/components/dashboard/canvas/use/useCanvasNodeHover';

