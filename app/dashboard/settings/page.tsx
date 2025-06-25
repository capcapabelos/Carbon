// SettingsPage.tsx
'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link'; // Keep Link if you ever use it for actual routing
import {
  User, LifeBuoy, Bell, Shield, HardDrive, Plug, Brain, Settings as SettingsIcon, Menu as MenuIcon, X as CloseIcon
} from 'lucide-react';
import { motion, AnimatePresence, Variants } from 'framer-motion'; // <-- CAMBIO AQUÍ: Importa 'Variants' de 'framer-motion'

import AccountSettings from '@/components/dashboard/settings/AccountSettings';
import AiSettings from '@/components/dashboard/settings/AiSettings';
import BillingSettings from '@/components/dashboard/settings/BillingSettings';
import ConnectionsSettings from '@/components/dashboard/settings/ConnectionsSettings';
import GeneralSettings from '@/components/dashboard/settings/GeneralSettings';
import HelpAndSupport from '@/components/dashboard/settings/HelpAndSupport';
import NotificationsSettings from '@/components/dashboard/settings/NotificationsSettings';
import SecuritySettings from '@/components/dashboard/settings/SecuritySettings';

import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { useWindowWidth } from '@/hooks/useWindowWidth'; // Import the responsive hook

// Lista fija de secciones
const settingsNavItems = [
  { icon: <SettingsIcon size={20} />, path: 'general', labelKey: 'General' },
  { icon: <User size={20} />, path: 'account', labelKey: 'Account' },
  { icon: <Brain size={20} />, path: 'ai', labelKey: 'AI-Automation' },
  { icon: <Bell size={20} />, path: 'notifications', labelKey: 'Notifications' },
  { icon: <Shield size={20} />, path: 'security', labelKey: 'Security' },
  { icon: <HardDrive size={20} />, path: 'billing', labelKey: 'Billing' },
  { icon: <Plug size={20} />, path: 'connections', labelKey: 'Connections' },
  { icon: <LifeBuoy size={20} />, path: 'help', labelKey: 'Help' },
];

export default function SettingsPage() {
  const [activeSection, setActiveSection] = useState('general');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false); // New state for mobile sidebar
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();
  const router = useRouter(); // router not directly used but kept for context
  const windowWidth = useWindowWidth(); // Get window width for responsiveness


  // Define breakpoints for responsiveness
  const isMobile = windowWidth < 768; // For small screens (phones)
  const isTablet = windowWidth >= 768 && windowWidth < 1024; // For tablets
  const isDesktop = windowWidth >= 1024; // For desktops and larger screens

  // Close sidebar automatically if screen size becomes desktop or larger
  useEffect(() => {
    if (isDesktop && isSidebarOpen) {
      setIsSidebarOpen(false);
    }
  }, [isDesktop, isSidebarOpen]);

  // Function to render the active settings component

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const tab = searchParams.get('tab');
    const gmailConnected = searchParams.get('gmail_connected');

    if (tab) {
      setActiveSection(tab);
    }
    if (gmailConnected === 'true') {
      console.log('Gmail successfully connected!');
      // Show a toast, alert, or any other action here
    }
  }, []);


  const renderSection = () => {
    switch (activeSection) {
      case 'general': return <GeneralSettings />;
      case 'account': return <AccountSettings />;
      case 'ai': return <AiSettings />;
      case 'notifications': return <NotificationsSettings />;
      case 'security': return <SecuritySettings />;
      case 'billing': return <BillingSettings />;
      case 'connections': return <ConnectionsSettings />;
      case 'help': return <HelpAndSupport />;
      default:
        return (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            style={{
              padding: '2rem',
              textAlign: 'center',
              color: darkMode ? '#ccc' : '#555',
              background: darkMode ? '#282828' : '#f0f2f5', // Soft background for empty state
              borderRadius: '12px',
              minHeight: '300px', // Ensure some height
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center',
            }}>
            <h3 style={{ fontSize: '1.5rem', marginBottom: '1rem', color: darkMode ? '#f4f4f5' : '#111' }}>
              {t('settings.sectionNotFoundTitle')}
            </h3>
            <p style={{ color: darkMode ? '#aaa' : '#666' }}>{t('settings.sectionNotFoundDescription')}</p>
          </motion.div>
        );
    }
  };


  // Variants for Framer Motion sidebar animation
  const sidebarVariants: Variants = { // <-- CAMBIO AQUÍ: Añade la anotación de tipo 'Variants'
    open: { x: 0, opacity: 1, transition: { type: "spring", stiffness: 300, damping: 30 } },
    closed: { x: '-100%', opacity: 0, transition: { type: "spring", stiffness: 300, damping: 30 } },
  };

  return (
    <div style={{
      display: 'flex',
      flexDirection: isMobile ? 'column' : 'row', // Stack vertically on mobile, side-by-side otherwise
      gap: isMobile ? '1.5rem' : '2rem', // Responsive gap
      minHeight: '100vh', // Ensure page takes full viewport height
      background: darkMode ? '#1A1A1A' : '#fcfbfc', // Consistent background
      padding: isMobile ? '1.5rem' : '2rem 3rem', // More padding on larger screens
      borderRadius: '1rem', // Subtle border radius for the whole page content
      position: 'relative', // For sidebar positioning
    }}>
      {/* Mobile Header & Menu Toggle */}
      {!isDesktop && ( // Show on mobile and tablet
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingBottom: '1rem',
          borderBottom: darkMode ? '1px solid #333' : '1px solid #eee',
          marginBottom: '1rem',
          position: isMobile ? 'sticky' : 'relative', // Sticky on mobile for easy access
          top: 0,
          background: darkMode ? '#1A1A1A' : '#fcfbfc',
          zIndex: 20, // Ensure it's above other content
          padding: '0.5rem 0', // Padding for the header
        }}>
          <h2 style={{
            fontSize: '1.8rem', // Larger title for prominence
            fontWeight: '700',
            color: darkMode ? '#f4f4f5' : '#111',
          }}>
            {t('Settings')}
          </h2>
          <button
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: darkMode ? '#fff' : '#4f46e5',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '0.5rem',
              borderRadius: '8px',
              transition: 'background 0.2s ease',
              // Add a hover effect via global CSS or styled-components for production
            }}
          >
            {isSidebarOpen ? <CloseIcon size={28} /> : <MenuIcon size={28} />}
          </button>
        </div>
      )}

      {/* Sidebar Navigation */}
      <AnimatePresence>
        {(isDesktop || isSidebarOpen) && (
          <motion.aside
            key="settings-sidebar"
            initial={isDesktop ? false : "closed"} // No initial animation if desktop (already visible)
            animate={isDesktop ? false : "open"} // No animation if desktop
            exit="closed"
            variants={sidebarVariants}
            style={{
              minWidth: isDesktop ? '250px' : 'calc(100% - 3rem)', // Wider on desktop, nearly full width on mobile
              maxWidth: isDesktop ? '250px' : '300px', // Max width for mobile sidebar
              padding: '1.5rem',
              backgroundColor: darkMode ? '#1f1f1f' : '#ffffff', // Slightly darker/lighter background for contrast
              borderRadius: '16px', // More prominent border radius
              boxShadow: '0 8px 30px rgba(0, 0, 0, 0.15)', // Stronger shadow
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem', // Slightly tighter gap for nav items
              height: isDesktop ? 'auto' : 'calc(100vh - 120px)', // Flexible height on desktop, constrained on mobile
              // position: isDesktop ? 'sticky' : 'fixed', // Sticky on desktop, fixed on mobile
              // top: isDesktop ? '2rem' : '70px', // Align with page top on desktop, below header on mobile
              // left: isDesktop ? 'unset' : (isSidebarOpen ? '1.5rem' : '-100%'), // Dynamic left for mobile off-canvas
              // right: isDesktop ? 'unset' : (isSidebarOpen ? '1.5rem' : 'unset'), // For centering on mobile if needed
              // Modificaciones para posición y zIndex para evitar conflicto con la barra de navegación del Dashboard
              position: isDesktop ? 'sticky' : 'fixed',
              top: isDesktop ? '2rem' : 'var(--dashboard-header-height, 70px)', // Ajuste para el header del dashboard
              left: isDesktop ? 'unset' : (isSidebarOpen ? '1.5rem' : '-100%'),
              right: isDesktop ? 'unset' : 'auto', // Asegúrate de que no haya un 'right' que lo empuje
              zIndex: isDesktop ? 30 : (isSidebarOpen ? 50 : 0), // Mayor z-index para el sidebar fijo en móvil
              overflowY: 'auto', // Scrollable if content overflows
              border: darkMode ? '1px solid #333' : '1px solid #e0e0e0', // Subtle border
            }}
          >
            {isDesktop && ( // Only show "Settings" title on desktop sidebar
              <h2 style={{
                fontSize: '1.4rem', // Slightly larger for desktop sidebar
                fontWeight: '600',
                marginBottom: '1rem',
                color: darkMode ? '#f4f4f5' : '#111',
              }}>
                {t('Settings')}
              </h2>
            )}
            <nav style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {settingsNavItems.map((item) => (
                <button
                  key={item.path}
                  onClick={() => {
                    setActiveSection(item.path);
                    if (!isDesktop) { // Close sidebar on mobile after selection
                      setIsSidebarOpen(false);
                    }
                  }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '0.75rem',
                    padding: '0.9rem 1.2rem', // Slightly more padding for better touch targets
                    borderRadius: '10px', // More rounded buttons
                    backgroundColor:
                      activeSection === item.path
                        ? (darkMode ? '#3a3a3a' : '#e0e7ff') : 'transparent', // Slightly different active background
                    color:
                      activeSection === item.path
                        ? (darkMode ? '#fff' : '#4f46e5') : (darkMode ? '#c0c0c0' : '#555'), // Adjusted colors for serenity
                    fontWeight: activeSection === item.path ? '600' : 'normal',
                    border: 'none',
                    cursor: 'pointer',
                    transition: 'background 0.2s ease, color 0.2s ease, transform 0.1s ease', // Added transform for subtle press effect
                    textAlign: 'left', // Ensure text aligns left
                    boxShadow: activeSection === item.path && darkMode ? '0 2px 8px rgba(0,0,0,0.3)' : 'none',
                    // @ts-ignore // Subtle shadow for active item in dark mode
                    // Los estilos de '&:hover' y '&:active' no se pueden aplicar directamente en el objeto 'style' de React/JSX
                    // Estos deberían ir en un archivo CSS modular (como settings.module.css) o con librerías como Emotion/Styled Components.
                    // Los he comentado para evitar el error de TS.
                    /* '&:hover': {
                      background: darkMode ? '#2d2d2d' : '#f0f2f5', // Hover effect
                      color: darkMode ? '#fff' : '#333',
                    },
                    '&:active': {
                      transform: 'scale(0.98)', // Subtle click effect
                    } */
                  }}
                >
                  {item.icon}
                  <span>{t(item.labelKey)}</span>
                </button>
              ))}
            </nav>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Overlay for mobile sidebar */}
      <AnimatePresence>
        {isMobile && isSidebarOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.6 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsSidebarOpen(false)}
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: '#000',
              zIndex: 25, // Between content and sidebar
            }}
          />
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div style={{
        flex: 1,
        background: darkMode ? '#282828' : '#ffffff', // Content area background
        borderRadius: '16px',
        padding: isMobile ? '1.5rem' : '2.5rem', // Responsive padding for content
        boxShadow: '0 8px 30px rgba(0, 0, 0, 0.08)',
        minHeight: isDesktop ? 'calc(100vh - 4rem)' : 'auto', // Adapt height
        overflowY: 'auto', // Enable scrolling for content if needed
        color: darkMode ? '#f4f4f5' : '#111',
      }}>
        <AnimatePresence mode="wait"> {/* Use mode="wait" to ensure exit animation completes before new component mounts */}
          <motion.div
            key={activeSection} // Key for section transition
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            {renderSection()}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}