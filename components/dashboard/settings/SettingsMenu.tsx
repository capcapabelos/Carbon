// components/dashboard/settings/SettingsMenu.tsx
// Menú popup de settings con estilo similar al ContextMenu

'use client';

import React, { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { 
  User, 
  LifeBuoy, 
  Bell, 
  Shield, 
  HardDrive, 
  Plug, 
  Brain, 
  Settings as SettingsIcon,
  type LucideIcon,
} from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import styles from './SettingsMenu.module.css';

// ============================================================================
// SETTINGS ITEMS
// ============================================================================

interface SettingsMenuItem {
  id: string;
  icon: LucideIcon;
  label: string;
  labelKey: string;
}

const settingsItems: SettingsMenuItem[] = [
  { id: 'general', icon: SettingsIcon, label: 'General', labelKey: 'General' },
  { id: 'account', icon: User, label: 'Account', labelKey: 'Account' },
  { id: 'ai', icon: Brain, label: 'AI & Automation', labelKey: 'AI-Automation' },
  { id: 'notifications', icon: Bell, label: 'Notifications', labelKey: 'Notifications' },
  { id: 'security', icon: Shield, label: 'Security', labelKey: 'Security' },
  { id: 'billing', icon: HardDrive, label: 'Billing', labelKey: 'Billing' },
  { id: 'connections', icon: Plug, label: 'Connections', labelKey: 'Connections' },
  { id: 'help', icon: LifeBuoy, label: 'Help & Support', labelKey: 'Help' },
];

// ============================================================================
// PROPS
// ============================================================================

interface SettingsMenuProps {
  isOpen: boolean;
  anchorPosition: { x: number; y: number };
  onClose: () => void;
  onNavigate?: (section: string) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function SettingsMenu({ 
  isOpen, 
  anchorPosition, 
  onClose,
  onNavigate 
}: SettingsMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // Cerrar al hacer click fuera
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    // Delay para evitar que el mismo click que abre cierre el menú
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleEscape);
    }, 0);

    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen, onClose]);

  // Ajustar posición para que no se salga de la pantalla
  const adjustedPosition = React.useMemo(() => {
    if (typeof window === 'undefined') return anchorPosition;
    
    const menuWidth = 240;
    const menuHeight = settingsItems.length * 44 + 60; // Header + items
    
    let x = anchorPosition.x;
    let y = anchorPosition.y;
    
    // Posicionar arriba del engranaje (hacia arriba y a la derecha)
    y = y - menuHeight - 10;
    x = x + 10;
    
    // Ajustar si se sale por la derecha
    if (x + menuWidth > window.innerWidth) {
      x = anchorPosition.x - menuWidth - 10;
    }
    
    // Ajustar si se sale por arriba
    if (y < 10) {
      y = anchorPosition.y + 30; // Mostrar debajo si no cabe arriba
    }
    
    // Ajustar si se sale por la izquierda
    if (x < 10) {
      x = 10;
    }
    
    return { x, y };
  }, [anchorPosition]);

  const handleItemClick = (sectionId: string) => {
    onClose();
    if (onNavigate) {
      onNavigate(sectionId);
    } else {
      router.push(`/dashboard/settings?tab=${sectionId}`);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop sutil */}
          <motion.div
            className={styles.backdrop}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          
          {/* Menú */}
          <motion.div
            ref={menuRef}
            className={`${styles.menu} ${darkMode ? styles.dark : styles.light}`}
            style={{
              left: adjustedPosition.x,
              top: adjustedPosition.y,
            }}
            initial={{ opacity: 0, scale: 0.9, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 10 }}
            transition={{ 
              type: 'spring', 
              stiffness: 400, 
              damping: 25,
              mass: 0.8
            }}
          >
            {/* Header del menú */}
            <div className={styles.header}>
              <SettingsIcon size={18} className={styles.headerIcon} />
              <span className={styles.headerTitle}>{t('Settings')}</span>
            </div>
            
            <div className={styles.divider} />
            
            {/* Items del menú */}
            <div className={styles.itemsContainer}>
              {settingsItems.map((item, index) => {
                const Icon = item.icon;
                
                return (
                  <motion.button
                    key={item.id}
                    className={styles.item}
                    onClick={() => handleItemClick(item.id)}
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ 
                      opacity: 1, 
                      x: 0,
                      transition: { delay: index * 0.03 }
                    }}
                    whileHover={{ x: 4 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <Icon size={16} className={styles.itemIcon} />
                    <span className={styles.itemLabel}>{t(item.labelKey)}</span>
                  </motion.button>
                );
              })}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

export default SettingsMenu;