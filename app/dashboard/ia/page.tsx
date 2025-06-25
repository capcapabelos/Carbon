// components/dashboard/StorelyBrainPage.tsx (assuming this is your path)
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
  // const isDesktopOrLarger = windowWidth >= 1024; // Not explicitly used for conditional rendering in the current style logic, but good to have

  // @ts-ignore is used because `useKnowledgeStats` might not have its types fully aligned
  // with a direct expectation of `user.id` always being non-null without a stricter check.
  // In a real app, you'd ensure `userId` is `string | undefined` and handle `undefined`.
  const { stats, refetch } = useKnowledgeStats(activeCard, user?.id);

  // Colores ajustados para mayor pulcritud y serenidad
  const backgroundColor = darkMode ? '#1A1A1A' : '#fcfbfc'; // Gris oscuro suave / Blanco roto
  const primaryPurple = '#5C2D91'; // Púrpura ligeramente más suave
  const primaryBlue = '#1E88E5'; // Azul cobalto
  const textColorLight = '#ffffff';
  const textColorDark = '#222222'; // Gris muy oscuro para modo claro en títulos

  const handleToggle = (card: 'purple' | 'blue') => {
    setActiveCard(card);
    setIsMobileMenuOpen(false); // Close menu on selection
  };

  // The loading and user not found states are crucial for a smooth UX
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
          textAlign: 'center', // Center text for better presentation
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
          textAlign: 'center', // Center text for better presentation
        }}>
        Por favor, inicia sesión para ver tu Storely Brain.
      </motion.div>
    );
  }

  return (
    <div style={{
      minHeight: '100vh',
      background: backgroundColor,
      padding: isTabletOrLarger ? '3.5rem 3.5rem' : '2rem', // Responsive padding
      borderRadius: '2rem',
      overflow: 'hidden', // Ensures no content overflows rounded corners
      display: 'flex',
      flexDirection: 'column',
      gap: isTabletOrLarger ? '2.5rem' : '2rem', // Responsive spacing between sections
    }}>
      {/* Title and subtitle for Cerbero */}
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: "easeOut" }}
        style={{
          textAlign: isTabletOrLarger ? 'left' : 'center', // Align text responsively
        }}
      >
        <h1 style={{
          fontSize: isTabletOrLarger ? '2.8rem' : '2.2rem', // Larger on desktop, smaller on mobile
          fontWeight: 800,
          color: darkMode ? '#ffffff' : textColorDark,
          lineHeight: 1.1,
          transition: 'color 0.3s ease', // Smooth color transition for dark mode
        }}>
          Storely Brain <span style={{
            fontWeight: 600,
            fontSize: isTabletOrLarger ? '2.2rem' : '1.8rem', // Responsive font size for 'Cerbero'
            opacity: 0.8,
            color: darkMode ? '#E0E0E0' : primaryPurple,
          }}>Cerbero</span>
        </h1>
        <p style={{
          fontSize: isTabletOrLarger ? '1.2rem' : '1rem', // Responsive font size for subtitle
          color: darkMode ? '#A0A0A0' : '#666666',
          marginTop: '0.5rem',
          maxWidth: isTabletOrLarger ? '600px' : '100%', // Constrain width on desktop for readability, full width on mobile
          lineHeight: 1.5,
        }}>
          Tu guardián de conocimiento personal. Organiza, conecta y accede a tu información con una inteligencia sin precedentes.
        </p>
      </motion.div>

      {/* Card Selection for Mobile (Dropdown) */}
      {!isTabletOrLarger && ( // Only render this section on screens smaller than tablet
        <div style={{ position: 'relative', zIndex: 5 }}> {/* Added zIndex to ensure dropdown is above other content */}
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
                  width: '100%', // Occupy full width of its parent button
                  background: darkMode ? '#333' : '#eee',
                  borderRadius: '0.75rem',
                  marginTop: '0.5rem',
                  boxShadow: '0 4px 15px rgba(0,0,0,0.2)',
                  zIndex: 10, // Ensure dropdown content is above other elements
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
                      // Using a function for hover pseudo-class (only works if you use a CSS-in-JS lib or global CSS)
                      // For pure inline style, this won't work. This is a common limitation of inline styles.
                      // Consider using CSS Modules or styled-components for hover effects.
                      // '&:hover': { background: darkMode ? '#444' : '#ddd', }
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
      {isTabletOrLarger && ( // Only render this section on screens tablet or larger
        <div style={{
          position: 'relative',
          height: '200px', // Fixed height for stacked effect on larger screens
          marginTop: '1rem',
          display: 'block', // Always block on larger screens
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
                    flexDirection: isTabletOrLarger ? 'row' : 'column', // Layout of stats changes based on screen size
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
                width={isTabletOrLarger ? 130 : 100} // Responsive image size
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
                    flexDirection: isTabletOrLarger ? 'row' : 'column', // Layout of stats changes based on screen size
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
        padding: isTabletOrLarger ? '2.5rem 2.5rem' : '1.5rem', // Responsive padding for content area
        minHeight: '300px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start', // Align content to the top
        boxShadow: darkMode ? '0 4px 15px rgba(0,0,0,0.5)' : '0 4px 15px rgba(0,0,0,0.08)',
        border: darkMode ? '1px solid rgba(255,255,255,0.05)' : 'none',
        flexGrow: 1, // Allows this section to grow and take available vertical space
        overflow: 'hidden', // Prevents internal content from overflowing its rounded corners
      }}>
        <KnowledgeList
          key={user.id + activeCard} // Key ensures remount when card changes, refetching data
          ref={knowledgeListRef}
          storeKey={activeCard}
          // @ts-ignore
          userId={user.id}
          onItemDeleted={() => refetch()} // Refetches stats when an item is deleted
        />
        <div style={{ marginTop: '2rem' }}> {/* Consistent spacing above the button */}
          <AddInfoButton
            storeKey={activeCard}
            onInfoAdded={() => {
              knowledgeListRef.current?.refetch(); // Refetches the list
              refetch(); // Refetches the stats
            }}
          />
        </div>
      </div>
    </div>
  );
}