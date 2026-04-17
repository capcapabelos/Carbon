// components/dashboard/canvas/ContextMenu/ContextMenu.tsx
// Menú contextual del canvas con soporte para todas las acciones

'use client';

import React, { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Plus, 
  StickyNote, 
  Copy, 
  Scissors, 
  Clipboard, 
  Trash2, 
  CheckSquare, 
  Square, 
  CopyPlus, 
  Pin, 
  Play, 
  Link, 
  Link2, 
  ToggleLeft, 
  ExternalLink, 
  Edit, 
  RefreshCw, 
  Layout, 
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { XYPosition } from 'reactflow';
import type { ContextMenuItem, ContextMenuAction } from '../use/useContextMenu';
import styles from './ContextMenu.module.css';

// ============================================================================
// ICON MAP
// ============================================================================

const iconMap: Record<string, LucideIcon> = {
  'plus': Plus,
  'sticky-note': StickyNote,
  'copy': Copy,
  'scissors': Scissors,
  'clipboard': Clipboard,
  'trash': Trash2,
  'select-all': CheckSquare,
  'x': Square,
  'pin': Pin,
  'play': Play,
  'link': Link,
  'link-2': Link2,
  'toggle-left': ToggleLeft,
  'external-link': ExternalLink,
  'edit': Edit,
  'refresh-cw': RefreshCw,
  'layout': Layout,
  'workflow': Workflow,
};

// ============================================================================
// PROPS
// ============================================================================

interface ContextMenuProps {
  isOpen: boolean;
  position: XYPosition;
  items: ContextMenuItem[];
  onAction: (action: ContextMenuAction) => void;
  onClose: () => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function ContextMenu({ 
  isOpen, 
  position, 
  items, 
  onAction, 
  onClose 
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  // Cerrar al hacer click fuera
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    // Delay para evitar que el mismo click que abre cierre el menú
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', handleClickOutside);
    }, 0);

    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, onClose]);

  // Ajustar posición para que no se salga de la pantalla
  const adjustedPosition = React.useMemo(() => {
    if (typeof window === 'undefined') return position;
    
    const menuWidth = 220;
    const menuHeight = items.length * 36 + 16; // Aproximado
    
    let x = position.x;
    let y = position.y;
    
    if (x + menuWidth > window.innerWidth) {
      x = window.innerWidth - menuWidth - 10;
    }
    
    if (y + menuHeight > window.innerHeight) {
      y = window.innerHeight - menuHeight - 10;
    }
    
    return { x, y };
  }, [position, items.length]);

  return (
    <AnimatePresence>
      {isOpen && items.length > 0 && (
        <motion.div
          ref={menuRef}
          className={styles.menu}
          style={{
            left: adjustedPosition.x,
            top: adjustedPosition.y,
          }}
          initial={{ opacity: 0, scale: 0.95, y: -5 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: -5 }}
          transition={{ duration: 0.15 }}
        >
          {items.map((item, index) => {
            // Divider
            if (item.divider) {
              return <div key={`divider-${index}`} className={styles.divider} />;
            }

            const Icon = item.icon ? iconMap[item.icon] : null;

            return (
              <button
                key={item.id}
                className={`${styles.item} ${item.disabled ? styles.disabled : ''} ${item.danger ? styles.danger : ''}`}
                onClick={() => !item.disabled && onAction(item.id)}
                disabled={item.disabled}
              >
                <span className={styles.itemContent}>
                  {Icon && <Icon size={16} className={styles.icon} />}
                  <span className={styles.label}>{item.label}</span>
                </span>
                {item.shortcut && (
                  <span className={styles.shortcut}>{item.shortcut}</span>
                )}
              </button>
            );
          })}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default ContextMenu;
