// components/dashboard/ShopLayout.tsx (el layout de la tienda)
'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { ShoppingBag, CreditCard, Box, ArrowLeft } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

const shopNavItems = [
  { icon: <ShoppingBag size={20} />, path: '/dashboard/drop/home', labelKey: 'shop.productsLink' }, // AJUSTA ESTAS RUTAS
  { icon: <CreditCard size={20} />, path: '/dashboard/drop/checkout', labelKey: 'shop.checkoutLink' }, // Y ESTAS
  { icon: <Box size={20} />, path: '/dashboard/drop/orders', labelKey: 'shop.ordersLink' }, // Y ESTAS
];

export default function ShopLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  return (
    // ESTE ES EL CONTENEDOR FLEXIBLE DENTRO DEL MAIN DEL DASHBOARDLAYOUT
    <div style={{ display: 'flex', width: '100%' }}>
      {/* Sidebar Específico de la Tienda */}
      <aside
        style={{
          width: '200px',
          minHeight: 'calc(100vh - 4rem)', // Ajusta la altura para que no se salga del padding del main del DashboardLayout
          backgroundColor: darkMode ? '#2a2a2a' : '#f0f0f0',
          display: 'flex',
          flexDirection: 'column',
          padding: '1.5rem',
          boxShadow: '2px 0 5px rgba(0, 0, 0, 0.05)',
          zIndex: 40,
          color: darkMode ? '#f4f4f5' : '#111',
          borderRadius: '1rem',
          marginRight: '1.5rem', // Espacio entre el sidebar de la tienda y su contenido
        }}
      >
        {/* Botón discreto para volver al Dashboard Principal */}
        <div style={{ marginBottom: '2rem' }}>
          <Link
            href="/dashboard" // Esta debe ser la ruta a tu página principal del dashboard
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              textDecoration: 'none',
              color: darkMode ? '#f4f4f5' : '#555',
              fontSize: '0.9rem',
              padding: '0.5rem 0',
              borderRadius: '5px',
              transition: 'color 0.2s ease, background-color 0.2s ease',
              ':hover': {
                color: darkMode ? '#fff' : '#000',
                backgroundColor: darkMode ? '#3a3a3a' : '#e0e0e0',
              }
            }}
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

            return (
              <Link
                key={item.path}
                href={item.path}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  textDecoration: 'none',
                  color: linkColor,
                  backgroundColor: isActive ? (darkMode ? '#3a3a3a' : '#e0e0e0') : 'transparent',
                  transition: 'background-color 0.2s ease, color 0.2s ease',
                  ':hover': {
                    backgroundColor: darkMode ? '#3a3a3a' : '#e0e0e0',
                    color: hoverColor,
                  }
                }}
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
          flex: 1, // Esto hace que el contenido de la tienda ocupe el resto del espacio
        }}
      >
        {children}
      </div>
    </div>
  );
}