'use client';

import Image from 'next/image';
import { useRef, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import AddInfoButton from '@/components/dashboard/ui/AddInfoButton';
import KnowledgeList from '@/components/dashboard/brain/KnowledgeList';
import { useDarkMode } from '@/context/DarkModeContext';
import { useKnowledgeStats } from '@/hooks/useKnowledgeStats';
import { useUser } from '@clerk/nextjs';

export default function StorelyBrainPage() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();

  const [activeCard, setActiveCard] = useState<'purple' | 'blue'>('purple');
  const knowledgeListRef = useRef<{ refetch: () => void }>(null);

  // @ts-ignore
  const { stats, refetch } = useKnowledgeStats(activeCard, user?.id);

  // Colores ajustados para mayor pulcritud y serenidad
  const backgroundColor = darkMode ? '#1A1A1A' : '#fcfbfc'; // Gris oscuro suave / Blanco roto
  const primaryPurple = '#5C2D91'; // Púrpura ligeramente más suave
  const primaryBlue = '#1E88E5'; // Azul cobalto
  const textColorLight = '#ffffff';
  const textColorDark = '#222222'; // Gris muy oscuro para modo claro en títulos

  const handleToggle = () => {
    setActiveCard(prev => (prev === 'purple' ? 'blue' : 'purple'));
  };

  if (!isLoaded) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5 }}
        style={{
          minHeight: '100vh',
          background: backgroundColor,
          padding: '3rem 3.5rem',
          borderRadius: '2rem',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          color: darkMode ? '#f4f4f5' : textColorDark
        }}>
        Cargando datos de usuario...
      </motion.div>
    );
  }

  if (!user) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5 }}
        style={{
          minHeight: '100vh',
          background: backgroundColor,
          padding: '3rem 3.5rem',
          borderRadius: '2rem',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          color: darkMode ? '#f4f4f5' : textColorDark
        }}>
        Por favor, inicia sesión para ver tu Storely Brain.
      </motion.div>
    );
  }

  return (
    <div style={{
      minHeight: '100vh',
      background: backgroundColor,
      padding: '3.5rem 3.5rem', // Ligeramente más padding vertical
      borderRadius: '2rem',
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      gap: '2.5rem',
    }}>
      {/* Título y subtítulo para Cerbero */}
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: "easeOut" }}
      >
        <h1 style={{
          fontSize: '2.8rem', // Más grande para impacto
          fontWeight: 800,
          color: darkMode ? '#ffffff' : textColorDark, // Negro suave para el título en modo claro
          lineHeight: 1.1, // Mejor espaciado
          transition: 'color 0.3s ease',
        }}>
          Storely Brain <span style={{ fontWeight: 600, fontSize: '2.2rem', opacity: 0.8, color: darkMode ? '#E0E0E0' : primaryPurple }}>Cerbero</span>
        </h1>
        <p style={{
          fontSize: '1.2rem', // Más legible
          color: darkMode ? '#A0A0A0' : '#666666', // Gris suave
          marginTop: '0.5rem',
          maxWidth: '600px', // Limita el ancho para mejor legibilidad
          lineHeight: 1.5,
        }}>
          Tu guardián de conocimiento personal. Organiza, conecta y accede a tu información con una inteligencia sin precedentes.
        </p>
      </motion.div>

      {/* Cards */}
      <div style={{ position: 'relative', height: '200px', marginTop: '1rem' }}> {/* Más espacio después del título */}
        {/* Purple Card */}
        <motion.div
          onClick={activeCard !== 'purple' ? handleToggle : undefined}
          initial={false}
          animate={{
            top: activeCard === 'purple' ? 0 : 80,
            zIndex: activeCard === 'purple' ? 2 : 1,
            scale: activeCard === 'purple' ? 1 : 0.95,
          }}
          transition={{ duration: 0.5, ease: "easeInOut" }}
          style={{
            position: 'absolute',
            width: '100%',
            background: primaryPurple,
            borderRadius: '2rem', // Bordes más suaves
            padding: '2rem 2.5rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            cursor: activeCard !== 'purple' ? 'pointer' : 'default',
            boxShadow: '0 8px 30px rgba(0,0,0,0.12)', // Sombra más difusa
          }}
        >
          <AnimatePresence>
            {activeCard === 'purple' && (
              <motion.div
                key="purpleStats"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.4 }}
              >
                <p style={{ fontSize: '1rem', color: textColorLight, opacity: 0.95, marginBottom: '0.25rem' }}>
                  Estado del Conocimiento (Activo)
                </p>
                <div style={{
                  display: 'flex',
                  gap: '2.8rem', // Ligeramente más espacio entre stats
                  fontWeight: 600,
                  color: textColorLight,
                  fontSize: '1.2rem', // Ligeramente más grande
                  marginTop: '0.5rem'
                }}>
                  <div><strong>{stats.text}</strong> Texto</div>
                  <div><strong>{stats.link}</strong> Enlace</div>
                  <div><strong>{stats.file}</strong> Archivo</div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div style={{ flexShrink: 0 }}>
            <Image
              src="/icons/brain.png"
              alt="Brain"
              width={130}
              height={130}
              style={{
                objectFit: 'contain',
                filter: 'drop-shadow(0 6px 12px rgba(0,0,0,0.2))', // Sombra más pronunciada para el icono
              }}
            />
          </div>
        </motion.div>

        {/* Blue Card */}
        <motion.div
          onClick={activeCard !== 'blue' ? handleToggle : undefined}
          initial={false}
          animate={{
            top: activeCard === 'blue' ? 0 : 80,
            zIndex: activeCard === 'blue' ? 2 : 1,
            scale: activeCard === 'blue' ? 1 : 0.95,
          }}
          transition={{ duration: 0.5, ease: "easeInOut" }}
          style={{
            position: 'absolute',
            width: '100%',
            background: primaryBlue,
            borderRadius: '2rem', // Bordes más suaves
            padding: '2rem 2.5rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            cursor: activeCard !== 'blue' ? 'pointer' : 'default',
            boxShadow: '0 8px 30px rgba(0,0,0,0.12)', // Sombra más difusa
          }}
        >
          <AnimatePresence>
            {activeCard === 'blue' && (
              <motion.div
                key="blueStats"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.4 }}
              >
                <p style={{ fontSize: '1rem', color: textColorLight, opacity: 0.95, marginBottom: '0.25rem' }}>
                  Estado del Conocimiento (Pasivo)
                </p>
                <div style={{
                  display: 'flex',
                  gap: '2.8rem',
                  fontWeight: 600,
                  color: textColorLight,
                  fontSize: '1.2rem',
                  marginTop: '0.5rem'
                }}>
                  <div><strong>{stats.text}</strong> Texto</div>
                  <div><strong>{stats.link}</strong> Enlace</div>
                  <div><strong>{stats.file}</strong> Archivo</div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div style={{ flexShrink: 0 }}>
            <Image
              src="/icons/brain.png"
              alt="Brain"
              width={130}
              height={130}
              style={{
                objectFit: 'contain',
                filter: 'drop-shadow(0 6px 12px rgba(0,0,0,0.2))',
              }}
            />
          </div>
        </motion.div>
      </div>

      {/* Content */}
      <div style={{
        background: darkMode ? '#282828' : '#ffffff', // Gris más cálido en dark mode
        borderRadius: '1.75rem', // Consistente con las tarjetas
        padding: '2.5rem 2.5rem',
        minHeight: '300px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        boxShadow: darkMode ? '0 4px 15px rgba(0,0,0,0.5)' : '0 4px 15px rgba(0,0,0,0.08)', // Sombra ajustada
        border: darkMode ? '1px solid rgba(255,255,255,0.05)' : 'none', // Borde sutil en dark mode
      }}>
        <KnowledgeList
          key={user.id + activeCard}
          ref={knowledgeListRef}
          storeKey={activeCard}
          // @ts-ignore
          userId={user.id}
          onItemDeleted={() => refetch()}
        />
        <div style={{ marginTop: '2.5rem' }}> {/* Más espacio sobre el botón */}
          <AddInfoButton
            storeKey={activeCard}
            onInfoAdded={() => {
              knowledgeListRef.current?.refetch();
              refetch();
            }}
          />
        </div>
      </div>
    </div>
  );
}