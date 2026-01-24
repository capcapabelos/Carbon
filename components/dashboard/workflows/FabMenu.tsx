// components/dashboard/workflows/FabMenu.tsx
// Versión simplificada - Canvas ahora es una página separada

'use client';

import { Plus } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import ActionModal from '@/components/dashboard/modals/ActionModal';
import { AnimatePresence, motion } from 'framer-motion';

interface FabMenuProps {
  isChatOpen: boolean;
  setIsChatOpen: (open: boolean) => void;
  chatMode: 'floating' | 'sidebar';
  setChatMode: (mode: 'floating' | 'sidebar') => void;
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
        zIndex: 100,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
      }}
    >
      {/* Modal de Chat/Workflows */}
      <AnimatePresence>
        {isChatOpen && (
          <ActionModal
            key="action-modal"
            isOpen={isChatOpen}
            onClose={() => setIsChatOpen(false)}
            mode={chatMode}
            setMode={setChatMode}
          />
        )}
      </AnimatePresence>

      {/* Botón flotante */}
      <motion.button
        onClick={() => setIsChatOpen(true)}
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
          delay: isChatOpen ? 0 : 0.2
        }}
        style={{
          width: '56px',
          height: '56px',
          borderRadius: '16px',
          background: darkMode 
            ? 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)'
            : 'linear-gradient(135deg, #3b82f6 0%, #6366f1 100%)',
          color: '#fff',
          border: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: darkMode
            ? '0 8px 32px rgba(99, 102, 241, 0.4), 0 0 0 1px rgba(255,255,255,0.1)'
            : '0 8px 32px rgba(59, 130, 246, 0.35)',
          cursor: 'pointer',
          position: 'absolute',
          bottom: 0,
          right: 0,
          zIndex: 101,
        }}
        aria-label="Abrir asistente de IA"
        whileHover={{ 
          scale: 1.08,
          boxShadow: darkMode
            ? '0 12px 40px rgba(99, 102, 241, 0.5), 0 0 0 1px rgba(255,255,255,0.15)'
            : '0 12px 40px rgba(59, 130, 246, 0.45)',
        }}
        whileTap={{ scale: 0.95 }}
      >
        <Plus size={26} strokeWidth={2.5} />
      </motion.button>
    </div>
  );
}