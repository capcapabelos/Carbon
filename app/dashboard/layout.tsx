'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Home, Brain, Settings, Plug, Moon, Sun, Rocket, BarChart, Menu, X, ShoppingCart } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { UserButton, useUser, useSession } from '@clerk/nextjs';
import { useIsEmbedded } from '@/hooks/useIsEmbedded';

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
  {
    icon: <ShoppingCart size={20} />,
    path: '/dashboard/drop/home', // IMPORTANTE: Esta es la ruta a tu página principal de la tienda (ej: /dashboard/drop/home)
    //@ts-ignore
    activeColor: (darkMode) => (darkMode ? '#32CD32' : '#2E8B57'), // Verde luminoso para dark mode, verde oscuro para light mode
    labelKey: 'dashboard.shopLink'
  },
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
  const [isShopRoute, setIsShopRoute] = useState(false); // NUEVO: Estado para saber si estamos en una ruta de la tienda

  // Efecto para detectar si la pantalla es móvil
  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 767px)'); // Punto de quiebre para móvil

    const handleMediaQueryChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
      // Si deja de ser móvil y el sidebar principal no está oculto por ser ruta de tienda, ciérralo
      if (!event.matches && !isShopRoute) {
        setIsSidebarOpen(false);
      }
    };

    setIsMobile(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleMediaQueryChange);

    return () => {
      mediaQuery.removeEventListener('change', handleMediaQueryChange);
    };
  }, [isShopRoute]); // Añadir isShopRoute como dependencia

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

  // NUEVO EFECTO: Detectar si la ruta actual es una ruta de la sección 'drop' (tienda)
  useEffect(() => {
    // Esto será 'true' para cualquier ruta que comience con /dashboard/drop
    setIsShopRoute(pathname.startsWith('/dashboard/drop'));
  }, [pathname]);

  // Cierra el sidebar móvil si la ruta cambia, pero solo si no estamos en una ruta de tienda
  useEffect(() => {
    if (isMobile && !isShopRoute) {
      setIsSidebarOpen(false);
    }
  }, [pathname, isMobile, isShopRoute]);


  // Función para abrir/cerrar el sidebar móvil
  const toggleSidebar = () => {
    setIsSidebarOpen(!isSidebarOpen);
  };

  // Variable para determinar si el sidebar principal debe estar completamente oculto (en desktop)
  // o si su margen debe ser cero para permitir que el ShopLayout ocupe su lugar.
  const isMainSidebarHidden = !isMobile && isShopRoute;


  // --- CONSOLE.LOGS DE DEPURACIÓN CLAVE --- (manteniendo tus logs originales)
  useEffect(() => {
    console.log('--- Clerk Session/User State (DashboardLayout) ---');
    console.log('UserButton is always rendered (no isEmbedded condition)');
    console.log('Current Pathname:', pathname);
    console.log('useIsEmbedded hook result:', isEmbedded);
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
    console.log('Is Shop Route (Derived):', isShopRoute); // Nuevo log para depurar
    console.log('Is Main Sidebar Hidden (Derived):', isMainSidebarHidden); // Nuevo log para depurar
    console.log('--------------------------------------------------');
  }, [userLoaded, isSignedIn, user, sessionLoaded, session, pathname, isEmbedded, isShopRoute, isMainSidebarHidden]);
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
          // Lógica de ocultamiento del sidebar principal:
          // En móvil: se controla por isSidebarOpen.
          // En desktop: si es una ruta de tienda (isShopRoute), se oculta moviéndolo a -80px.
          left: isMobile
            ? (isSidebarOpen ? '0' : '-80px')
            : (isShopRoute ? '-80px' : '0'),
          backgroundColor: darkMode ? '#1a1a1a' : '#fff',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '1.5rem 0',
          boxShadow: '2px 0 5px rgba(0, 0, 0, 0.03)',
          zIndex: 50,
          transition: 'left 0.3s ease, background 0.3s ease', // Transición suave para el movimiento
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
            gap: isMobile ? '1rem' : '2rem', // Ajuste del gap para modo responsivo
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
                  style={{
                    color: iconColor,
                    transition: 'color 0.3s ease',
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    width: '100%',
                    height: '40px',
                    ':hover': {
                        color: hoverColor, // Color al pasar el ratón
                    }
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
              ':hover': {
                color: '#555',
              }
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

      {/* Overlay para el sidebar móvil (Solo se muestra si es móvil, el sidebar principal está abierto Y NO estamos en una ruta de tienda) */}
      {isMobile && isSidebarOpen && !isShopRoute && (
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

      {/* Botón de Hamburguesa para móvil (Solo se muestra si es móvil Y NO estamos en una ruta de tienda) */}
      {isMobile && !isShopRoute && (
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

      {/* Área de Contenido Principal (aquí se renderizarán los children, incluyendo el ShopLayout si aplica) */}
      <main
        style={{
          // Ajusta el margen izquierdo del main:
          // Si isMainSidebarHidden es true (estamos en ruta de tienda en desktop): margen 0.
          // Si es móvil: margen 0.
          // En cualquier otro caso (desktop y no ruta de tienda): margen 80px (ancho del sidebar principal).
          marginLeft: isMainSidebarHidden ? '0' : (isMobile ? '0' : '80px'),
          flex: 1,
          paddingTop: isMobile ? '1rem' : '2rem',
          paddingRight: isMobile ? '1rem' : '2rem',
          paddingLeft: isMobile ? '1rem' : '2rem',
          paddingBottom: '4rem',
          minHeight: '100vh',
          position: 'relative',
          overflow: 'hidden',
          backgroundColor: darkMode ? '#121212' : '#f1f3f5',
          color: darkMode ? '#f4f4f5' : '#111',
          // Los bordes redondeados del main content también se ajustan:
          // Si el sidebar móvil está abierto O el sidebar principal está oculto, no hay borde a la izquierda.
          borderTopLeftRadius: (isMobile && isSidebarOpen) || isMainSidebarHidden ? '0' : '1rem',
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
            // Los bordes redondeados del gradiente también se ajustan
            borderTopLeftRadius: (isMobile && isSidebarOpen) || isMainSidebarHidden ? '0' : '1rem',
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
            // Aquí puedes añadir maxWidth o margin: '0 auto' si el contenido interno no es 100% de ancho
          }}
        >
          {children} {/* Aquí se renderiza el contenido de la página o el ShopLayout anidado */}
        </div>
      </main>
    </div>
  );
}