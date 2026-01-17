'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Home, Brain, Settings, Plug, Moon, Sun, Rocket, Zap, Menu, X } from 'lucide-react'; 
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { UserButton, useUser } from '@clerk/nextjs';
import { useIsEmbedded } from '@/hooks/useIsEmbedded';

// COMPONENTES
import FabMenu from '@/components/dashboard/workflows/FabMenu'; 
import StepConfigModal from '@/components/dashboard/modals/StepConfigModal';

// CONTEXTOS
import { WorkflowModalProvider, useWorkflowModal } from '@/context/WorkflowModalContext';
import { WorkflowProvider, useWorkflow } from '@/context/WorkflowContext';

import styles from '@/styles/DashboardLayout.module.css';

const navItems = [
  { icon: <Home size={20} />, path: '/dashboard', activeColor: '#007BFF', labelKey: 'dashboard.homeLink' },
  { icon: <Brain size={20} />, path: '/dashboard/ia', activeColor: '#FF6EC7', labelKey: 'dashboard.aiLink' },
  { icon: <Plug size={20} />, path: '/dashboard/integraciones', activeColor: '#FF8C00', labelKey: 'dashboard.integrationsLink' },
  { icon: <Rocket size={20} />, path: '/dashboard/protools', activeColor: (darkMode: boolean) => (darkMode ? '#FFD700' : '#B8860B'), labelKey: 'dashboard.protoolsLink' },
  { icon: <Zap size={20} />, path: '/dashboard/workflows', activeColor: (darkMode: boolean) => (darkMode ? '#F6E27F' : '#EAB308'), labelKey: 'dashboard.workflowsLink' },
];

export default function DashboardLayoutWrapper({ children }: { children: React.ReactNode }) {
  return (
    <WorkflowProvider>
      <WorkflowModalProvider>
        <DashboardLayout>{children}</DashboardLayout>
      </WorkflowModalProvider>
    </WorkflowProvider>
  );
}

function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { darkMode, toggleDarkMode } = useDarkMode();
  const { t } = useLanguage();
  const isEmbedded = useIsEmbedded();
  const { isLoaded: userLoaded, isSignedIn } = useUser();

  // CONTEXTOS
  const { editingWorkflow, closeEditModal, saveCallback } = useWorkflowModal();
  const { droppedWorkflow, clearDroppedWorkflow } = useWorkflow();

  const [activeColor, setActiveColor] = useState('gray');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  // ESTADOS DEL CHAT
  const [isChatOpen, setIsChatOpen] = useState(false); 
  const [chatMode, setChatMode] = useState<'floating' | 'sidebar'>('floating');
  
  // 👇 NUEVO: Estado para detectar si Canvas está activo
  const [isCanvasMode, setIsCanvasMode] = useState(false);

  const SIDEBAR_WIDTH = '450px'; 
  const APPLE_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

  useEffect(() => {
    if (droppedWorkflow && !isChatOpen) {
      setIsChatOpen(true);
    }
  }, [droppedWorkflow]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 767px)');
    const handleMediaQueryChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
      if (!event.matches) setIsSidebarOpen(false);
    };
    setIsMobile(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleMediaQueryChange);
    return () => mediaQuery.removeEventListener('change', handleMediaQueryChange);
  }, []);

  useEffect(() => {
    if (darkMode) document.body.classList.add('dark');
    else document.body.classList.remove('dark');
  }, [darkMode]);

  useEffect(() => {
    const current = navItems.find((item) => item.path === '/dashboard' ? pathname === '/dashboard' : pathname.startsWith(item.path));
    if (current?.activeColor) {
      setActiveColor(typeof current.activeColor === 'function' ? current.activeColor(darkMode) : current.activeColor);
    } else {
      setActiveColor('gray');
    }
  }, [pathname, darkMode]);

  const toggleSidebar = () => setIsSidebarOpen(!isSidebarOpen);

  const handleExecuteDroppedWorkflow = (workflow: any) => {
    console.log("🚀 Ejecutando workflow desde Layout:", workflow.title || workflow.name);
    clearDroppedWorkflow();
  };

  const shouldSqueeze = isChatOpen && chatMode === 'sidebar' && !isMobile;

  return (
    <div style={{ display: 'flex', minHeight: '100vh', overflowX: 'hidden', position: 'relative' }}>
      
      {/* Sidebar Principal - 👇 Se oculta cuando Canvas está activo */}
      <aside
        style={{
          width: '80px',
          height: '100vh',
          position: 'fixed',
          top: 0,
          left: isCanvasMode ? '-80px' : (isMobile ? (isSidebarOpen ? '0' : '-80px') : '0'),
          backgroundColor: darkMode ? '#1a1a1a' : '#fff',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '1.5rem 0',
          boxShadow: '2px 0 5px rgba(0, 0, 0, 0.03)',
          zIndex: 100,
          transition: 'left 0.3s ease, background 0.3s ease',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
          <div style={{ fontWeight: 900, fontSize: '2.5rem', marginBottom: '2rem', background: 'linear-gradient(135deg, #6b5b95, #f06292)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>S</div>
          <nav style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? '1rem' : '2rem', alignItems: 'center' }}>
            {navItems.map((item) => (
              <Link 
                key={item.path} 
                href={item.path} 
                className={styles.navItem} 
                style={{ color: (item.path === '/dashboard' ? pathname === '/dashboard' : pathname.startsWith(item.path)) ? activeColor : (darkMode ? '#ccc' : '#888') }}
              >
                {item.icon}
              </Link>
            ))}
          </nav>
        </div>
        <div style={{ marginBottom: '4rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
          <button onClick={toggleDarkMode} style={{ background: 'none', border: 'none', cursor: 'pointer', color: darkMode ? '#f4f4f5' : '#333' }}>
            {darkMode ? <Sun size={20} /> : <Moon size={20} />}
          </button>
          <Link href="/dashboard/settings" style={{ color: darkMode ? '#ccc' : '#888' }}><Settings size={20} /></Link>
          {userLoaded && isSignedIn && <div style={{ marginTop: '1rem' }}><UserButton afterSignOutUrl="/sign-in" /></div>}
        </div>
      </aside>

      {/* Overlay Mobile */}
      {isMobile && isSidebarOpen && <div onClick={toggleSidebar} style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0, 0, 0, 0.5)', zIndex: 99 }} />}

      {/* Botón Mobile Toggle - 👇 Se oculta cuando Canvas está activo */}
      {isMobile && !isCanvasMode && (
        <button onClick={toggleSidebar} style={{ position: 'fixed', top: '1rem', left: '1rem', background: 'none', border: 'none', color: darkMode ? '#f4f4f5' : '#333', zIndex: 110 }}>
          {isSidebarOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      )}

      {/* --- CONTENIDO PRINCIPAL - 👇 Se ajusta cuando Canvas está activo --- */}
      <main
        style={{
          marginLeft: isCanvasMode ? '0' : (isMobile ? '0' : '80px'),
          width: shouldSqueeze ? `calc(100% - 80px - ${SIDEBAR_WIDTH})` : (isMobile ? '100%' : (isCanvasMode ? '100%' : 'calc(100% - 80px)')),
          marginRight: shouldSqueeze ? SIDEBAR_WIDTH : '0', 
          flex: 'none', 
          paddingTop: isMobile ? '1rem' : '2rem',
          paddingRight: isMobile ? '1rem' : '2rem',
          paddingLeft: isMobile ? '1rem' : '2rem',
          paddingBottom: '2rem',
          minHeight: '100vh',
          position: 'relative',
          backgroundColor: darkMode ? '#121212' : '#f1f3f5',
          color: darkMode ? '#f4f4f5' : '#111',
          borderTopRightRadius: shouldSqueeze ? '0' : '1rem',
          borderBottomRightRadius: shouldSqueeze ? '0' : '1rem',
          borderTopLeftRadius: isMobile && isSidebarOpen ? '0' : '1rem',
          borderBottomLeftRadius: '1rem',
          boxShadow: shouldSqueeze 
            ? (darkMode ? 'inset -1px 0 0 rgba(255,255,255,0.1)' : 'inset -1px 0 0 rgba(0,0,0,0.05)') 
            : 'none',
          transition: `
            margin-right 0.5s ${APPLE_EASE},
            margin-left 0.3s ease,
            width 0.5s ${APPLE_EASE},
            border-radius 0.3s ease,
            background 0.3s ease
          `,
        }}
      >
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '220px', background: darkMode ? 'linear-gradient(to bottom, #000000, #222 70%, #121212 100%)' : 'linear-gradient(to bottom, #2C3E50, #E0E0E0 70%, #ffffff 100%)', opacity: 0.2, zIndex: 0, pointerEvents: 'none', borderRadius: 'inherit' }} />

        <div style={{ position: 'relative', zIndex: 1, width: '100%' }}>
          {children}
        </div>
      </main>

      {/* FAB MENU - 👇 Recibe y controla el estado de Canvas */}
      <FabMenu 
        isChatOpen={isChatOpen}
        setIsChatOpen={setIsChatOpen}
        chatMode={chatMode}
        setChatMode={setChatMode}
        isCanvasMode={isCanvasMode}
        setIsCanvasMode={setIsCanvasMode}
      />

      {/* MODAL GLOBAL DE EDICIÓN DE STEPS */}
      {editingWorkflow && saveCallback && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(4px)' }}>
            <StepConfigModal 
                steps={editingWorkflow.steps} 
                onSave={async (steps) => {
                    await saveCallback(steps);
                    closeEditModal();
                }}
                onClose={closeEditModal}
            />
        </div>
      )}
    </div>
  );
}