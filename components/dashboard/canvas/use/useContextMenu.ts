// components/dashboard/canvas/use/useContextMenu.ts
// Hook para manejar el menú contextual del canvas
// Migrado y mejorado desde n8n's useContextMenu.ts

import { useState, useCallback, useMemo, useEffect } from 'react';
import type { XYPosition } from 'reactflow';

// ============================================================================
// TYPES
// ============================================================================

export type ContextMenuAction =
  | 'add_node'
  | 'add_sticky'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'delete'
  | 'select_all'
  | 'deselect_all'
  | 'duplicate'
  | 'toggle_pin'
  | 'execute'
  | 'copy_production_url'
  | 'copy_test_url'
  | 'toggle_activation'
  | 'open'
  | 'rename'
  | 'replace'
  | 'change_color'
  | 'tidy_up'
  | 'extract_sub_workflow'
  | 'open_sub_workflow';

export type ContextMenuTarget =
  | { source: 'canvas'; nodeIds: string[]; nodeId?: string }
  | { source: 'node-right-click'; nodeId: string }
  | { source: 'node-button'; nodeId: string };

export interface ContextMenuItem {
  id: ContextMenuAction;
  label: string;
  icon?: string;
  shortcut?: string;
  disabled?: boolean;
  divider?: boolean;
  danger?: boolean;
}

export interface UseContextMenuReturn {
  /** Si el menú está abierto */
  isOpen: boolean;
  /** Posición del menú en pantalla */
  position: XYPosition;
  /** Información del objetivo del menú */
  target: ContextMenuTarget | undefined;
  /** IDs de los nodos objetivo */
  targetNodeIds: string[];
  /** Items del menú según el contexto */
  actions: ContextMenuItem[];
  /** Abrir el menú contextual */
  open: (event: MouseEvent | React.MouseEvent, menuTarget: ContextMenuTarget) => void;
  /** Cerrar el menú contextual */
  close: () => void;
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Obtiene la posición del mouse desde un evento
 */
function getMousePosition(event: MouseEvent | React.MouseEvent): XYPosition {
  return { x: event.clientX, y: event.clientY };
}

/**
 * Detecta si estamos en Mac para mostrar atajos correctos
 */
const isMac = typeof window !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);

/**
 * Formatea un atajo de teclado para el sistema operativo actual
 */
function formatShortcut(shortcut: string): string {
  if (isMac) {
    return shortcut
      .replace('Ctrl', '⌘')
      .replace('Alt', '⌥')
      .replace('Shift', '⇧')
      .replace('Delete', '⌫')
      .replace('Backspace', '⌫');
  }
  return shortcut;
}

/**
 * Genera los items del menú contextual basados en el contexto
 */
function getContextMenuItems(
  targetNodeIds: string[],
  target: ContextMenuTarget | undefined,
  options?: {
    hasClipboard?: boolean;
    canExecute?: boolean;
  }
): ContextMenuItem[] {
  if (!target) return [];

  const hasMultipleNodes = targetNodeIds.length > 1;
  const hasSingleNode = targetNodeIds.length === 1;
  const hasNodes = targetNodeIds.length > 0;
  const { hasClipboard = false, canExecute = true } = options || {};

  const items: ContextMenuItem[] = [];

  // ========== CANVAS ACTIONS (click en espacio vacío) ==========
  if (target.source === 'canvas' && !hasNodes) {
    items.push(
      { id: 'add_node', label: 'Add Node', shortcut: formatShortcut('Tab'), icon: 'plus' },
      { id: 'add_sticky', label: 'Add Sticky Note', shortcut: formatShortcut('Shift+S'), icon: 'sticky-note' },
      { id: 'divider' as ContextMenuAction, label: '', divider: true },
    );

    if (hasClipboard) {
      items.push(
        { id: 'paste', label: 'Paste', shortcut: formatShortcut('Ctrl+V'), icon: 'clipboard' },
      );
    }

    items.push(
      { id: 'select_all', label: 'Select All', shortcut: formatShortcut('Ctrl+A'), icon: 'select-all' },
      { id: 'divider' as ContextMenuAction, label: '', divider: true },
      { id: 'tidy_up', label: 'Tidy Up', shortcut: formatShortcut('Shift+Alt+T'), icon: 'layout' },
    );

    return items;
  }

  // ========== NODE ACTIONS ==========
  if (hasNodes) {
    // Single node actions
    if (hasSingleNode) {
      items.push(
        { id: 'open', label: 'Open', shortcut: formatShortcut('Enter'), icon: 'external-link' },
      );

      if (canExecute) {
        items.push(
          { id: 'execute', label: 'Execute Node', icon: 'play' },
        );
      }

      items.push(
        { id: 'rename', label: 'Rename', shortcut: formatShortcut('F2'), icon: 'edit' },
        { id: 'replace', label: 'Replace', shortcut: formatShortcut('R'), icon: 'refresh-cw' },
        { id: 'divider' as ContextMenuAction, label: '', divider: true },
      );
    }

    // Multi-node actions
    items.push(
      { 
        id: 'toggle_activation', 
        label: hasMultipleNodes ? 'Toggle Activation' : 'Disable/Enable', 
        shortcut: formatShortcut('D'),
        icon: 'toggle-left'
      },
      { id: 'toggle_pin', label: 'Pin/Unpin Data', shortcut: formatShortcut('P'), icon: 'pin' },
      { id: 'divider' as ContextMenuAction, label: '', divider: true },
      { id: 'copy', label: 'Copy', shortcut: formatShortcut('Ctrl+C'), icon: 'copy' },
      { id: 'cut', label: 'Cut', shortcut: formatShortcut('Ctrl+X'), icon: 'scissors' },
      { id: 'duplicate', label: 'Duplicate', shortcut: formatShortcut('Ctrl+D'), icon: 'copy' },
      { id: 'divider' as ContextMenuAction, label: '', divider: true },
      { id: 'delete', label: 'Delete', shortcut: formatShortcut('Delete'), icon: 'trash', danger: true },
    );

    // Sub-workflow extraction (multiple nodes)
    if (hasMultipleNodes) {
      items.push(
        { id: 'divider' as ContextMenuAction, label: '', divider: true },
        { id: 'extract_sub_workflow', label: 'Extract to Sub-workflow', shortcut: formatShortcut('Alt+X'), icon: 'workflow' },
      );
    }

    // URLs (single node)
    if (hasSingleNode) {
      items.push(
        { id: 'divider' as ContextMenuAction, label: '', divider: true },
        { id: 'copy_production_url', label: 'Copy Production URL', shortcut: formatShortcut('Alt+U'), icon: 'link' },
        { id: 'copy_test_url', label: 'Copy Test URL', shortcut: formatShortcut('Shift+Alt+U'), icon: 'link-2' },
      );
    }

    // Selection actions
    items.push(
      { id: 'divider' as ContextMenuAction, label: '', divider: true },
      { id: 'deselect_all', label: 'Deselect All', icon: 'x' },
      { id: 'select_all', label: 'Select All', shortcut: formatShortcut('Ctrl+A'), icon: 'select-all' },
    );
  }

  return items;
}

// ============================================================================
// HOOK
// ============================================================================

/**
 * Hook para manejar el menú contextual del canvas
 * 
 * @example
 * ```tsx
 * const contextMenu = useContextMenu();
 * 
 * // En el canvas
 * <div onContextMenu={(e) => contextMenu.open(e, { source: 'canvas', nodeIds: [] })}>
 *   {contextMenu.isOpen && (
 *     <ContextMenu
 *       position={contextMenu.position}
 *       items={contextMenu.actions}
 *       onAction={handleAction}
 *       onClose={contextMenu.close}
 *     />
 *   )}
 * </div>
 * ```
 */
export function useContextMenu(options?: {
  hasClipboard?: boolean;
  canExecute?: boolean;
  onViewportChange?: () => void;
}): UseContextMenuReturn {
  const [position, setPosition] = useState<XYPosition>({ x: 0, y: 0 });
  const [target, setTarget] = useState<ContextMenuTarget | undefined>(undefined);

  const isOpen = useMemo(() => target !== undefined, [target]);

  const targetNodeIds = useMemo(() => {
    if (!target) return [];
    return target.source === 'canvas' ? target.nodeIds : [target.nodeId];
  }, [target]);

  const actions = useMemo(() => {
    return isOpen ? getContextMenuItems(targetNodeIds, target, options) : [];
  }, [isOpen, targetNodeIds, target, options]);

  // Cerrar menú
  const close = useCallback(() => {
    setTarget(undefined);
    setPosition({ x: 0, y: 0 });
  }, []);

  // Abrir menú
  const open = useCallback((
    event: MouseEvent | React.MouseEvent, 
    menuTarget: ContextMenuTarget
  ) => {
    event.stopPropagation();

    // Si hacemos click en el mismo objetivo, cerramos
    if (
      target !== undefined &&
      menuTarget.source === target.source &&
      'nodeId' in menuTarget &&
      'nodeId' in target &&
      menuTarget.nodeId === target.nodeId
    ) {
      close();
      return;
    }

    event.preventDefault();
    setTarget(menuTarget);
    setPosition(getMousePosition(event));
  }, [target, close]);

  // Cerrar al cambiar viewport (scroll/zoom)
  useEffect(() => {
    if (options?.onViewportChange && isOpen) {
      close();
    }
  }, [options?.onViewportChange, isOpen, close]);

  // Cerrar con Escape
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, close]);

  return {
    isOpen,
    position,
    target,
    targetNodeIds,
    actions,
    open,
    close,
  };
}

export default useContextMenu;
