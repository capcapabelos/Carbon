// components/dashboard/canvas/use/useKeybindings.ts
// Sistema de atajos de teclado para el canvas
// ACTUALIZADO para usar las nuevas utilidades

import { useEffect, useCallback, useMemo, useRef } from 'react';
import { shouldIgnoreCanvasShortcut } from '../utils';

// ============================================================================
// TYPES
// ============================================================================

export type KeyboardEventHandler =
  | ((event: KeyboardEvent) => void)
  | { disabled: () => boolean; run: (event: KeyboardEvent) => void };

export type KeyMap = Partial<Record<string, KeyboardEventHandler>>;

export interface UseKeybindingsOptions {
  /** Deshabilitar todos los atajos */
  disabled?: boolean;
  /** Elemento donde escuchar (default: document) */
  target?: HTMLElement | Document | null;
}

// ============================================================================
// CONSTANTS
// ============================================================================

/** Detecta si estamos en Mac */
const isMac = typeof window !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Normaliza un string de atajo para comparación consistente
 * @example 'ctrl+shift+a' -> 'a+ctrl+shift'
 */
function normalizeShortcutString(shortcut: string): string {
  // Caso especial: un solo carácter
  if (shortcut.length === 1) {
    return shortcut.toLowerCase();
  }

  // Detectar separadores y dividir
  const splitChars = ['+', '_', '-'];
  let splitRegex = '';
  
  for (const char of splitChars) {
    // No dividir si el shortcut empieza o termina con el carácter
    if (!shortcut.startsWith(char) && !shortcut.endsWith(char)) {
      splitRegex += char;
    }
  }

  const parts = splitRegex 
    ? shortcut.split(new RegExp(`[${splitRegex}]`))
    : [shortcut];

  return parts
    .map(key => key.toLowerCase())
    .sort((a, b) => a.localeCompare(b))
    .join('+');
}

/**
 * Convierte código de tecla a representación legible
 * @example 'Digit0' -> '0', 'KeyA' -> 'a'
 */
function keyboardEventCodeToKey(code: string): string {
  if (code.startsWith('Digit')) {
    return code.replace('Digit', '').toLowerCase();
  }
  if (code.startsWith('Key')) {
    return code.replace('Key', '').toLowerCase();
  }
  return code.toLowerCase();
}

/**
 * Convierte un evento de teclado a strings de atajo
 */
function toShortcutString(event: KeyboardEvent): { byKey: string; byCode: string } {
  const { shiftKey, altKey, metaKey, ctrlKey } = event;
  
  // En Mac usamos metaKey, en otros ctrlKey
  const isCtrlPressed = isMac ? metaKey : ctrlKey;
  
  const keys = event.key ? [event.key] : [];
  const codes = event.code ? [keyboardEventCodeToKey(event.code)] : [];
  const modifiers: string[] = [];

  if (shiftKey) modifiers.push('shift');
  if (isCtrlPressed) modifiers.push('ctrl');
  if (altKey) modifiers.push('alt');

  const toSortedString = (parts: string[]) =>
    parts
      .map(key => key.toLowerCase())
      .sort((a, b) => a.localeCompare(b))
      .join('+');

  return {
    byKey: toSortedString([...modifiers, ...keys]),
    byCode: toSortedString([...modifiers, ...codes]),
  };
}

// ============================================================================
// MAIN HOOK
// ============================================================================

/**
 * Hook para manejar atajos de teclado en el canvas
 * 
 * Soporta múltiples atajos separados por `|` y tanto funciones
 * como objetos con condición `disabled`.
 * 
 * @example
 * ```ts
 * useKeybindings({
 *   'ctrl+a': () => selectAll(),
 *   'ctrl+c': () => copy(),
 *   'delete|backspace': () => deleteSelected(),
 *   'ctrl+z': {
 *     disabled: () => !canUndo,
 *     run: () => undo(),
 *   },
 * }, { disabled: isModalOpen });
 * ```
 */
export function useKeybindings(
  keymap: KeyMap,
  options: UseKeybindingsOptions = {}
): void {
  const { disabled = false, target } = options;
  const keymapRef = useRef(keymap);
  
  // Actualizar ref cuando cambie el keymap
  useEffect(() => {
    keymapRef.current = keymap;
  }, [keymap]);

  // Normalizar keymap para búsqueda rápida
  const normalizedKeymap = useMemo(() => {
    const normalized: Record<string, KeyboardEventHandler> = {};
    
    Object.entries(keymap).forEach(([shortcut, handler]) => {
      if (!handler) return;
      
      // Dividir por | para múltiples atajos
      const shortcuts = shortcut.split('|');
      shortcuts.forEach(s => {
        normalized[normalizeShortcutString(s.trim())] = handler;
      });
    });
    
    return normalized;
  }, [keymap]);

  // Handler de keydown
  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    if (disabled) return;
    
    // Usar la utilidad centralizada
    if (shouldIgnoreCanvasShortcut(document.activeElement)) return;

    const { byKey, byCode } = toShortcutString(event);
    
    // Buscar handler por key primero, luego por code
    const handler = normalizedKeymap[byKey] ?? normalizedKeymap[byCode];
    
    if (!handler) return;

    // Determinar la función a ejecutar
    let run: ((event: KeyboardEvent) => void) | undefined;
    
    if (typeof handler === 'function') {
      run = handler;
    } else if (handler && !handler.disabled()) {
      run = handler.run;
    }

    if (run) {
      event.preventDefault();
      event.stopPropagation();
      run(event);
    }
  }, [disabled, normalizedKeymap]);

  // Registrar evento
  useEffect(() => {
    const eventTarget = target ?? document;
    eventTarget.addEventListener('keydown', handleKeyDown as EventListener);
    
    return () => {
      eventTarget.removeEventListener('keydown', handleKeyDown as EventListener);
    };
  }, [handleKeyDown, target]);
}

// ============================================================================
// HELPER HOOK: useNodeKeymap
// ============================================================================

export interface NodeKeymapCallbacks {
  onCopy?: (ids: string[]) => void;
  onCut?: (ids: string[]) => void;
  onPaste?: () => void;
  onDelete?: (ids: string[]) => void;
  onDuplicate?: (ids: string[]) => void;
  onToggleEnabled?: (ids: string[]) => void;
  onTogglePin?: (ids: string[]) => void;
  onSelectAll?: () => void;
  onDeselectAll?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onOpenNode?: (id: string) => void;
  onRename?: (id: string) => void;
  onReplace?: (id: string) => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onFitView?: () => void;
  onResetZoom?: () => void;
  onSelectLeft?: (id: string) => void;
  onSelectRight?: (id: string) => void;
  onSelectUp?: (id: string) => void;
  onSelectDown?: (id: string) => void;
  onSelectUpstream?: (id: string) => void;
  onSelectDownstream?: (id: string) => void;
  onTidyUp?: () => void;
  onCreateNode?: () => void;
  onCreateSticky?: () => void;
  onRunWorkflow?: () => void;
  onSave?: () => void;
}

/**
 * Hook helper que genera un KeyMap completo para operaciones con nodos
 */
export function useNodeKeymap(
  selectedNodeIds: string[],
  lastSelectedNodeId: string | undefined,
  callbacks: NodeKeymapCallbacks,
  readOnly: boolean = false
): KeyMap {
  const hasSelection = selectedNodeIds.length > 0;
  const hasLastSelected = !!lastSelectedNodeId;

  // Helper para ejecutar con nodos seleccionados
  const withSelectedNodes = useCallback(
    (fn?: (ids: string[]) => void) => () => {
      if (hasSelection && fn) fn(selectedNodeIds);
    },
    [hasSelection, selectedNodeIds]
  );

  // Helper para ejecutar con último nodo seleccionado
  const withLastSelectedNode = useCallback(
    (fn?: (id: string) => void) => () => {
      if (hasLastSelected && fn) fn(lastSelectedNodeId!);
    },
    [hasLastSelected, lastSelectedNodeId]
  );

  return useMemo(() => {
    // Atajos disponibles en modo solo lectura
    const readOnlyKeymap: KeyMap = {
      // Copiar
      'ctrl_c': {
        disabled: () => !hasSelection,
        run: withSelectedNodes(callbacks.onCopy),
      },
      
      // Zoom
      'shift_+|+|=|shift_Equal|Equal': callbacks.onZoomIn,
      'shift_-|-|_|shift_Minus|Minus': callbacks.onZoomOut,
      '0': callbacks.onResetZoom,
      '1': callbacks.onFitView,
      
      // Navegación
      'ArrowUp': withLastSelectedNode(callbacks.onSelectUp),
      'ArrowDown': withLastSelectedNode(callbacks.onSelectDown),
      'ArrowLeft': withLastSelectedNode(callbacks.onSelectLeft),
      'ArrowRight': withLastSelectedNode(callbacks.onSelectRight),
      'shift_ArrowLeft': withLastSelectedNode(callbacks.onSelectUpstream),
      'shift_ArrowRight': withLastSelectedNode(callbacks.onSelectDownstream),
      
      // Selección
      'ctrl_a': callbacks.onSelectAll,
      'Escape': callbacks.onDeselectAll,
      
      // Abrir nodo
      'Enter': withLastSelectedNode(callbacks.onOpenNode),
    };

    // Si es solo lectura, devolver keymap limitado
    if (readOnly) return readOnlyKeymap;

    // Atajos completos para modo edición
    return {
      ...readOnlyKeymap,
      
      // Clipboard
      'ctrl_x': withSelectedNodes(callbacks.onCut),
      'ctrl_v': callbacks.onPaste,
      
      // Eliminar
      'delete|backspace': withSelectedNodes(callbacks.onDelete),
      
      // Duplicar
      'ctrl_d': withSelectedNodes(callbacks.onDuplicate),
      
      // Toggle estados
      'd': withSelectedNodes(callbacks.onToggleEnabled),
      'p': withSelectedNodes(callbacks.onTogglePin),
      
      // Renombrar
      'f2': withLastSelectedNode(callbacks.onRename),
      
      // Reemplazar
      'r': withLastSelectedNode(callbacks.onReplace),
      
      // Crear nodos
      'tab': callbacks.onCreateNode,
      'shift_s': callbacks.onCreateSticky,
      
      // Workflow
      'ctrl_enter': callbacks.onRunWorkflow,
      'ctrl_s': callbacks.onSave,
      
      // Undo/Redo
      'ctrl_z': callbacks.onUndo,
      'ctrl_shift_z|ctrl_y': callbacks.onRedo,
      
      // Tidy up
      'shift_alt_t': callbacks.onTidyUp,
    };
  }, [
    hasSelection,
    hasLastSelected,
    readOnly,
    callbacks,
    withSelectedNodes,
    withLastSelectedNode,
  ]);
}

export default useKeybindings;
