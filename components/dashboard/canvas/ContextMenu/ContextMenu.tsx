// components/dashboard/canvas/ContextMenu/ContextMenu.tsx
// Menú contextual para el canvas - estilo n8n

'use client';

import React, { useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Copy,
  Scissors,
  Clipboard,
  Trash2,
  Play,
  Pencil,
  RefreshCw,
  Pin,
  ToggleLeft,
  Plus,
  StickyNote,
  MousePointer,
  MousePointer2,
  LayoutGrid,
  ExternalLink,
  Link,
  Link2,
  Workflow,
  Palette,
} from 'lucide-react';
import type { ContextMenuAction, ContextMenuItem } from '../use/useContextMenu';
import styles from './ContextMenu.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface ContextMenuProps {
  /** Si el menú está abierto */
  isOpen: boolean;
  /** Posición del menú */
  position: { x: number; y: number };
  /** Items del menú */
  items: ContextMenuItem[];
  /** Callback cuando se selecciona una acción */
  onAction: (action: ContextMenuAction) => void;
  /** Callback para cerrar el menú */
  onClose: () => void;
  /** Clase CSS adicional */
  className?: string;
}

// ============================================================================
// ICON MAP
// ============================================================================

const iconMap: Record<ContextMenuAction, React.ReactNode> = {
  add_node: <Plus size={16} />,
  add_sticky: <StickyNote size={16} />,
  copy: <Copy size={16} />,
  cut: <Scissors size={16} />,
  paste: <Clipboard size={16} />,
  delete: <Trash2 size={16} />,
  select_all: <MousePointer size={16} />,
  deselect_all: <MousePointer2 size={16} />,
  duplicate: <Copy size={16} />,
  toggle_pin: <Pin size={16} />,
  execute: <Play size={16} />,
  copy_production_url: <Link size={16} />,
  copy_test_url: <Link2 size={16} />,
  toggle_activation: <ToggleLeft size={16} />,
  open: <ExternalLink size={16} />,
  rename: <Pencil size={16} />,
  replace: <RefreshCw size={16} />,
  change_color: <Palette size={16} />,
  tidy_up: <LayoutGrid size={16} />,
  extract_sub_workflow: <Workflow size={16} />,
  open_sub_workflow: <ExternalLink size={16} />,
};

// ============================================================================
// ANIMATIONS
// ============================================================================

const menuVariants = {
  hidden: {
    opacity: 0,
    scale: 0.95,
    y: -8,
  },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: {
      duration: 0.15,
      ease: [0.16, 1, 0.3, 1] as const, // ← CORREGIDO
    },
  },
  exit: {
    opacity: 0,
    scale: 0.95,
    y: -8,
    transition: {
      duration: 0.1,
      ease: 'easeOut' as const, // ← CORREGIDO
    },
  },
};

const itemVariants = {
  hidden: { opacity: 0, x: -8 },
  visible: (i: number) => ({
    opacity: 1,
    x: 0,
    transition: {
      delay: i * 0.02,
      duration: 0.15,
    },
  }),
};

// ============================================================================
// COMPONENT
// ============================================================================

export default function ContextMenu({
  isOpen,
  position,
  items,
  onAction,
  onClose,
  className,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  // ========== POSITION ADJUSTMENT ==========
  
  const adjustedPosition = useMemo(() => {
    if (typeof window === 'undefined') return position;

    const menuWidth = 220;
    const menuHeight = items.length * 36 + 16; // Aproximación
    const padding = 10;

    let { x, y } = position;

    // Ajustar si se sale por la derecha
    if (x + menuWidth > window.innerWidth - padding) {
      x = window.innerWidth - menuWidth - padding;
    }

    // Ajustar si se sale por abajo
    if (y + menuHeight > window.innerHeight - padding) {
      y = window.innerHeight - menuHeight - padding;
    }

    // Asegurar que no se salga por la izquierda o arriba
    x = Math.max(padding, x);
    y = Math.max(padding, y);

    return { x, y };
  }, [position, items.length]);

  // ========== EVENT HANDLERS ==========

  // Cerrar al hacer click fuera
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };

    // Pequeño delay para evitar cerrar inmediatamente
    const timeoutId = setTimeout(() => {
      document.addEventListener('click', handleClickOutside);
    }, 0);

    return () => {
      clearTimeout(timeoutId);
      document.removeEventListener('click', handleClickOutside);
    };
  }, [isOpen, onClose]);

  // Cerrar con Escape
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Cerrar al hacer scroll
  useEffect(() => {
    if (!isOpen) return;

    const handleScroll = () => onClose();
    window.addEventListener('scroll', handleScroll, true);
    return () => window.removeEventListener('scroll', handleScroll, true);
  }, [isOpen, onClose]);

  // ========== HANDLERS ==========

  const handleItemClick = useCallback((action: ContextMenuAction) => {
    onAction(action);
    onClose();
  }, [onAction, onClose]);

  // ========== RENDER ==========

  if (!isOpen || items.length === 0) return null;

  const menuContent = (
    <AnimatePresence mode="wait">
      {isOpen && (
        <motion.div
          ref={menuRef}
          className={`${styles.contextMenu} ${className || ''}`}
          variants={menuVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          style={{
            position: 'fixed',
            left: adjustedPosition.x,
            top: adjustedPosition.y,
            zIndex: 9999,
          }}
        >
          <div className={styles.menuContent}>
            {items.map((item, index) => {
              // Divider
              if (item.divider) {
                return (
                  <div
                    key={`divider-${index}`}
                    className={styles.divider}
                  />
                );
              }

              // Menu Item
              return (
                <motion.button
                  key={item.id}
                  className={`${styles.menuItem} ${item.disabled ? styles.disabled : ''} ${item.danger ? styles.danger : ''}`}
                  onClick={() => !item.disabled && handleItemClick(item.id)}
                  disabled={item.disabled}
                  custom={index}
                  variants={itemVariants}
                  initial="hidden"
                  animate="visible"
                >
                  <span className={styles.menuItemIcon}>
                    {iconMap[item.id] || <Plus size={16} />}
                  </span>
                  <span className={styles.menuItemLabel}>
                    {item.label}
                  </span>
                  {item.shortcut && (
                    <span className={styles.menuItemShortcut}>
                      {item.shortcut}
                    </span>
                  )}
                </motion.button>
              );
            })}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  // Render en portal para evitar problemas de z-index
  if (typeof document === 'undefined') return null;
  return createPortal(menuContent, document.body);
}