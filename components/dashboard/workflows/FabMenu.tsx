'use client';

import { Plus } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import ActionModal from '@/components/dashboard/modals/ActionModal';
import { AnimatePresence, motion } from 'framer-motion'; // Importamos motion

interface FabMenuProps {
  isChatOpen: boolean;
  setIsChatOpen: (open: boolean) => void;
  chatMode: 'floating' | 'sidebar';
  setChatMode: (mode: 'floating' | 'sidebar') => void;
  isCanvasMode: boolean;        // 👈 NUEVA
  setIsCanvasMode: (mode: boolean) => void;  // 👈 NUEVA
}


export default function FabMenu({
  isChatOpen,
  setIsChatOpen,
  chatMode,
  setChatMode
}: FabMenuProps) {
  const { darkMode } = useDarkMode();

  return (
    <div
      style={{
        position: 'fixed',
        bottom: '2rem',
        right: '2rem',
        zIndex: 100, // Debe ser menor que el z-index del modal (9999)
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        // Quitamos pointerEvents: none general para manejarlo en los elementos
      }}
    >
      {/* AnimatePresence permite que ActionModal ejecute su animación de salida
        antes de desaparecer del DOM.
      */}
      <AnimatePresence>
        {isChatOpen && (
          <ActionModal
            key="action-modal" // Key necesaria para AnimatePresence
            isOpen={isChatOpen}
            onClose={() => setIsChatOpen(false)}
            mode={chatMode}
            setMode={setChatMode}
          />
        )}
      </AnimatePresence>

      {/* Botón flotante animado */}
      <motion.button
        onClick={() => setIsChatOpen(true)}
        
        // Animación de estado
        initial={{ scale: 1, opacity: 1 }}
        animate={{
          scale: isChatOpen ? 0 : 1,
          opacity: isChatOpen ? 0 : 1,
          rotate: isChatOpen ? 90 : 0
        }}
        transition={{
          type: "spring",
          stiffness: 300,
          damping: 20,
          delay: isChatOpen ? 0 : 0.2 // Pequeño delay al aparecer para esperar al modal
        }}
        
        style={{
          width: '48px',
          height: '48px',
          borderRadius: '50%',
          backgroundColor: darkMode ? '#007BFF' : '#0056b3',
          color: '#fff',
          border: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
          cursor: 'pointer',
          position: 'absolute',
          bottom: 0,
          right: 0,
          zIndex: 101 // Justo por encima del placeholder del modal
        }}
        aria-label="Abrir chat de IA"
        whileHover={{ scale: 1.1 }}
        whileTap={{ scale: 0.9 }}
      >
        <Plus size={24} strokeWidth={2.5} />
      </motion.button>
    </div>
  );
}