'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
// ¡CORRECCIÓN AQUÍ!: Importa useEffect desde 'react'
import { useEffect } from 'react';
// Importa los iconos específicos para la tienda y la nueva sección
import { Box, ArrowLeft, LineChart, Search, Folder, Settings } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

// Importa el CSS Module desde la ubicación en 'styles'
import styles from '@/styles/ShopLayout.module.css'; // Ruta ajustada

// Definición de los elementos de navegación del sidebar de la tienda
const shopNavItems = [
  // Productos: Ahora con icono de Caja
  { icon: <Box size={20} />, path: '/dashboard/drop/home', labelKey: 'Database' },
  // Checkout: Ahora con icono de Gráfico de Líneas (crecimiento)
  { icon: <LineChart size={20} />, path: '/dashboard/drop/tracker', labelKey: 'Tracker' },
  // Pedidos: Ahora con icono de Lupa (buscar pedidos)
  { icon: <Search size={20} />, path: '/dashboard/drop/radar', labelKey: 'Radar' },
  // Nueva sección: Portfolio con icono de Carpeta
  { icon: <Folder size={20} />, path: '/dashboard/drop/portfolio', labelKey: 'Portfolio' },
];

export default function ShopLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { darkMode } = useDarkMode(); // No necesitamos toggleDarkMode aquí

  // Aseguramos que el body tenga el atributo data-theme para las variables CSS globales
  // Esto es crucial para que las variables de tu globals.css funcionen aquí.
  // Si ya lo gestionas una vez en app/layout.tsx, puedes quitar este useEffect duplicado.
  // Pero si no estás seguro, tenerlo aquí asegura que funcione para este layout.
  useEffect(() => {
    document.body.setAttribute('data-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const { t } = useLanguage();

  return (
    <div style={{ display: 'flex', width: '100%' }}>
      {/* Sidebar Específico de la Tienda */}
      <aside className={styles.sidebar}>
        {/* Botón discreto para volver al Dashboard Principal */}
        <div style={{ marginBottom: '2rem' }}>
          <Link
            href="/dashboard"
            className={styles.backToDashboardLink}
            title={t('shop.backToDashboard') || 'Volver al Dashboard'}
            aria-label={t('shop.backToDashboard') || 'Volver al Dashboard'}
          >
            <ArrowLeft size={16} /> {/* Solo el icono de flecha */}
          </Link>
        </div>

        <nav style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {/* Eliminado: el título shop.sidebarTitle */}
          {shopNavItems.map((item) => {
            // Determina si el ítem de navegación está activo
            // Usamos startsWith para que sub-rutas (ej: /drop/home/details) también marquen 'home' como activa.
            const isActive = pathname.startsWith(item.path);

            return (
              <Link
                key={item.path}
                href={item.path}
                // Aplica la clase base y la clase de activo condicionalmente
                className={`${styles.navItem} ${isActive ? styles.navItemActive : ''}`}
                title={t(item.labelKey)}
                aria-label={t(item.labelKey)}
              >
                {item.icon}
                <span>{t(item.labelKey)}</span> {/* El texto del título ahora es parte del Link */}
              </Link>
            );
          })}
        </nav>

        {/* Sección de Ajustes en la parte inferior del Sidebar, bien integrada */}
        <div className={styles.bottomSection}>
          <Link
            href="/dashboard/drop/settings" // Ruta sugerida para ajustes específicos de la tienda
            className={styles.settingsLink}
            title={t('shop.settingsLink') || 'Ajustes de Tienda'}
            aria-label={t('shop.settingsLink') || 'Ajustes de Tienda'}
          >
            <Settings size={20} /> {/* Solo el icono de engranaje */}
          </Link>
        </div>
      </aside>

      {/* Área de Contenido para las páginas de la Tienda */}
      <div
        style={{
          flex: 1, // Hace que esta sección ocupe el espacio restante horizontalmente
        }}
      >
        {children}
      </div>
    </div>
  );
}