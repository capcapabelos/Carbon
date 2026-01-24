// SettingsPage.tsx
// Versión simplificada - Sin sidebar, navegación via menú del engranaje
'use client';

import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  User, LifeBuoy, Bell, Shield, HardDrive, Plug, Brain, Settings as SettingsIcon, 
  ChevronLeft
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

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
import { useWindowWidth } from '@/hooks/useWindowWidth';

// Mapeo de secciones a iconos y títulos
const sectionConfig: Record<string, { icon: React.ReactNode; title: string; titleKey: string }> = {
  general: { icon: <SettingsIcon size={22} />, title: 'General Settings', titleKey: 'General' },
  account: { icon: <User size={22} />, title: 'Account Settings', titleKey: 'Account' },
  ai: { icon: <Brain size={22} />, title: 'AI & Automation', titleKey: 'AI-Automation' },
  notifications: { icon: <Bell size={22} />, title: 'Notifications', titleKey: 'Notifications' },
  security: { icon: <Shield size={22} />, title: 'Security & Privacy', titleKey: 'Security' },
  billing: { icon: <HardDrive size={22} />, title: 'Billing & Plans', titleKey: 'Billing' },
  connections: { icon: <Plug size={22} />, title: 'Connections', titleKey: 'Connections' },
  help: { icon: <LifeBuoy size={22} />, title: 'Help & Support', titleKey: 'Help' },
};

export default function SettingsPage() {
  const [activeSection, setActiveSection] = useState('general');
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();
  const router = useRouter();
  const searchParams = useSearchParams();
  const windowWidth = useWindowWidth();

  const [previousPath, setPreviousPath] = useState('/dashboard');

  const isMobile = windowWidth < 768;

  // Leer parámetros de URL
  useEffect(() => {
    const tab = searchParams.get('tab');
    const from = searchParams.get('from');
    const gmailConnected = searchParams.get('gmail_connected');

    if (tab && sectionConfig[tab]) {
      setActiveSection(tab);
    }
    if (from) {
      setPreviousPath(from);
    }
    if (gmailConnected === 'true') {
      console.log('Gmail successfully connected!');
    }
  }, [searchParams]);

  // Guardar la ruta anterior
  useEffect(() => {
    const referrer = document.referrer;
    if (referrer && !referrer.includes('/settings')) {
      try {
        const url = new URL(referrer);
        if (url.pathname.startsWith('/dashboard')) {
          setPreviousPath(url.pathname);
        }
      } catch {
        // URL inválida, usar default
      }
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
            style={{
              padding: '3rem',
              textAlign: 'center',
              color: darkMode ? '#ccc' : '#555',
              background: darkMode ? '#282828' : '#f0f2f5',
              borderRadius: '16px',
              minHeight: '300px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center',
            }}>
            <h3 style={{ fontSize: '1.5rem', marginBottom: '1rem', color: darkMode ? '#f4f4f5' : '#111' }}>
              {t('settings.sectionNotFoundTitle') || 'Section not found'}
            </h3>
            <p style={{ color: darkMode ? '#aaa' : '#666' }}>
              {t('settings.sectionNotFoundDescription') || 'Please select a valid section from the settings menu.'}
            </p>
          </motion.div>
        );
    }
  };

  const handleGoBack = () => {
    router.push(previousPath);
  };

  const currentSection = sectionConfig[activeSection] || sectionConfig.general;

  return (
    <div style={{
      minHeight: '100vh',
      background: darkMode ? '#1A1A1A' : '#fcfbfc',
      padding: isMobile ? '1rem' : '2rem 3rem',
      borderRadius: '1rem',
      position: 'relative',
    }}>
      
      {/* Header con navegación */}
      <motion.header
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '1rem',
          marginBottom: '2rem',
          paddingBottom: '1.5rem',
          borderBottom: darkMode ? '1px solid #333' : '1px solid #e5e5e5',
        }}
      >
        {/* Botón Volver */}
        <motion.button
          onClick={handleGoBack}
          whileHover={{ x: -3 }}
          whileTap={{ scale: 0.95 }}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '42px',
            height: '42px',
            borderRadius: '12px',
            border: 'none',
            background: darkMode 
              ? 'rgba(255, 255, 255, 0.08)' 
              : 'rgba(0, 0, 0, 0.05)',
            color: darkMode ? '#ccc' : '#555',
            cursor: 'pointer',
            transition: 'all 0.2s ease',
            flexShrink: 0,
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = darkMode 
              ? 'rgba(255, 255, 255, 0.12)' 
              : 'rgba(0, 0, 0, 0.08)';
            e.currentTarget.style.color = darkMode ? '#fff' : '#333';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = darkMode 
              ? 'rgba(255, 255, 255, 0.08)' 
              : 'rgba(0, 0, 0, 0.05)';
            e.currentTarget.style.color = darkMode ? '#ccc' : '#555';
          }}
          aria-label="Go back"
        >
          <ChevronLeft size={20} />
        </motion.button>

        {/* Título de la sección con icono */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          flex: 1,
        }}>
          <motion.div
            key={activeSection}
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              background: darkMode 
                ? 'linear-gradient(135deg, rgba(167, 139, 250, 0.2), rgba(244, 114, 182, 0.2))' 
                : 'linear-gradient(135deg, rgba(107, 91, 149, 0.15), rgba(240, 98, 146, 0.15))',
              color: darkMode ? '#a78bfa' : '#6b5b95',
            }}
          >
            {currentSection.icon}
          </motion.div>
          
          <motion.h1
            key={`title-${activeSection}`}
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            style={{
              fontSize: isMobile ? '1.4rem' : '1.75rem',
              fontWeight: '700',
              color: darkMode ? '#f4f4f5' : '#111',
              margin: 0,
            }}
          >
            {t(currentSection.titleKey) || currentSection.title}
          </motion.h1>
        </div>

        {/* Indicador de sección (breadcrumb sutil) */}
        <div style={{
          display: isMobile ? 'none' : 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '6px 12px',
          borderRadius: '20px',
          background: darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)',
          fontSize: '0.8rem',
          color: darkMode ? '#888' : '#999',
        }}>
          <SettingsIcon size={14} />
          <span>Settings</span>
          <span style={{ opacity: 0.5 }}>/</span>
          <span style={{ color: darkMode ? '#ccc' : '#555' }}>
            {t(currentSection.titleKey) || currentSection.title}
          </span>
        </div>
      </motion.header>

      {/* Contenido de la sección */}
      <motion.main
        style={{
          background: darkMode ? '#242424' : '#ffffff',
          borderRadius: '20px',
          padding: isMobile ? '1.5rem' : '2.5rem',
          boxShadow: darkMode 
            ? '0 4px 20px rgba(0, 0, 0, 0.3)' 
            : '0 4px 20px rgba(0, 0, 0, 0.06)',
          minHeight: 'calc(100vh - 180px)',
          border: darkMode ? '1px solid #333' : '1px solid #f0f0f0',
        }}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={activeSection}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
          >
            {renderSection()}
          </motion.div>
        </AnimatePresence>
      </motion.main>
    </div>
  );
}