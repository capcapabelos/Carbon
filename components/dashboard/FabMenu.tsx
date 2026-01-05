'use client';

import { Plus } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import ActionModal from '@/components/dashboard/modals/ActionModal'; 

// 1. Definimos la interfaz de lo que este componente espera recibir del Layout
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
        pointerEvents: 'none',
      }}
    >
      {/* 2. Pasamos las props al ActionModal.
         Nota: ActionModal espera 'mode' y 'setMode', así que hacemos el mapeo aquí.
      */}
      <ActionModal 
        isOpen={isChatOpen} 
        onClose={() => setIsChatOpen(false)} 
        mode={chatMode}       // Pasamos el valor actual
        setMode={setChatMode} // Pasamos la función para cambiarlo
      />

      <button
        onClick={() => setIsChatOpen(true)}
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
          transition: 'all 0.4s cubic-bezier(0.16, 1, 0.3, 1)',
          
          // Ocultamos el botón si el chat está abierto
          opacity: isChatOpen ? 0 : 1,
          transform: isChatOpen ? 'scale(0.3) rotate(90deg)' : 'scale(1) rotate(0deg)',
          pointerEvents: isChatOpen ? 'none' : 'auto',
          
          position: 'absolute',
          bottom: 0,
          right: 0,
        }}
        aria-label="Abrir chat de IA"
      >
        <Plus size={24} strokeWidth={2.5} />
      </button>
    </div>
  );
}