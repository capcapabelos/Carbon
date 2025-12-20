'use client';

import Image from 'next/image';
import { useRef, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import AddInfoButton from '@/components/dashboard/ui/AddInfoButton';
import KnowledgeList from '@/components/dashboard/brain/KnowledgeList';
import { useDarkMode } from '@/context/DarkModeContext';
import { useKnowledgeStats } from '@/hooks/useKnowledgeStats';
import { useUser } from '@clerk/nextjs';
import { useWindowWidth } from '@/hooks/useWindowWidth'; // Import the new hook
import FloatingButtom from '@/components/dashboard/answers/buttom'; // Importamos el componente del botón flotante original
import ProactiveButton from '@/components/dashboard/answers/ProactiveButton'; // Importamos el nuevo botón de ideas proactivas

export default function StorelyBrainPage() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const windowWidth = useWindowWidth(); // Get current window width

  const [activeCard, setActiveCard] = useState<'purple' | 'blue'>('purple');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false); // New state for mobile menu
  // Correct type for useRef when referencing a component with a method
  const knowledgeListRef = useRef<{ refetch: () => void }>(null);

  // Define breakpoints
  const isTabletOrLarger = windowWidth >= 768;

  // @ts-ignore
  const { stats, refetch } = useKnowledgeStats(activeCard, user?.id);

  // Colores ajustados para mayor pulcritud y serenidad
  const backgroundColor = darkMode ? '#1A1A1A' : '#fcfbfc';
  const primaryPurple = '#5C2D91';
  const primaryBlue = '#1E88E5';
  const textColorLight = '#ffffff';
  const textColorDark = '#222222';

  // Determinamos el color del botón principal basado en la tarjeta activa, similar a Card5
  const actionButtonColor = activeCard === 'purple' ? primaryPurple : primaryBlue;

  const handleToggle = (card: 'purple' | 'blue') => {
    setActiveCard(card);
    setIsMobileMenuOpen(false);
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
          color: darkMode ? '#f4f4f5' : textColorDark,
          textAlign: 'center',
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
          color: darkMode ? '#f4f4f5' : textColorDark,
          textAlign: 'center',
        }}>
        Por favor, inicia sesión para ver tu Storely Brain.
      </motion.div>
    );
  }

  return (
    <div style={{
      minHeight: '100vh',
      background: backgroundColor,
      padding: isTabletOrLarger ? '3.5rem 3.5rem' : '2rem',
      borderRadius: '2rem',
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      gap: isTabletOrLarger ? '2.5rem' : '2rem',
      position: 'relative',
    }}>
      {/* Title and subtitle for Cerbero */}
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: "easeOut" }}
        style={{
          textAlign: isTabletOrLarger ? 'left' : 'center',
        }}
      >
        <h1 style={{
          fontSize: isTabletOrLarger ? '2.8rem' : '2.2rem',
          fontWeight: 800,
          color: darkMode ? '#ffffff' : textColorDark,
          lineHeight: 1.1,
          transition: 'color 0.3s ease',
        }}>
          Storely Brain <span style={{
            fontWeight: 600,
            fontSize: isTabletOrLarger ? '2.2rem' : '1.8rem',
            opacity: 0.8,
            color: darkMode ? '#E0E0E0' : primaryPurple,
          }}>Cerbero</span>
        </h1>
        <p style={{
          fontSize: isTabletOrLarger ? '1.2rem' : '1rem',
          color: darkMode ? '#A0A0A0' : '#666666',
          marginTop: '0.5rem',
          maxWidth: isTabletOrLarger ? '600px' : '100%',
          lineHeight: 1.5,
        }}>
          Tu guardián de conocimiento personal. Organiza, conecta y accede a tu información con una inteligencia sin precedentes.
        </p>
      </motion.div>

      {/* Card Selection for Mobile (Dropdown) */}
      {!isTabletOrLarger && (
        <div style={{ position: 'relative', zIndex: 5 }}>
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            style={{
              background: darkMode ? '#333' : '#eee',
              color: darkMode ? textColorLight : textColorDark,
              padding: '0.8rem 1.2rem',
              borderRadius: '0.75rem',
              border: 'none',
              width: '100%',
              fontSize: '1rem',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              boxShadow: '0 2px 10px rgba(0,0,0,0.1)',
              transition: 'background 0.3s ease, color 0.3s ease',
            }}
          >
            {activeCard === 'purple' ? 'Estado del Conocimiento (Activo)' : 'Estado del Conocimiento (Pasivo)'}
            <span style={{ marginLeft: '0.5rem', transform: isMobileMenuOpen ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.3s ease' }}>▼</span>
          </button>
          <AnimatePresence>
            {isMobileMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.3 }}
                style={{
                  position: 'absolute',
                  width: '100%',
                  background: darkMode ? '#333' : '#eee',
                  borderRadius: '0.75rem',
                  marginTop: '0.5rem',
                  boxShadow: '0 4px 15px rgba(0,0,0,0.2)',
                  zIndex: 10,
                }}
              >
                <ul style={{ listStyle: 'none', padding: '0.5rem 0', margin: 0 }}>
                  <li
                    onClick={() => handleToggle('purple')}
                    style={{
                      padding: '0.75rem 1.2rem',
                      cursor: 'pointer',
                      color: darkMode ? textColorLight : textColorDark,
                      fontWeight: activeCard === 'purple' ? 700 : 400,
                      background: activeCard === 'purple' ? (darkMode ? '#444' : '#ddd') : 'transparent',
                      borderRadius: '0.5rem',
                      margin: '0 0.5rem',
                      transition: 'background 0.2s ease',
                    }}
                  >
                    Estado del Conocimiento (Activo)
                  </li>
                  <li
                    onClick={() => handleToggle('blue')}
                    style={{
                      padding: '0.75rem 1.2rem',
                      cursor: 'pointer',
                      color: darkMode ? textColorLight : textColorDark,
                      fontWeight: activeCard === 'blue' ? 700 : 400,
                      background: activeCard === 'blue' ? (darkMode ? '#444' : '#ddd') : 'transparent',
                      borderRadius: '0.5rem',
                      margin: '0 0.5rem',
                      transition: 'background 0.2s ease',
                    }}
                  >
                    Estado del Conocimiento (Pasivo)
                  </li>
                </ul>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Cards for Tablet and Desktop */}
      {isTabletOrLarger && (
        <div style={{
          position: 'relative',
          height: '200px',
          marginTop: '1rem',
          display: 'block',
        }}>
          {/* Purple Card */}
          <motion.div
            onClick={() => handleToggle('purple')}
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
              borderRadius: '2rem',
              padding: '2rem 2.5rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              cursor: activeCard !== 'purple' ? 'pointer' : 'default',
              boxShadow: '0 8px 30px rgba(0,0,0,0.12)',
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
                    flexDirection: isTabletOrLarger ? 'row' : 'column',
                    gap: isTabletOrLarger ? '2.8rem' : '1rem',
                    fontWeight: 600,
                    color: textColorLight,
                    fontSize: isTabletOrLarger ? '1.2rem' : '1rem',
                    marginTop: '0.5rem',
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
                width={isTabletOrLarger ? 130 : 100}
                height={isTabletOrLarger ? 130 : 100}
                style={{
                  objectFit: 'contain',
                  filter: 'drop-shadow(0 6px 12px rgba(0,0,0,0.2))',
                }}
              />
            </div>
          </motion.div>

          {/* Blue Card */}
          <motion.div
            onClick={() => handleToggle('blue')}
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
              borderRadius: '2rem',
              padding: '2rem 2.5rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              cursor: activeCard !== 'blue' ? 'pointer' : 'default',
              boxShadow: '0 8px 30px rgba(0,0,0,0.12)',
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
                    flexDirection: isTabletOrLarger ? 'row' : 'column',
                    gap: isTabletOrLarger ? '2.8rem' : '1rem',
                    fontWeight: 600,
                    color: textColorLight,
                    fontSize: isTabletOrLarger ? '1.2rem' : '1rem',
                    marginTop: '0.5rem',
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
                width={isTabletOrLarger ? 130 : 100}
                height={isTabletOrLarger ? 130 : 100}
                style={{
                  objectFit: 'contain',
                  filter: 'drop-shadow(0 6px 12px rgba(0,0,0,0.2))',
                }}
              />
            </div>
          </motion.div>
        </div>
      )}

      {/* Content */}
      <div style={{
        background: darkMode ? '#282828' : '#ffffff',
        borderRadius: '1.75rem',
        padding: isTabletOrLarger ? '2.5rem 2.5rem' : '1.5rem',
        minHeight: '300px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        boxShadow: darkMode ? '0 4px 15px rgba(0,0,0,0.5)' : '0 4px 15px rgba(0,0,0,0.08)',
        border: darkMode ? '1px solid rgba(255,255,255,0.05)' : 'none',
        flexGrow: 1,
        overflow: 'hidden',
      }}>
        <KnowledgeList
          key={user.id + activeCard}
          ref={knowledgeListRef}
          storeKey={activeCard}
          // @ts-ignore
          userId={user.id}
          onItemDeleted={() => refetch()}
        />
        
        {/* Contenedor del Botón AddInfoButton ensanchado */}
        <div style={{ 
          marginTop: '2rem', 
          width: '100%', 
          maxWidth: '500px', // Ocupa un ancho generoso
          display: 'flex',
          justifyContent: 'center'
        }}>
          <AddInfoButton
            storeKey={activeCard}
            onInfoAdded={() => {
              knowledgeListRef.current?.refetch();
              refetch();
            }}
            // He añadido estilos aquí que podrías aplicar dentro del componente AddInfoButton
            // para que se vea igual que el de Card5:
            // width: '100%', height: '46px', fontWeight: 600, borderRadius: '0.6rem'
          />
        </div>
      </div>
      
      {/* Botones Flotantes */}
      <div style={{ zIndex: 100 }}>
        {/* Botón de Preguntas Diarias (Morado) */}
        <FloatingButtom />
        
        {/* Botón de Ideas Proactivas (Ámbar) - Colocado al lado */}
        <ProactiveButton />
      </div>
      
    </div>
  );
}