'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Home, Brain, Settings, Plug, Moon, Sun, Rocket, BarChart, Menu, X } from 'lucide-react'; // Eliminado: ShoppingCart
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { UserButton, useUser, useSession } from '@clerk/nextjs';
import { useIsEmbedded } from '@/hooks/useIsEmbedded';

// Importa el CSS Module
import styles from '@/styles/DashboardLayout.module.css'; // Asegúrate de que la ruta sea correcta

// Definición de los elementos de navegación del sidebar principal
const navItems = [
  { icon: <Home size={20} />, path: '/dashboard', activeColor: '#007BFF', labelKey: 'dashboard.homeLink' },
  { icon: <Brain size={20} />, path: '/dashboard/ia', activeColor: '#FF6EC7', labelKey: 'dashboard.aiLink' },
  { icon: <Plug size={20} />, path: '/dashboard/integraciones', activeColor: '#FF8C00', labelKey: 'dashboard.integrationsLink' },
  {
    icon: <Rocket size={20} />,
    path: '/dashboard/protools',
    //@ts-ignore
    activeColor: (darkMode) => (darkMode ? '#FFD700' : '#B8860B'), // Dorado para dark mode, más oscuro para light mode
    labelKey: 'dashboard.protoolsLink'
  },
  {
    icon: <BarChart size={20} />,
    path: '/dashboard/analytics',
    //@ts-ignore
    activeColor: (darkMode) => (darkMode ? '#9370DB' : '#6A0DAD'), // Morado más luminoso para dark mode, más oscuro para light mode
    labelKey: 'dashboard.analyticsLink'
  },
  // ELIMINADO: La entrada de navegación de la tienda (ShoppingCart /dashboard/drop/home)
];

// Colores para el ciclo del logo 'S'
const colorCycle = ['#1DA1F2', '#F6E27F', '#228B22', '#FF784F', '#9B59B6', '#FF6F61'];

// Wrapper para el DashboardLayout, este es el que usarías en app/dashboard/layout.tsx
export default function DashboardLayoutWrapper({ children }: { children: React.ReactNode }) {
  return <DashboardLayout>{children}</DashboardLayout>;
}

// Componente principal del DashboardLayout
function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { darkMode, toggleDarkMode } = useDarkMode();
  const { t } = useLanguage();
  const isEmbedded = useIsEmbedded();

  const { isLoaded: userLoaded, isSignedIn, user } = useUser();
  const { isLoaded: sessionLoaded, session } = useSession();

  const [activeColor, setActiveColor] = useState('gray');
  const [sColor, setSColor] = useState(0);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false); // Estado para el sidebar en móvil
  const [isMobile, setIsMobile] = useState(false); // Estado para detectar si es dispositivo móvil
  // ELIMINADO: const [isShopRoute, setIsShopRoute] = useState(false); // Estado para saber si estamos en una ruta de la tienda

  // Efecto para detectar si la pantalla es móvil
  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 767px)'); // Punto de quiebre para móvil

    const handleMediaQueryChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
      if (!event.matches) { // Simplificado: ya no depende de isShopRoute
        setIsSidebarOpen(false);
      }
    };

    setIsMobile(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleMediaQueryChange);

    return () => {
      mediaQuery.removeEventListener('change', handleMediaQueryChange);
    };
  }, []); // Simplificado: Dependencia [isShopRoute] eliminada

  // Efecto para aplicar/quitar la clase 'dark' al body
  useEffect(() => {
    if (darkMode) {
      document.body.classList.add('dark');
    } else {
      document.body.classList.remove('dark');
    }
  }, [darkMode]);

  // Efecto para ciclar los colores del logo 'S'
  useEffect(() => {
    const interval = setInterval(() => {
      setSColor((prev) => (prev + 1) % colorCycle.length);
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  // Efecto para establecer el color del icono activo basado en la ruta y el modo oscuro
  useEffect(() => {
    const current = navItems.find((item) => {
      return item.path === '/dashboard'
        ? pathname === '/dashboard'
        : pathname.startsWith(item.path);
    });

    if (current?.activeColor) {
      setActiveColor(typeof current.activeColor === 'function' ? current.activeColor(darkMode) : current.activeColor);
    } else {
      setActiveColor('gray');
    }
  }, [pathname, darkMode]);

  // ELIMINADO: Efecto para detectar la ruta de la tienda (isShopRoute)

  // Cierra el sidebar móvil si la ruta cambia
  useEffect(() => {
    if (isMobile) {
      setIsSidebarOpen(false);
    }
  }, [pathname, isMobile]); // Simplificado: ya no depende de isShopRoute

  const toggleSidebar = () => {
    setIsSidebarOpen(!isSidebarOpen);
  };

  // Simplificado: Ya no hay ruta de tienda que oculte el sidebar principal
  const isMainSidebarHidden = false;


  // --- CONSOLE.LOGS DE DEPURACIÓN CLAVE ---
  useEffect(() => {
    console.log('--- Clerk Session/User State (DashboardLayout) ---');
    console.log('Current Pathname:', pathname);
    console.log('Is Main Sidebar Hidden (Derived):', isMainSidebarHidden);
    // ... (otros console.logs)
  }, [userLoaded, isSignedIn, user, sessionLoaded, session, pathname, isEmbedded, isMainSidebarHidden]);
  // --- FIN CONSOLE.LOGS DE DEPURACIÓN CLAVE ---


  return (
    <div style={{ display: 'flex', minHeight: '100vh', overflowX: 'hidden' }}>
      {/* Sidebar Principal */}
      <aside
        style={{
          width: '80px',
          height: '100vh',
          position: 'fixed',
          top: 0,
          left: isMobile
            ? (isSidebarOpen ? '0' : '-80px')
            : '0', // Simplificado: ya no oculta el sidebar en desktop por ruta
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
        {/* Sección superior: Logo 'S' e Iconos de Navegación */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
          {/* Logo 'S' */}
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

          {/* Iconos de Navegación */}
          <nav style={{
            display: 'flex',
            flexDirection: 'column',
            gap: isMobile ? '1rem' : '2rem',
            alignItems: 'center'
          }}>
            {navItems.map((item) => {
              const isActive =
                item.path === '/dashboard'
                  ? pathname === '/dashboard'
                  : pathname.startsWith(item.path);

              let iconColor;
              if (isActive) {
                iconColor = typeof item.activeColor === 'function' ? item.activeColor(darkMode) : item.activeColor;
              } else {
                iconColor = darkMode ? '#ccc' : '#888';
              }

              const hoverColor = typeof item.activeColor === 'function' ? item.activeColor(darkMode) : item.activeColor;


              return (
                <Link
                  key={item.path}
                  href={item.path}
                  // Aplica la clase CSS Module y variables CSS en línea
                  className={styles.navItem}
                  style={{
                    color: iconColor, // Color base del icono (activo o inactivo)
                    '--nav-item-color-default': iconColor, // Para el CSS Module
                    '--nav-item-color-hover': hoverColor, // Para el CSS Module en hover
                  } as React.CSSProperties} // Cast para silenciar el error de TypeScript si es necesario
                  title={t(item.labelKey)}
                  aria-label={t(item.labelKey)}
                >
                  {item.icon}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Sección inferior: Toggle Dark Mode, Configuración, UserButton */}
        <div
          style={{
            marginBottom: '4rem',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '1rem',
          }}
        >
          {/* Botón para alternar Dark Mode */}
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

          {/* Enlace a Configuración */}
          <Link
            href="/dashboard/settings"
            // Aplica la clase CSS Module para settings
            className={styles.settingsLink}
            style={{
              color: pathname.startsWith('/dashboard/settings')
                ? '#555'
                : darkMode
                  ? '#ccc'
                  : '#888',
            }}
            title={t('dashboard.settingsLink')}
            aria-label={t('dashboard.settingsLink')}
          >
            <Settings size={20} />
          </Link>

          {/* User Button de Clerk */}
          {userLoaded ? (
            isSignedIn ? (
              <div style={{ marginTop: '1rem' }}>
                <UserButton afterSignOutUrl="/sign-in" />
              </div>
            ) : (
              <div style={{ marginTop: '1rem', color: darkMode ? '#f4f4f5' : '#333', fontSize: '0.8rem', textAlign: 'center' }}>
                {/* <p>No logueado</p> */}
              </div>
            )
          ) : (
            <div style={{ marginTop: '1rem', color: darkMode ? '#f4f4f5' : '#333', fontSize: '0.8rem', textAlign: 'center' }}>
              {/* <p>Cargando sesión...</p> */}
            </div>
          )}
        </div>
      </aside>

      {/* Overlay para el sidebar móvil (Solo se muestra si es móvil y el sidebar principal está abierto) */}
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

      {/* Botón de Hamburguesa para móvil (Solo se muestra si es móvil) */}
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

      {/* Área de Contenido Principal (aquí se renderizarán los children) */}
      <main
        style={{
          marginLeft: isMobile ? '0' : '80px', // Simplificado: ya no depende de isMainSidebarHidden
          flex: 1,
          paddingTop: isMobile ? '1rem' : '2rem',
          paddingRight: isMobile ? '1rem' : '2rem',
          paddingLeft: isMobile ? '1rem' : '2rem',
          paddingBottom: '2rem',
          minHeight: '100vh',
          position: 'relative',
          overflow: 'hidden',
          backgroundColor: darkMode ? '#121212' : '#f1f3f5',
          color: darkMode ? '#f4f4f5' : '#111',
          borderTopLeftRadius: isMobile && isSidebarOpen ? '0' : '1rem', // Simplificado
          borderTopRightRadius: '1rem',
          borderBottomLeftRadius: '1rem',
          borderBottomRightRadius: '1rem',
          transition: 'margin-left 0.3s ease, background 0.3s ease, color 0.3s ease, border-radius 0.3s ease',
        }}
      >
        {/* Gradiente decorativo de fondo para el contenido principal */}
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
            borderTopLeftRadius: isMobile && isSidebarOpen ? '0' : '1rem', // Simplificado
            borderTopRightRadius: '1rem',
            borderBottomLeftRadius: '1rem',
            borderBottomRightRadius: '1rem',
            transition: 'background 0.3s ease, border-radius 0.3s ease',
          }}
        />

        {/* Contenedor del contenido, para manejar el ancho máximo y el centrado */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            width: '100%',
          }}
        >
          {children}
        </div>
      </main>
    </div>
  );
}