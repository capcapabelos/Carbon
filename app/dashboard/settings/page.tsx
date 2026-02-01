'use client';

import { useState, useEffect, Suspense } from 'react'; // 1. Agregado Suspense
import { useRouter, useSearchParams } from 'next/navigation';
import {
  User, LifeBuoy, Bell, Shield, HardDrive, Plug, Brain, Settings as SettingsIcon, 
  ChevronLeft
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

// --- Imports de Componentes (Mantener igual) ---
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

// 2. Nuevo sub-componente que contiene la lógica que usa useSearchParams
function SettingsContent() {
  const [activeSection, setActiveSection] = useState('general');
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();
  const router = useRouter();
  const searchParams = useSearchParams(); // El hook problemático ahora está "protegido"
  const windowWidth = useWindowWidth();

  const [previousPath, setPreviousPath] = useState('/dashboard');
  const isMobile = windowWidth < 768;

  useEffect(() => {
    const tab = searchParams.get('tab');
    const from = searchParams.get('from');
    if (tab && sectionConfig[tab]) setActiveSection(tab);
    if (from) setPreviousPath(from);
  }, [searchParams]);

  useEffect(() => {
    const referrer = document.referrer;
    if (referrer && !referrer.includes('/settings')) {
      try {
        const url = new URL(referrer);
        if (url.pathname.startsWith('/dashboard')) setPreviousPath(url.pathname);
      } catch {}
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
      default: return null; // Lógica simplificada para brevedad
    }
  };

  const currentSection = sectionConfig[activeSection] || sectionConfig.general;

  return (
    <div style={{
      minHeight: '100vh',
      background: darkMode ? '#1A1A1A' : '#fcfbfc',
      padding: isMobile ? '1rem' : '2rem 3rem',
      position: 'relative',
    }}>
      <motion.header 
        initial={{ opacity: 0, y: -20 }} 
        animate={{ opacity: 1, y: 0 }}
        style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '2rem' }}
      >
        <motion.button 
          onClick={() => router.push(previousPath)}
          style={{ background: darkMode ? '#333' : '#eee', border: 'none', borderRadius: '12px', padding: '10px' }}
        >
          <ChevronLeft size={20} />
        </motion.button>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1 }}>
          <div style={{ padding: '10px', borderRadius: '12px', background: 'rgba(167, 139, 250, 0.1)' }}>
            {currentSection.icon}
          </div>
          <h1 style={{ fontSize: isMobile ? '1.4rem' : '1.75rem', fontWeight: '700' }}>
            {t(currentSection.titleKey) || currentSection.title}
          </h1>
        </div>
      </motion.header>

      <motion.main 
        style={{ 
          background: darkMode ? '#242424' : '#fff', 
          borderRadius: '20px', 
          padding: isMobile ? '1.5rem' : '2.5rem',
          boxShadow: '0 4px 20px rgba(0,0,0,0.1)'
        }}
      >
        <AnimatePresence mode="wait">
          <motion.div 
            key={activeSection} 
            initial={{ opacity: 0 }} 
            animate={{ opacity: 1 }} 
            exit={{ opacity: 0 }}
          >
            {renderSection()}
          </motion.div>
        </AnimatePresence>
      </motion.main>
    </div>
  );
}

// 3. Exportación principal envuelta en Suspense
export default function SettingsPage() {
  return (
    <Suspense fallback={
      <div style={{ display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center' }}>
        <span>Cargando configuración...</span>
      </div>
    }>
      <SettingsContent />
    </Suspense>
  );
}