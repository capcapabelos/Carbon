'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Home, Brain, Settings, Plug, Moon, Sun, Rocket, BarChart, Menu, X } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { UserButton, useUser, useSession } from '@clerk/nextjs'; // <-- Asegúrate de que useUser y useSession estén importados
import { useIsEmbedded } from '@/hooks/useIsEmbedded';

const navItems = [
  { icon: <Home size={20} />, path: '/dashboard', activeColor: '#007BFF', labelKey: 'dashboard.homeLink' },
  { icon: <Brain size={20} />, path: '/dashboard/ia', activeColor: '#FF6EC7', labelKey: 'dashboard.aiLink' },
  { icon: <Plug size={20} />, path: '/dashboard/integraciones', activeColor: '#FF8C00', labelKey: 'dashboard.integrationsLink' },
  {
    icon: <Rocket size={20} />,
    path: '/dashboard/protools',
    //@ts-ignore
    activeColor: (darkMode) => (darkMode ? '#FFD700' : '#B8860B'), // Dorado más oscuro para lightmode
    labelKey: 'dashboard.protoolsLink'
  },
  {
    icon: <BarChart size={20} />,
    path: '/dashboard/analytics',
    //@ts-ignore
    activeColor: (darkMode) => (darkMode ? '#9370DB' : '#6A0DAD'), // Morado más luminoso para darkmode
    labelKey: 'dashboard.analyticsLink'
  },
];

const colorCycle = ['#1DA1F2', '#F6E27F', '#228B22', '#FF784F', '#9B59B6', '#FF6F61'];

export default function DashboardLayoutWrapper({ children }: { children: React.ReactNode }) {
  return <DashboardLayout>{children}</DashboardLayout>;
}

function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { darkMode, toggleDarkMode } = useDarkMode();
  const { t } = useLanguage();
  const isEmbedded = useIsEmbedded(); // Se mantiene por si se usa en otras partes del layout

  const { isLoaded: userLoaded, isSignedIn, user } = useUser(); // <-- Estado de usuario de Clerk
  const { isLoaded: sessionLoaded, session } = useSession(); // <-- Estado de sesión de Clerk

  const [activeColor, setActiveColor] = useState('gray');
  const [sColor, setSColor] = useState(0);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 767px)');

    const handleMediaQueryChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
      if (!event.matches) {
        setIsSidebarOpen(false);
      }
    };

    setIsMobile(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleMediaQueryChange);

    return () => {
      mediaQuery.removeEventListener('change', handleMediaQueryChange);
    };
  }, []);

  useEffect(() => {
    if (darkMode) {
      document.body.classList.add('dark');
    } else {
      document.body.classList.remove('dark');
    }
  }, [darkMode]);

  useEffect(() => {
    const interval = setInterval(() => {
      setSColor((prev) => (prev + 1) % colorCycle.length);
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const current = navItems.find((item) => {
      return item.path === '/dashboard'
        ? pathname === '/dashboard'
        : pathname.startsWith(item.path);
    });
    // Dynamically set activeColor based on darkMode if it's a function
    if (current?.activeColor) {
      setActiveColor(typeof current.activeColor === 'function' ? current.activeColor(darkMode) : current.activeColor);
    } else {
      setActiveColor('gray');
    }
  }, [pathname, darkMode]); // Added darkMode to dependency array

  useEffect(() => {
    if (isMobile) {
      setIsSidebarOpen(false);
    }
  }, [pathname, isMobile]);

  const toggleSidebar = () => {
    setIsSidebarOpen(!isSidebarOpen);
  };

  // --- CONSOLE.LOGS DE DEPURACIÓN CLAVE ---
  useEffect(() => {
    console.log('--- Clerk Session/User State (DashboardLayout) ---');
    console.log('UserButton is always rendered (no isEmbedded condition)');
    console.log('Current Pathname:', pathname);
    console.log('useIsEmbedded hook result:', isEmbedded); // Muestra el valor del hook isEmbedded
    console.log('userLoaded (Clerk):', userLoaded);
    console.log('isSignedIn (Clerk):', isSignedIn);
    if (isSignedIn && user) {
      console.log('Clerk User ID:', user.id);
      console.log('Clerk User Email:', user.primaryEmailAddress?.emailAddress);
      console.log('Clerk User Auth Methods:', user.externalAccounts.map(ea => ea.provider) || 'None');
    } else if (userLoaded && !isSignedIn) {
      console.log('User is loaded but NOT signed in.');
    } else {
      console.log('User is NOT loaded yet (Clerk is still initializing).');
    }
    console.log('sessionLoaded (Clerk):', sessionLoaded);
    if (sessionLoaded && session) {
      console.log('Clerk Session ID:', session.id);
      console.log('Clerk Session Status:', session.status);
    } else {
      console.log('Clerk Session is NOT loaded yet.');
    }
    console.log('--------------------------------------------------');
  }, [userLoaded, isSignedIn, user, sessionLoaded, session, pathname, isEmbedded]); // Asegúrate de incluir todas las dependencias
  // --- FIN CONSOLE.LOGS DE DEPURACIÓN CLAVE ---


  return (
    <div style={{ display: 'flex', minHeight: '100vh', overflowX: 'hidden' }}>
      {/* Sidebar */}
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
        {/* Top section: S logo and Navigation Icons */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
          {/* S Logo */}
          <div
            style={{
              fontWeight: 900,
              fontSize: '2.5rem',
              fontFamily: 'Segoe UI, Inter, sans-serif',
              background: 'linear-gradient(135deg, #6b5b95, #f06292)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              textShadow: '0 1px 3px rgba(0,0,0,0.2)',
              marginBottom: '2rem',
              transition: 'all 0.5s ease-in-out',
            }}
          >
            S
          </div>

          {/* Navigation icons moved to the top, under 'S' */}
          <nav style={{ display: 'flex', flexDirection: 'column', gap: '2rem', alignItems: 'center' }}>
            {navItems.map((item) => {
              const isActive =
                item.path === '/dashboard'
                  ? pathname === '/dashboard'
                  : pathname.startsWith(item.path);

              // Determine icon color based on isActive and darkMode, handling function type for activeColor
              let iconColor;
              if (isActive) {
                iconColor = typeof item.activeColor === 'function' ? item.activeColor(darkMode) : item.activeColor;
              } else {
                iconColor = darkMode ? '#ccc' : '#888';
              }

              return (
                <Link
                  key={item.path}
                  href={item.path}
                  style={{
                    color: iconColor,
                    transition: 'color 0.3s ease',
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    width: '100%',
                    height: '40px',
                  }}
                  title={t(item.labelKey)}
                  aria-label={t(item.labelKey)}
                >
                  {item.icon}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Bottom section: Dark mode toggle, Settings, UserButton */}
        <div
          style={{
            marginBottom: '4rem',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '1rem',
          }}
        >
          {/* Dark Mode Toggle Button */}
          <button
            onClick={toggleDarkMode}
            aria-label="Toggle dark mode"
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: darkMode ? '#f4f4f5' : '#333',
            }}
          >
            {darkMode ? <Sun size={20} /> : <Moon size={20} />}
          </button>

          {/* Settings Link with active color logic */}
          <Link
            href="/dashboard/settings"
            style={{
              color: pathname.startsWith('/dashboard/settings')
                ? '#555'
                : darkMode
                  ? '#ccc'
                  : '#888',
              transition: 'color 0.2s ease-in-out',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              width: '100%',
              height: '40px',
            }}
            title={t('dashboard.settingsLink')}
            aria-label={t('dashboard.settingsLink')}
          >
            <Settings size={20} />
          </Link>

          {/* User Button (Clerk) - AHORA SIEMPRE SE MUESTRA SI LA SESIÓN ESTÁ CARGADA E INICIADA */}
          {userLoaded ? ( // Solo renderiza si Clerk ha cargado el estado del usuario
            isSignedIn ? ( // Y si el usuario está logueado
              <div style={{ marginTop: '1rem' }}>
                <UserButton afterSignOutUrl="/sign-in" />
              </div>
            ) : (
              // Este es un placeholder opcional para depuración si no está logueado
              <div style={{ marginTop: '1rem', color: darkMode ? '#f4f4f5' : '#333', fontSize: '0.8rem', textAlign: 'center' }}>
                {/* <p>No logueado</p> */}
              </div>
            )
          ) : (
            // Este es un placeholder opcional mientras Clerk carga el usuario
            <div style={{ marginTop: '1rem', color: darkMode ? '#f4f4f5' : '#333', fontSize: '0.8rem', textAlign: 'center' }}>
              {/* <p>Cargando sesión...</p> */}
            </div>
          )}
        </div>
      </aside>

      {/* Overlay for mobile sidebar */}
      {isMobile && isSidebarOpen && (
        <div
          onClick={toggleSidebar}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.5)',
            zIndex: 49,
          }}
        />
      )}

      {/* Hamburger menu for mobile */}
      {isMobile && (
        <button
          onClick={toggleSidebar}
          style={{
            position: 'fixed',
            top: '1rem',
            left: '1rem',
            background: 'none',
            border: 'none',
            color: darkMode ? '#f4f4f5' : '#333',
            zIndex: 60,
          }}
          aria-label={isSidebarOpen ? "Close sidebar" : "Open sidebar"}
        >
          {isSidebarOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      )}

      {/* Main Content Area */}
      <main
        style={{
          marginLeft: isMobile ? '0' : '80px',
          flex: 1,
          // Replaced 'padding' with explicit properties
          paddingTop: isMobile ? '1rem' : '2rem',
          paddingRight: isMobile ? '1rem' : '2rem',
          paddingLeft: isMobile ? '1rem' : '2rem',
          paddingBottom: '4rem', // This remains consistent
          minHeight: '100vh',
          position: 'relative',
          overflow: 'hidden',
          backgroundColor: darkMode ? '#121212' : '#f1f3f5',
          color: darkMode ? '#f4f4f5' : '#111',
          borderTopLeftRadius: isMobile && isSidebarOpen ? '0' : '1rem',
          borderTopRightRadius: '1rem',
          borderBottomLeftRadius: '1rem',
          borderBottomRightRadius: '1rem',
          transition: 'margin-left 0.3s ease, background 0.3s ease, color 0.3s ease, border-radius 0.3s ease',
        }}
      >
        {/* Decorative background gradient for main content */}
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: '220px',
            background: darkMode
              ? 'linear-gradient(to bottom, #000000, #222 70%, #121212 100%)'
              : 'linear-gradient(to bottom, #2C3E50, #E0E0E0 70%, #ffffff 100%)',
            opacity: 0.2,
            zIndex: 0,
            pointerEvents: 'none',
            borderTopLeftRadius: isMobile && isSidebarOpen ? '0' : '1rem',
            borderTopRightRadius: '1rem',
            borderBottomLeftRadius: '1rem',
            borderBottomRightRadius: '1rem',
            transition: 'background 0.3s ease, border-radius 0.3s ease',
          }}
        />

        {/* Content wrapper for max-width and centering */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            maxWidth: '1280px',
            margin: '0 auto',
            width: '100%',
          }}
        >
          {children} {/* Render the children components here */}
        </div>
      </main>
    </div>
  );
}