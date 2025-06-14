'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Home, Brain, Settings, Plug, Moon, Sun, Rocket, BarChart } from 'lucide-react'; // Added Rocket, BarChart
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { UserButton } from '@clerk/nextjs';
import { useIsEmbedded } from '@/hooks/useIsEmbedded';

// Updated navItems with new icons and specific active colors for each
const navItems = [
  { icon: <Home size={20} />, path: '/dashboard', activeColor: '#007BFF', labelKey: 'dashboard.homeLink' }, // Blue
  { icon: <Brain size={20} />, path: '/dashboard/ia', activeColor: '#FF6EC7', labelKey: 'dashboard.aiLink' }, // Pink
  { icon: <Plug size={20} />, path: '/dashboard/integraciones', activeColor: '#FF8C00', labelKey: 'dashboard.integrationsLink' }, // Orange
  { icon: <Rocket size={20} />, path: '/dashboard/protools', activeColor: '#FFD700', labelKey: 'dashboard.protoolsLink' }, // Gold for ProTools
  { icon: <BarChart size={20} />, path: '/dashboard/analytics', activeColor: '#6A0DAD', labelKey: 'dashboard.analyticsLink' }, // Dark Purple for Analytics
];

const colorCycle = ['#1DA1F2', '#F6E27F', '#228B22', '#FF784F', '#9B59B6', '#FF6F61'];

export default function DashboardLayoutWrapper({ children }: { children: React.ReactNode }) {
  return <DashboardLayout>{children}</DashboardLayout>;
}

function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { darkMode, toggleDarkMode } = useDarkMode();
  const { t } = useLanguage();
  const isEmbedded = useIsEmbedded();

  const [activeColor, setActiveColor] = useState('gray'); // This state is from the original code, kept for consistency.
  const [sColor, setSColor] = useState(0); // This state is from the original code, but not directly used for the "S" color in the provided style.

  useEffect(() => {
    // This ensures the 'dark' class is applied or removed from the body based on darkMode state.
    if (darkMode) {
      document.body.classList.add('dark');
    } else {
      document.body.classList.remove('dark');
    }
  }, [darkMode]);

  useEffect(() => {
    // This interval changes the color of the 'S' logo periodically.
    const interval = setInterval(() => {
      setSColor((prev) => (prev + 1) % colorCycle.length);
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    // Updates the activeColor state based on the current pathname.
    // While the icon coloring directly uses isActive and item.activeColor,
    // this useEffect and state variable are part of the original component logic.
    const current = navItems.find((item) => {
      return item.path === '/dashboard'
        ? pathname === '/dashboard'
        : pathname.startsWith(item.path);
    });
    setActiveColor(current?.activeColor || 'gray');
  }, [pathname]);

  return (
    <div style={{ display: 'flex', minHeight: '100vh', overflowX: 'hidden' }}>
      {/* Sidebar */}
      <aside
        style={{
          width: '80px',
          height: '100vh',
          position: 'fixed',
          top: 0,
          left: 0,
          backgroundColor: darkMode ? '#1a1a1a' : '#fff',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between', // Keeps top and bottom sections separated
          padding: '1.5rem 0',
          boxShadow: '2px 0 5px rgba(0, 0, 0, 0.03)',
          zIndex: 50,
          transition: 'background 0.3s ease',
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
              marginBottom: '2rem', // Spacing below 'S'
              transition: 'all 0.5s ease-in-out',
            }}
          >
            S
          </div>

          {/* Navigation icons moved to the top, under 'S' */}
          <nav style={{ display: 'flex', flexDirection: 'column', gap: '2rem', alignItems: 'center' }}>
            {navItems.map((item) => {
              // Determine if the current path matches the item's path
              const isActive =
                item.path === '/dashboard'
                  ? pathname === '/dashboard'
                  : pathname.startsWith(item.path);

              // Calculate icon color based on active state and dark mode
              const iconColor = isActive
                ? item.activeColor // Use the specific activeColor defined for the item
                : darkMode
                ? '#ccc' // Light gray for inactive icons in dark mode
                : '#888'; // Dark gray for inactive icons in light mode

              return (
                <Link
                  key={item.path}
                  href={item.path}
                  style={{
                    color: iconColor,
                    transition: 'color 0.3s ease', // Smooth transition for color changes
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    width: '100%',
                    height: '40px',
                  }}
                  // Utilizando t() para traducir el título y la etiqueta de accesibilidad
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
            marginBottom: '4rem', // Spacing from the bottom of the sidebar
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '1rem', // Spacing between items in this section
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
              color: darkMode ? '#f4f4f5' : '#333', // Color changes based on dark mode
            }}
          >
            {darkMode ? <Sun size={20} /> : <Moon size={20} />}
          </button>

          {/* Settings Link with active color logic */}
          <Link
            href="/dashboard/settings"
            style={{
              color: pathname.startsWith('/dashboard/settings') // If current path starts with settings
                ? '#555' // Darker gray when active/on settings page
                : darkMode
                ? '#ccc' // Light gray for inactive in dark mode
                : '#888', // Dark gray for inactive in light mode
              transition: 'color 0.2s ease-in-out', // Smooth transition for color changes
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              width: '100%',
              height: '40px',
            }}
            // Utilizando t() para traducir el título y la etiqueta de accesibilidad
            title={t('dashboard.settingsLink')}
            aria-label={t('dashboard.settingsLink')}
          >
            <Settings size={20} />
          </Link>

          {/* User Button (Clerk) - only shown if not embedded */}
          {!isEmbedded && (
            <div style={{ marginTop: '1rem' }}>
              <UserButton afterSignOutUrl="/sign-in" />
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <main
        style={{
          marginLeft: '80px', // Offset for the sidebar width
          flex: 1,
          padding: '2rem',
          paddingBottom: '4rem',
          minHeight: '100vh',
          position: 'relative',
          overflow: 'hidden', // Crucial for border-radius to be visible
          backgroundColor: darkMode ? '#121212' : '#f1f3f5', // Background color based on dark mode
          color: darkMode ? '#f4f4f5' : '#111', // Text color based on dark mode
          borderTopLeftRadius: '1rem',
          borderTopRightRadius: '1rem',
          borderBottomLeftRadius: '1rem',
          borderBottomRightRadius: '1rem',
          transition: 'background 0.3s ease, color 0.3s ease, border-radius 0.3s ease', // Smooth transitions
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
            borderTopLeftRadius: '1rem',
            borderTopRightRadius: '1rem',
            borderBottomLeftRadius: '1rem', // Ensure consistent border-radius
            borderBottomRightRadius: '1rem', // Ensure consistent border-radius
            transition: 'background 0.3s ease, border-radius 0.3s ease', // Smooth transitions
          }}
        />

        {/* Content wrapper for max-width and centering */}
        <div
          style={{
            position: 'relative',
            zIndex: 1, // Ensure content is above the gradient background
            maxWidth: '1280px',
            margin: '0 auto', // Center the content
            width: '100%',
          }}
        >
          {children} {/* Render the children components here */}
        </div>
      </main>
    </div>
  );
}