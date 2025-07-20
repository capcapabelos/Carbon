// components/dashboard/modals/ShopifyProductModal.tsx
import React from 'react';
import { useDarkMode } from '@/context/DarkModeContext'; // Importa el hook de Dark Mode
import { useLanguage } from '@/context/LanguageContext';   // Importa el hook de Language

// Interfaz para los detalles del producto tal como los devuelve tu API interna
interface ActionDetails {
  product_id: string;
  product_name: string;
  product_price: number;
  product_description: string;
  product_url?: string; // URL para ver el producto en Shopify
  // Puedes añadir más campos si tu API los devuelve (ej: stock, imagen_url)
}

// Interfaz para los argumentos iniciales que el LLM usó para la herramienta
interface InitialArgs {
  name: string;
  price: number;
  description: string;
  image_base64?: string;
}

interface ShopifyProductModalProps {
  isOpen: boolean;
  onClose: () => void; // Función para cerrar el modal
  actionDetails: ActionDetails; // Detalles del producto ya creado
  initialArgs?: InitialArgs; // Argumentos que el LLM usó para crear el producto (opcional, para contexto)
}

export default function ShopifyProductModal({
  isOpen,
  onClose,
  actionDetails,
  initialArgs,
}: ShopifyProductModalProps) {
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // Definir colores y estilos basados en el tema (como en MaraPage.tsx)
  const modalBg = darkMode ? '#2d3748' : '#fff';
  const textColor = darkMode ? '#e2e8f0' : '#2d3748';
  const lightTextColor = darkMode ? '#a0aec0' : '#555';
  const borderColor = darkMode ? '#4a5568' : '#eee';
  const primaryButtonBg = 'linear-gradient(135deg, #00BFFF, #00CED1)'; // Mara gradient
  const primaryButtonHoverBg = 'linear-gradient(135deg, #00A3D9, #00AFB2)';
  const sectionBg = darkMode ? '#1a202c' : '#f8f8f8';
  const sectionBorder = darkMode ? '#4a5568' : '#eee';

  // Función para asegurar que product_price es un número antes de usar toFixed
  const formatPrice = (price?: number | string) => {
    if (typeof price === 'string') {
        price = parseFloat(price);
    }
    return price !== undefined && !isNaN(price) ? price.toFixed(2) : 'N/A';
  };

  return (
    // ⭐ ESTE ES EL DIV EXTERNO QUE HACE QUE SEA UN MODAL FLOTANTE ⭐
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.7)', // Fondo semi-transparente oscuro
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 1000, // Asegura que esté por encima de la aplicación principal
      padding: '1rem', // Padding para móviles
    }}>
      <div style={{
        backgroundColor: modalBg, // ⭐ Usar variable de tema ⭐
        padding: '2rem',
        borderRadius: '1rem',
        boxShadow: '0 8px 30px rgba(0,0,0,0.3)',
        maxWidth: '550px', // Ancho máximo
        width: '100%',    // Asegura que ocupe el 100% hasta el maxWidth
        display: 'flex',
        flexDirection: 'column',
        gap: '1.25rem', // Espaciado entre elementos
        color: textColor, // ⭐ Usar variable de tema ⭐
        fontFamily: `'Inter', 'Segoe UI', sans-serif`,
        animation: 'scaleIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards', // Animación de entrada
      }}>
        {/* Estilos para la animación de entrada */}
        <style>{`
          @keyframes scaleIn {
            from { transform: scale(0.9); opacity: 0; }
            to { transform: scale(1); opacity: 1; }
          }
        `}</style>

        <h2 style={{ fontSize: '1.8rem', fontWeight: '800', marginBottom: '0.5rem', color: textColor }}>
          🛍️ {t('shopifyModal.title')} {/* ⭐ Usar traducción ⭐ */}
        </h2>
        
        <p style={{ fontSize: '1rem', lineHeight: '1.5', color: lightTextColor }}>
          {t('shopifyModal.description')} {/* ⭐ Usar traducción ⭐ */}
        </p>
        
        <div style={{
          backgroundColor: sectionBg, // ⭐ Usar variable de tema ⭐
          padding: '1.2rem',
          borderRadius: '0.75rem',
          border: `1px solid ${sectionBorder}`, // ⭐ Usar variable de tema ⭐
          fontSize: '0.95rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.7rem',
        }}>
          <p><strong>{t('shopifyModal.productNameLabel')}:</strong> {actionDetails.product_name || 'N/A'}</p>
          <p><strong>{t('shopifyModal.productPriceLabel')}:</strong> ${formatPrice(actionDetails.product_price)}</p> {/* ⭐ Usar formatPrice ⭐ */}
          <p><strong>{t('shopifyModal.productDescriptionLabel')}:</strong> {actionDetails.product_description?.substring(0, 150)}{((actionDetails.product_description?.length || 0) > 150 ? '...' : '') || 'N/A'}</p>
          {actionDetails.product_url && (
            <p style={{ marginTop: '0.5rem' }}>
              <strong>{t('shopifyModal.viewOnShopifyLabel')}:</strong> {' '}
              <a 
                href={actionDetails.product_url} 
                target="_blank" 
                rel="noopener noreferrer" 
                style={{ color: '#007bff', textDecoration: 'none', fontWeight: '600' }}
                onMouseEnter={e => e.currentTarget.style.textDecoration = 'underline'}
                onMouseLeave={e => e.currentTarget.style.textDecoration = 'none'}
              >
                {t('shopifyModal.openLink')} {/* ⭐ Usar traducción ⭐ */}
              </a>
            </p>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '1.5rem' }}>
          <button
            onClick={onClose}
            style={{
              padding: '0.75rem 1.5rem', borderRadius: '0.5rem', border: 'none',
              background: primaryButtonBg, // ⭐ Usar variable de tema ⭐
              color: '#fff', fontWeight: 'bold', cursor: 'pointer',
              boxShadow: '0 4px 10px rgba(0,0,0,0.15)',
              transition: 'all 0.2s ease',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = primaryButtonHoverBg; e.currentTarget.style.transform = 'translateY(-1px)'; }}
            onMouseLeave={e => { e.currentTarget.style.background = primaryButtonBg; e.currentTarget.style.transform = 'translateY(0)'; }}
          >
            {t('shopifyModal.confirmButton')} {/* ⭐ Usar traducción ⭐ */}
          </button>
        </div>
      </div>
    </div>
  );
}