'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { ShoppingBag, CreditCard, Box, ArrowLeft } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

// Importa el CSS Module
import styles from '@/styles/ShopLayout.module.css'; // Asegúrate de que la ruta sea correcta

const shopNavItems = [
  { icon: <ShoppingBag size={20} />, path: '/dashboard/drop/home', labelKey: 'shop.productsLink' },
  { icon: <CreditCard size={20} />, path: '/dashboard/drop/checkout', labelKey: 'shop.checkoutLink' },
  { icon: <Box size={20} />, path: '/dashboard/drop/orders', labelKey: 'shop.ordersLink' },
];

export default function ShopLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  return (
    <div style={{ display: 'flex', width: '100%' }}>
      {/* Sidebar Específico de la Tienda */}
      <aside
        style={{
          width: '200px',
          minHeight: 'calc(100vh - 4rem)',
          backgroundColor: darkMode ? '#2a2a2a' : '#f0f0f0',
          display: 'flex',
          flexDirection: 'column',
          padding: '1.5rem',
          boxShadow: '2px 0 5px rgba(0, 0, 0, 0.05)',
          zIndex: 40,
          color: darkMode ? '#f4f4f5' : '#111',
          borderRadius: '1rem',
          marginRight: '1.5rem',
        }}
      >
        {/* Botón discreto para volver al Dashboard Principal */}
        <div style={{ marginBottom: '2rem' }}>
          <Link
            href="/dashboard"
            // Aplica la clase CSS Module y variables CSS en línea para colores dinámicos
            className={styles.backToDashboardLink}
            style={{
              '--back-link-color-default': darkMode ? '#f4f4f5' : '#555',
              '--back-link-color-hover': darkMode ? '#fff' : '#000',
              '--back-link-bg-hover': darkMode ? '#3a3a3a' : '#e0e0e0',
            } as React.CSSProperties} // Cast para TypeScript
            title={t('shop.backToDashboard') || 'Volver al Dashboard'}
            aria-label={t('shop.backToDashboard') || 'Volver al Dashboard'}
          >
            <ArrowLeft size={16} /> {t('shop.backToDashboard') || 'Volver'}
          </Link>
        </div>

        <nav style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <h3 style={{ color: darkMode ? '#ccc' : '#555', marginBottom: '1rem' }}>{t('shop.sidebarTitle') || 'Tienda'}</h3>
          {shopNavItems.map((item) => {
            const isActive = pathname === item.path;
            const linkColor = isActive ? (darkMode ? '#32CD32' : '#2E8B57') : (darkMode ? '#ccc' : '#888');
            const hoverColor = darkMode ? '#32CD32' : '#2E8B57';
            const bgColorActive = darkMode ? '#3a3a3a' : '#e0e0e0';

            return (
              <Link
                key={item.path}
                href={item.path}
                // Aplica la clase CSS Module y variables CSS en línea
                className={styles.navItem}
                style={{
                  '--nav-item-color-default': linkColor,
                  '--nav-item-bg-default': isActive ? bgColorActive : 'transparent',
                  '--nav-item-bg-hover': bgColorActive, // El mismo color que el activo para el hover
                  '--nav-item-color-hover': hoverColor,
                } as React.CSSProperties} // Cast para TypeScript
                title={t(item.labelKey)}
                aria-label={t(item.labelKey)}
              >
                {item.icon}
                <span>{t(item.labelKey)}</span>
              </Link>
            );
          })}
        </nav>
      </aside>

      {/* Área de Contenido para las páginas de la Tienda (el 'children' del ShopLayout) */}
      <div
        style={{
          flex: 1,
        }}
      >
        {children}
      </div>
    </div>
  );
}