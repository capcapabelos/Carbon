'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Home, Brain, Settings, Plug, Moon, Sun, Rocket, Zap, Menu, X } from 'lucide-react'; 
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { UserButton, useUser } from '@clerk/nextjs'; // Eliminé useSession si no se usa para limpiar
import { useIsEmbedded } from '@/hooks/useIsEmbedded';

// ✅ IMPORTACIÓN DEL FAB MENU
import FabMenu from '@/components/dashboard/workflows/FabMenu'; 

// ✅ IMPORTACIONES NUEVAS PARA EL MODAL GLOBAL
import StepConfigModal from '@/components/dashboard/modals/StepConfigModal';
import { WorkflowModalProvider, useWorkflowModal } from '@/context/WorkflowModalContext';

// 🟢 IMPORTACIÓN DEL NUEVO PROVIDER DE DRAG & DROP
import { DragDropProvider } from '@/context/DragDropProvider';

import styles from '@/styles/DashboardLayout.module.css';

const navItems = [
  { icon: <Home size={20} />, path: '/dashboard', activeColor: '#007BFF', labelKey: 'dashboard.homeLink' },
  { icon: <Brain size={20} />, path: '/dashboard/ia', activeColor: '#FF6EC7', labelKey: 'dashboard.aiLink' },
  { icon: <Plug size={20} />, path: '/dashboard/integraciones', activeColor: '#FF8C00', labelKey: 'dashboard.integrationsLink' },
  { icon: <Rocket size={20} />, path: '/dashboard/protools', activeColor: (darkMode: boolean) => (darkMode ? '#FFD700' : '#B8860B'), labelKey: 'dashboard.protoolsLink' },
  { icon: <Zap size={20} />, path: '/dashboard/workflows', activeColor: (darkMode: boolean) => (darkMode ? '#F6E27F' : '#EAB308'), labelKey: 'dashboard.workflowsLink' },
];

// 1. EL WRAPPER AHORA INCLUYE EL PROVIDER DEL MODAL
export default function DashboardLayoutWrapper({ children }: { children: React.ReactNode }) {
  return (
    <WorkflowModalProvider>
      <DashboardLayout>{children}</DashboardLayout>
    </WorkflowModalProvider>
  );
}

function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { darkMode, toggleDarkMode } = useDarkMode();
  const { t } = useLanguage();
  const isEmbedded = useIsEmbedded();
  const { isLoaded: userLoaded, isSignedIn } = useUser();

  // HOOK DEL CONTEXTO PARA GESTIONAR EL MODAL DE EDICIÓN
  const { editingWorkflow, closeEditModal, saveCallback } = useWorkflowModal();

  const [activeColor, setActiveColor] = useState('gray');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  // --- ESTADOS PARA EL CHAT ---
  const [isChatOpen, setIsChatOpen] = useState(false); 
  const [chatMode, setChatMode] = useState<'floating' | 'sidebar'>('floating');
  
  // 🟢 1. ESTADO PARA ALOJAR EL WORKFLOW SOLTADO
  const [droppedWorkflow, setDroppedWorkflow] = useState<any | null>(null);

  // Configuración de dimensiones para la animación Apple
  const SIDEBAR_WIDTH = '450px'; 
  const APPLE_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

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
    // @ts-ignore
    if (current?.activeColor) setActiveColor(typeof current.activeColor === 'function' ? current.activeColor(darkMode) : current.activeColor);
    else setActiveColor('gray');
  }, [pathname, darkMode]);

  const toggleSidebar = () => setIsSidebarOpen(!isSidebarOpen);

  // 🟢 2. MANEJADOR DEL DROP (Se dispara al soltar la carta en CiroBar)
  const handleWorkflowDrop = (workflowData: any) => {
    console.log("📦 Workflow recibido en DashboardLayout:", workflowData);
    
    // Asegurar que el chat esté abierto para ver el resultado
    if (!isChatOpen) {
      setIsChatOpen(true);
    }
    // Guardamos la data en el estado del Layout
    setDroppedWorkflow(workflowData);
  };

  // 🟢 3. MANEJADOR DE EJECUCIÓN (Click botón verde Play)
  const handleExecuteDroppedWorkflow = (workflow: any) => {
    console.log("🚀 Ejecutando workflow droppeado:", workflow.title);
    // AQUÍ CONECTARÍAS CON TU LÓGICA DE EJECUCIÓN REAL O API
    // Por ahora, simulamos y limpiamos
    alert(`Ejecutando workflow: ${workflow.title}`);
    setDroppedWorkflow(null);
  };

  // 🟢 4. MANEJADOR DE LIMPIEZA (Click en la X)
  const handleClearDroppedWorkflow = () => {
    setDroppedWorkflow(null);
  };

  // Calculamos si debemos comprimir el layout
  const shouldSqueeze = isChatOpen && chatMode === 'sidebar' && !isMobile;

  return (
    // ENVOLVEMOS EL LAYOUT VISUAL CON EL PROVIDER DE DRAG & DROP
    <DragDropProvider onDropOnCiroBar={handleWorkflowDrop}>
      <div style={{ display: 'flex', minHeight: '100vh', overflowX: 'hidden', position: 'relative' }}>
        
        {/* Sidebar Principal (Izquierda) */}
        <aside
          style={{
            width: '80px',
            height: '100vh',
            position: 'fixed',
            top: 0,
            left: isMobile ? (isSidebarOpen ? '0' : '-80px') : '0',
            backgroundColor: darkMode ? '#1a1a1a' : '#fff',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '1.5rem 0',
            boxShadow: '2px 0 5px rgba(0, 0, 0, 0.03)',
            zIndex: 50,
            transition: 'left 0.3s ease, background 0.3s ease',
          }}
        >
           <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
             <div style={{ fontWeight: 900, fontSize: '2.5rem', marginBottom: '2rem', background: 'linear-gradient(135deg, #6b5b95, #f06292)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>S</div>
             <nav style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? '1rem' : '2rem', alignItems: 'center' }}>
               {navItems.map((item) => (
                  <Link key={item.path} href={item.path} className={styles.navItem} style={{ color: (item.path === '/dashboard' ? pathname === '/dashboard' : pathname.startsWith(item.path)) ? activeColor : (darkMode ? '#ccc' : '#888') }}>{item.icon}</Link>
               ))}
             </nav>
           </div>
           <div style={{ marginBottom: '4rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
              <button onClick={toggleDarkMode} style={{ background: 'none', border: 'none', cursor: 'pointer', color: darkMode ? '#f4f4f5' : '#333' }}>{darkMode ? <Sun size={20} /> : <Moon size={20} />}</button>
              <Link href="/dashboard/settings" style={{ color: darkMode ? '#ccc' : '#888' }}><Settings size={20} /></Link>
              {userLoaded && isSignedIn && <div style={{ marginTop: '1rem' }}><UserButton afterSignOutUrl="/sign-in" /></div>}
           </div>
        </aside>

        {/* Overlay Mobile */}
        {isMobile && isSidebarOpen && <div onClick={toggleSidebar} style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0, 0, 0, 0.5)', zIndex: 49 }} />}

        {/* Botón Mobile Toggle */}
        {isMobile && <button onClick={toggleSidebar} style={{ position: 'fixed', top: '1rem', left: '1rem', background: 'none', border: 'none', color: darkMode ? '#f4f4f5' : '#333', zIndex: 60 }}>{isSidebarOpen ? <X size={24} /> : <Menu size={24} />}</button>}

        {/* --- MAIN CONTENT --- */}
        <main
          style={{
            marginLeft: isMobile ? '0' : '80px',
            width: shouldSqueeze ? `calc(100% - 80px - ${SIDEBAR_WIDTH})` : (isMobile ? '100%' : 'calc(100% - 80px)'),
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
              width 0.5s ${APPLE_EASE},
              border-radius 0.3s ease,
              background 0.3s ease
            `,
          }}
        >
          {/* Background Gradient */}
          <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '220px', background: darkMode ? 'linear-gradient(to bottom, #000000, #222 70%, #121212 100%)' : 'linear-gradient(to bottom, #2C3E50, #E0E0E0 70%, #ffffff 100%)', opacity: 0.2, zIndex: 0, pointerEvents: 'none', borderRadius: 'inherit' }} />

          <div style={{ position: 'relative', zIndex: 1, width: '100%' }}>
            {children}
          </div>
        </main>

        {/* 🟢 5. PASAMOS LOS DATOS AL FAB MENU (EL PUENTE) */}
        <FabMenu 
          isChatOpen={isChatOpen}
          setIsChatOpen={setIsChatOpen}
          chatMode={chatMode}
          setChatMode={setChatMode}
          // Props del Workflow
          droppedWorkflow={droppedWorkflow}
          onExecuteWorkflow={handleExecuteDroppedWorkflow}
          onClearWorkflow={handleClearDroppedWorkflow}
        />

        {/* RENDERIZADO DEL MODAL GLOBAL DE EDICIÓN */}
        {editingWorkflow && saveCallback && (
          <div style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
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
    </DragDropProvider>
  );
}