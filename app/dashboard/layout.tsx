'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useState, useRef, useMemo } from 'react';
import { Home, Brain, Settings, Plug, Moon, Sun, Cylinder, Zap, Menu, X, Network } from 'lucide-react'; 
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { UserButton, useUser } from '@clerk/nextjs';
import { useIsEmbedded } from '@/hooks/useIsEmbedded';

// COMPONENTES
import FabMenu from '@/components/dashboard/workflows/FabMenu'; 
import StepConfigModal from '@/components/dashboard/modals/StepConfigModal';
import SettingsMenu from '@/components/dashboard/settings/SettingsMenu';

// CONTEXTOS
import { WorkflowModalProvider, useWorkflowModal } from '@/context/WorkflowModalContext';
import { WorkflowProvider, useWorkflow } from '@/context/WorkflowContext';

import styles from '@/styles/DashboardLayout.module.css';

// ============================================================================
// 🎨 APPLE-STYLE DESIGN SYSTEM
// ============================================================================

const APPLE_EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';
const APPLE_SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
const APPLE_SMOOTH = 'cubic-bezier(0.4, 0, 0.2, 1)';

const navItems = [
  { icon: Home, path: '/dashboard', activeColor: '#007AFF', label: 'Home' },
  { icon: Brain, path: '/dashboard/ia', activeColor: '#FF2D92', label: 'AI Studio' },
  { icon: Plug, path: '/dashboard/integraciones', activeColor: '#FF9500', label: 'Integrations' },
  { icon: Cylinder, path: '/dashboard/map', activeColor: '#06B6D4', label: 'Nerve Center' },
  { icon: Zap, path: '/dashboard/workflows', activeColor: '#30D158', label: 'Workflows' },
  { icon: Network, path: '/dashboard/canvas', activeColor: '#BF5AF2', label: 'Canvas' },
];

// ============================================================================
// 🎯 NAV ITEM COMPONENT - Con micro-interacciones premium
// ============================================================================

interface NavItemProps {
  item: typeof navItems[0];
  isActive: boolean;
  index: number;
  darkMode: boolean;
  onHover: (index: number | null) => void;
  isHovered: boolean;
}

function NavItem({ item, isActive, index, darkMode, onHover, isHovered }: NavItemProps) {
  const [isPressed, setIsPressed] = useState(false);
  const Icon = item.icon;

  return (
    <Link
      href={item.path}
      onMouseEnter={() => onHover(index)}
      onMouseLeave={() => onHover(null)}
      onMouseDown={() => setIsPressed(true)}
      onMouseUp={() => setIsPressed(false)}
      style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '48px',
        height: '48px',
        borderRadius: '14px',
        textDecoration: 'none',
        transform: isPressed ? 'scale(0.92)' : isHovered ? 'scale(1.08)' : 'scale(1)',
        transition: `transform 0.2s ${APPLE_SPRING}`,
        animation: `navItemEntrance 0.5s ${APPLE_EASE} ${index * 0.05}s both`,
      }}
    >
      {/* Glow effect on hover */}
      <div
        style={{
          position: 'absolute',
          inset: '-4px',
          borderRadius: '18px',
          background: isActive 
            ? `radial-gradient(circle, ${item.activeColor}40 0%, transparent 70%)`
            : isHovered 
              ? `radial-gradient(circle, ${item.activeColor}20 0%, transparent 70%)`
              : 'transparent',
          opacity: isActive || isHovered ? 1 : 0,
          transition: `opacity 0.3s ${APPLE_EASE}`,
          pointerEvents: 'none',
        }}
      />
      
      {/* Background pill */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: '14px',
          background: isActive 
            ? darkMode 
              ? `linear-gradient(135deg, ${item.activeColor}30, ${item.activeColor}15)`
              : `linear-gradient(135deg, ${item.activeColor}20, ${item.activeColor}10)`
            : isHovered
              ? darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'
              : 'transparent',
          backdropFilter: isActive ? 'blur(8px)' : 'none',
          border: isActive 
            ? `1px solid ${item.activeColor}40`
            : isHovered 
              ? `1px solid ${darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'}`
              : '1px solid transparent',
          transition: `all 0.3s ${APPLE_EASE}`,
        }}
      />

      {/* Icon */}
      <Icon
        size={22}
        style={{
          position: 'relative',
          zIndex: 1,
          color: isActive 
            ? item.activeColor 
            : isHovered 
              ? darkMode ? '#fff' : '#333'
              : darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.4)',
          filter: isActive ? `drop-shadow(0 0 8px ${item.activeColor}60)` : 'none',
          transition: `all 0.3s ${APPLE_EASE}`,
        }}
      />

      {/* Active indicator bar */}
      <div
        style={{
          position: 'absolute',
          left: '-12px',
          width: '4px',
          height: isActive ? '24px' : '0px',
          borderRadius: '0 4px 4px 0',
          background: `linear-gradient(180deg, ${item.activeColor}, ${item.activeColor}80)`,
          boxShadow: isActive ? `0 0 12px ${item.activeColor}80` : 'none',
          transition: `all 0.4s ${APPLE_SPRING}`,
        }}
      />

      {/* Tooltip */}
      <div
        style={{
          position: 'absolute',
          left: 'calc(100% + 16px)',
          padding: '8px 14px',
          background: darkMode 
            ? 'linear-gradient(135deg, rgba(60,60,60,0.95), rgba(40,40,40,0.95))'
            : 'linear-gradient(135deg, rgba(255,255,255,0.98), rgba(245,245,245,0.98))',
          backdropFilter: 'blur(20px) saturate(180%)',
          borderRadius: '10px',
          boxShadow: darkMode
            ? '0 4px 24px rgba(0,0,0,0.4), 0 0 0 1px rgba(255,255,255,0.1)'
            : '0 4px 24px rgba(0,0,0,0.12), 0 0 0 1px rgba(0,0,0,0.05)',
          opacity: isHovered ? 1 : 0,
          transform: isHovered ? 'translateX(0)' : 'translateX(-8px)',
          pointerEvents: 'none',
          whiteSpace: 'nowrap',
          fontSize: '13px',
          fontWeight: 500,
          letterSpacing: '-0.01em',
          color: darkMode ? '#fff' : '#1d1d1f',
          transition: `all 0.25s ${APPLE_EASE}`,
          zIndex: 1000,
        }}
      >
        {item.label}
        {/* Tooltip arrow */}
        <div
          style={{
            position: 'absolute',
            left: '-6px',
            top: '50%',
            transform: 'translateY(-50%) rotate(45deg)',
            width: '12px',
            height: '12px',
            background: darkMode ? 'rgba(50,50,50,0.95)' : 'rgba(255,255,255,0.98)',
            borderLeft: darkMode ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.05)',
            borderBottom: darkMode ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.05)',
          }}
        />
      </div>
    </Link>
  );
}

// ============================================================================
// 🎨 ICON BUTTON COMPONENT - Para Dark Mode y Settings
// ============================================================================

interface IconButtonProps {
  icon: React.ReactNode;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  isActive?: boolean;
  darkMode: boolean;
  rotation?: number;
  label: string;
  buttonRef?: React.RefObject<HTMLButtonElement | null>;
}

function IconButton({ icon, onClick, isActive, darkMode, rotation = 0, label, buttonRef }: IconButtonProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [isPressed, setIsPressed] = useState(false);

  return (
    <button
      ref={buttonRef}
      onClick={onClick}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onMouseDown={() => setIsPressed(true)}
      onMouseUp={() => setIsPressed(false)}
      aria-label={label}
      style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '40px',
        height: '40px',
        borderRadius: '12px',
        border: 'none',
        cursor: 'pointer',
        background: isHovered 
          ? darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)'
          : 'transparent',
        transform: isPressed ? 'scale(0.9)' : 'scale(1)',
        transition: `all 0.2s ${APPLE_SPRING}`,
      }}
    >
      <div
        style={{
          color: isActive 
            ? '#007AFF'
            : isHovered 
              ? darkMode ? '#fff' : '#1d1d1f'
              : darkMode ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.5)',
          transform: `rotate(${rotation}deg)`,
          transition: `transform 0.5s ${APPLE_SPRING}, color 0.2s ${APPLE_EASE}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {icon}
      </div>
    </button>
  );
}

// ============================================================================
// 🏠 MAIN LAYOUT WRAPPER
// ============================================================================

export default function DashboardLayoutWrapper({ children }: { children: React.ReactNode }) {
  return (
    <WorkflowProvider>
      <WorkflowModalProvider>
        <DashboardLayout>{children}</DashboardLayout>
      </WorkflowModalProvider>
    </WorkflowProvider>
  );
}

// ============================================================================
// 🎯 MAIN DASHBOARD LAYOUT
// ============================================================================

function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { darkMode, toggleDarkMode } = useDarkMode();
  const { t } = useLanguage();
  const isEmbedded = useIsEmbedded();
  const { isLoaded: userLoaded, isSignedIn } = useUser();

  // CONTEXTOS
  const { editingWorkflow, closeEditModal, saveCallback } = useWorkflowModal();
  const { droppedWorkflow, clearDroppedWorkflow } = useWorkflow();

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [hoveredNavIndex, setHoveredNavIndex] = useState<number | null>(null);

  // ESTADOS DEL CHAT
  const [isChatOpen, setIsChatOpen] = useState(false); 
  const [chatMode, setChatMode] = useState<'floating' | 'sidebar'>('floating');

  // Estados para el menú de Settings
  const [isSettingsMenuOpen, setIsSettingsMenuOpen] = useState(false);
  const [settingsMenuPosition, setSettingsMenuPosition] = useState({ x: 0, y: 0 });
  const [gearRotation, setGearRotation] = useState(0);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);

  const SIDEBAR_WIDTH = '450px'; 

  // ── Full-screen pages that escape the layout ──
  const isCanvasPage = pathname.startsWith('/dashboard/canvas');
  const isMapPage = pathname.startsWith('/dashboard/map');

  // Encontrar el índice activo para el indicador
  const activeIndex = useMemo(() => {
    return navItems.findIndex((item) => 
      item.path === '/dashboard' 
        ? pathname === '/dashboard' 
        : pathname.startsWith(item.path)
    );
  }, [pathname]);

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

  const toggleSidebar = () => setIsSidebarOpen(!isSidebarOpen);

  const handleSettingsClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setGearRotation(prev => prev + 180);
    if (settingsButtonRef.current) {
      const rect = settingsButtonRef.current.getBoundingClientRect();
      setSettingsMenuPosition({ x: rect.left, y: rect.top });
    }
    setIsSettingsMenuOpen(!isSettingsMenuOpen);
  };

  const handleCloseSettingsMenu = () => {
    setGearRotation(prev => prev + 180);
    setIsSettingsMenuOpen(false);
  };

  const shouldSqueeze = isChatOpen && chatMode === 'sidebar' && !isMobile;

  // ── Immersive pages: bypass layout entirely ──
  if (isCanvasPage || isMapPage) {
    return <>{children}</>;
  }

  return (
    <div style={{ display: 'flex', minHeight: '100vh', overflowX: 'hidden', position: 'relative' }}>
      
      {/* 🎨 KEYFRAMES INJECTION */}
      <style>{`
        @keyframes navItemEntrance {
          from {
            opacity: 0;
            transform: translateX(-12px);
          }
          to {
            opacity: 1;
            transform: translateX(0);
          }
        }
        
        @keyframes sidebarEntrance {
          from {
            opacity: 0;
            transform: translateX(-20px);
          }
          to {
            opacity: 1;
            transform: translateX(0);
          }
        }
      `}</style>

      {/* ============================================================ */}
      {/* 🍎 APPLE-STYLE GLASSMORPHIC SIDEBAR                         */}
      {/* ============================================================ */}
      <aside
        style={{
          width: '88px',
          height: '100vh',
          position: 'fixed',
          top: 0,
          left: isMobile ? (isSidebarOpen ? '0' : '-88px') : '0',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '20px 0',
          zIndex: 100,
          transition: `left 0.4s ${APPLE_EASE}, background 0.3s ${APPLE_EASE}`,
          animation: `sidebarEntrance 0.6s ${APPLE_EASE}`,
          
          // 🎨 GLASSMORPHISM MAGIC
          background: darkMode 
            ? 'linear-gradient(180deg, rgba(30,30,30,0.85) 0%, rgba(20,20,20,0.9) 100%)'
            : 'linear-gradient(180deg, rgba(255,255,255,0.9) 0%, rgba(248,248,250,0.95) 100%)',
          backdropFilter: 'blur(40px) saturate(180%)',
          WebkitBackdropFilter: 'blur(40px) saturate(180%)',
          
          // 🎨 MULTI-LAYER SHADOWS
          boxShadow: darkMode
            ? `
                2px 0 20px rgba(0,0,0,0.4),
                1px 0 0 rgba(255,255,255,0.05) inset,
                -1px 0 0 rgba(0,0,0,0.2)
              `
            : `
                2px 0 30px rgba(0,0,0,0.08),
                1px 0 0 rgba(255,255,255,0.8) inset,
                -1px 0 0 rgba(0,0,0,0.03)
              `,
          
          // 🎨 SUBTLE BORDER
          borderRight: darkMode 
            ? '1px solid rgba(255,255,255,0.08)'
            : '1px solid rgba(0,0,0,0.04)',
        }}
      >
        {/* ============================================ */}
        {/* 🔝 TOP SECTION - Logo + Navigation          */}
        {/* ============================================ */}
        <div style={{ 
          display: 'flex', 
          flexDirection: 'column', 
          alignItems: 'center', 
          width: '100%',
          gap: '8px',
        }}>
          
          {/* 🎨 LOGO CLEAN */}
          <div 
            style={{ 
              width: '52px', 
              height: '52px', 
              marginBottom: '24px',
              marginTop: '8px',
              display: 'flex', 
              alignItems: 'center', 
              justifyContent: 'center',
            }}
          >
            <img 
              src="/icons/chama.png" 
              alt="Logo" 
              style={{ 
                width: '100%', 
                height: '100%', 
                objectFit: 'contain',
              }} 
            />
          </div>

          {/* 🎨 DIVIDER SUTIL */}
          <div 
            style={{
              width: '40px',
              height: '1px',
              background: darkMode
                ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.15), transparent)'
                : 'linear-gradient(90deg, transparent, rgba(0,0,0,0.1), transparent)',
              marginBottom: '16px',
            }}
          />

          {/* 🎯 NAVIGATION ITEMS */}
          <nav style={{ 
            display: 'flex', 
            flexDirection: 'column', 
            gap: '6px', 
            alignItems: 'center',
            position: 'relative',
          }}>
            {navItems.map((item, index) => (
              <NavItem
                key={item.path}
                item={item}
                isActive={activeIndex === index}
                index={index}
                darkMode={darkMode}
                onHover={setHoveredNavIndex}
                isHovered={hoveredNavIndex === index}
              />
            ))}
          </nav>
        </div>

        {/* ============================================ */}
        {/* 🔽 BOTTOM SECTION - Actions + User          */}
        {/* ============================================ */}
        <div style={{ 
          display: 'flex', 
          flexDirection: 'column', 
          alignItems: 'center', 
          gap: '8px',
          marginBottom: '20px',
        }}>
          {/* 🎨 DIVIDER SUTIL */}
          <div 
            style={{
              width: '40px',
              height: '1px',
              background: darkMode
                ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.15), transparent)'
                : 'linear-gradient(90deg, transparent, rgba(0,0,0,0.1), transparent)',
              marginBottom: '8px',
            }}
          />

          {/* 🌓 DARK MODE TOGGLE */}
          <IconButton
            icon={darkMode ? <Sun size={20} /> : <Moon size={20} />}
            onClick={toggleDarkMode}
            darkMode={darkMode}
            label={darkMode ? 'Light Mode' : 'Dark Mode'}
          />
          
          {/* ⚙️ SETTINGS BUTTON */}
          <IconButton
            icon={<Settings size={20} />}
            onClick={handleSettingsClick}
            isActive={isSettingsMenuOpen}
            darkMode={darkMode}
            rotation={gearRotation}
            label="Settings"
            buttonRef={settingsButtonRef}
          />
          
          {/* 👤 USER AVATAR */}
          {userLoaded && isSignedIn && (
            <div 
              style={{ 
                marginTop: '12px',
                padding: '4px',
                borderRadius: '50%',
                background: darkMode
                  ? 'linear-gradient(135deg, rgba(255,255,255,0.1), rgba(255,255,255,0.05))'
                  : 'linear-gradient(135deg, rgba(0,0,0,0.05), rgba(0,0,0,0.02))',
                transition: `all 0.3s ${APPLE_EASE}`,
              }}
            >
              <UserButton afterSignOutUrl="/sign-in" />
            </div>
          )}
        </div>
      </aside>

      {/* 📱 MOBILE OVERLAY */}
      {isMobile && isSidebarOpen && (
        <div 
          onClick={toggleSidebar} 
          style={{ 
            position: 'fixed', 
            inset: 0, 
            backgroundColor: 'rgba(0, 0, 0, 0.5)', 
            backdropFilter: 'blur(4px)',
            zIndex: 99,
            transition: `opacity 0.3s ${APPLE_EASE}`,
          }} 
        />
      )}

      {/* 📱 MOBILE TOGGLE BUTTON */}
      {isMobile && (
        <button 
          onClick={toggleSidebar} 
          style={{ 
            position: 'fixed', 
            top: '16px', 
            left: '16px', 
            width: '44px',
            height: '44px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: darkMode 
              ? 'rgba(30,30,30,0.9)'
              : 'rgba(255,255,255,0.9)',
            backdropFilter: 'blur(20px)',
            border: darkMode 
              ? '1px solid rgba(255,255,255,0.1)'
              : '1px solid rgba(0,0,0,0.08)',
            borderRadius: '12px',
            color: darkMode ? '#f4f4f5' : '#1d1d1f',
            boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
            zIndex: 110,
            cursor: 'pointer',
            transition: `all 0.2s ${APPLE_SPRING}`,
          }}
        >
          {isSidebarOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      )}

      {/* ============================================================ */}
      {/* 📄 MAIN CONTENT AREA                                        */}
      {/* ============================================================ */}
      <main
        style={{
          marginLeft: isMobile ? '0' : '88px',
          width: shouldSqueeze 
            ? `calc(100% - 88px - ${SIDEBAR_WIDTH})` 
            : (isMobile ? '100%' : 'calc(100% - 88px)'),
          marginRight: shouldSqueeze ? SIDEBAR_WIDTH : '0', 
          flex: 'none', 
          paddingTop: isMobile ? '1rem' : '2rem',
          paddingRight: isMobile ? '1rem' : '2rem',
          paddingLeft: isMobile ? '1rem' : '2rem',
          paddingBottom: '2rem',
          minHeight: '100vh',
          position: 'relative',
          backgroundColor: darkMode ? '#0d0d0d' : '#f5f5f7',
          color: darkMode ? '#f5f5f7' : '#1d1d1f',
          transition: `
            margin-right 0.5s ${APPLE_EASE},
            margin-left 0.3s ${APPLE_EASE},
            width 0.5s ${APPLE_EASE},
            background 0.3s ${APPLE_EASE}
          `,
        }}
      >
        <div style={{ position: 'relative', zIndex: 1, width: '100%' }}>
          {children}
        </div>
      </main>

      {/* FAB MENU */}
      <FabMenu 
        isChatOpen={isChatOpen}
        setIsChatOpen={setIsChatOpen}
        chatMode={chatMode}
        setChatMode={setChatMode}
      />

      {/* SETTINGS MENU */}
      <SettingsMenu
        isOpen={isSettingsMenuOpen}
        anchorPosition={settingsMenuPosition}
        onClose={handleCloseSettingsMenu}
      />

      {/* MODAL DE EDICIÓN */}
      {editingWorkflow && saveCallback && (
        <div 
          style={{ 
            position: 'fixed', 
            inset: 0, 
            zIndex: 9999, 
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'center', 
            backgroundColor: 'rgba(0,0,0,0.5)', 
            backdropFilter: 'blur(8px)',
          }}
        >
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