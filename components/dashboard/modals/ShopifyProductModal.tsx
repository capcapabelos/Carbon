// components/dashboard/modals/ShopifyProductModal.tsx
import React, { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

interface ActionDetails {
  product_id?: string;
  product_title?: string;
  admin_url?: string; // URL al producto en el panel de administración de Shopify
  // Puede que tu API devuelva más detalles de confirmación
}

interface InitialArgs {
  name: string;
  price: number;
  description?: string;
  image_base64?: string; // Solo si se subió una imagen con el producto
}

// ⭐ MODIFICADO: Nuevas props para onConfirm y onCancel ⭐
interface ShopifyProductModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void; // Para confirmar con datos modificados
  onCancel: () => void; // Para cancelar la acción
  actionDetails: ActionDetails; // Detalles del producto creado
  initialArgs?: InitialArgs; // Argumentos que el LLM usó para crear el producto
}

export default function ShopifyProductModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: ShopifyProductModalProps) {
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // ⭐ NUEVO ESTADO: Para los campos editables del modal ⭐
  const [editedName, setEditedName] = useState(initialArgs?.name || '');
  const [editedPrice, setEditedPrice] = useState(initialArgs?.price?.toString() || '');
  const [editedDescription, setEditedDescription] = useState(initialArgs?.description || '');

  // ⭐ NUEVO: Sincronizar estado local con initialArgs cuando cambian ⭐
  useEffect(() => {
    if (initialArgs) {
      setEditedName(initialArgs.name || '');
      setEditedPrice(initialArgs.price?.toString() || '');
      setEditedDescription(initialArgs.description || '');
    }
  }, [initialArgs]);

  // ⭐ NUEVO: Función para manejar la confirmación con datos modificados ⭐
  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      name: editedName,
      price: parseFloat(editedPrice), // Convertir a número
      description: editedDescription,
      image_base64: initialArgs?.image_base64, // Mantener imagen base64 original
    };
    onConfirm(modifiedArgs);
  };

  // Estilos (se mantienen o adaptan ligeramente)
  const modalBg = darkMode ? '#2d3748' : '#fff';
  const textColor = darkMode ? '#e2e8f0' : '#2d3748';
  const lightTextColor = darkMode ? '#a0aec0' : '#555';
  const sectionBg = darkMode ? '#1a202c' : '#f8f8f8';
  const sectionBorder = darkMode ? '#4a5568' : '#eee';
  const primaryButtonBg = 'linear-gradient(135deg, #FF5722, #FF9800)'; // Sofía's gradient
  const primaryButtonHoverBg = 'linear-gradient(135deg, #EA580C, #F57C00)';
  const inputBg = darkMode ? '#3a475a' : '#f0f0f0';
  const inputBorder = darkMode ? '#4a5568' : '#ccc';

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000, padding: '1rem',
    }}>
      <div style={{
        backgroundColor: modalBg, padding: '2rem', borderRadius: '1rem', boxShadow: '0 8px 30px rgba(0,0,0,0.3)',
        maxWidth: '550px', width: '100%', display: 'flex', flexDirection: 'column', gap: '1.25rem',
        color: textColor, fontFamily: `'Inter', 'Segoe UI', sans-serif`, animation: 'scaleIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards',
      }}>
        <style>{`@keyframes scaleIn { from { transform: scale(0.9); opacity: 0; } to { transform: scale(1); opacity: 1; } }`}</style>

        <h2 style={{ fontSize: '1.8rem', fontWeight: '800', marginBottom: '0.5rem', color: textColor }}>
          🛍️ {t('shopifyProductModal.title')}
        </h2>

        <p style={{ fontSize: '1rem', lineHeight: '1.5', color: lightTextColor }}>
          {t('shopifyProductModal.description')}
        </p>

        <div style={{
          backgroundColor: sectionBg, padding: '1.2rem', borderRadius: '0.75rem', border: `1px solid ${sectionBorder}`,
          fontSize: '0.95rem', display: 'flex', flexDirection: 'column', gap: '0.7rem',
        }}>
          {/* ⭐ CAMPOS EDITABLES ⭐ */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('shopifyProductModal.nameLabel')}:</strong>
            <input type="text" value={editedName} onChange={(e) => setEditedName(e.target.value)}
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('shopifyProductModal.priceLabel')}:</strong>
            <input type="number" step="0.01" value={editedPrice} onChange={(e) => setEditedPrice(e.target.value)}
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('shopifyProductModal.descriptionLabel')}:</strong>
            <textarea value={editedDescription} onChange={(e) => setEditedDescription(e.target.value)} rows={5}
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor, resize: 'vertical' }} />
          </label>
          {/* Aquí podrías añadir una previsualización de la imagen si initialArgs.image_base64 existe */}
          {/* {initialArgs?.image_base64 && <img src={initialArgs.image_base64} alt="Product Preview" style={{ maxWidth: '100px', maxHeight: '100px', objectFit: 'contain', marginTop: '0.5rem' }} />} */}
          
          <p style={{ marginTop: '1rem', borderTop: `1px dashed ${sectionBorder}`, paddingTop: '0.7rem' }}>
            <strong>{t('shopifyProductModal.originalDetails')}:</strong>
          </p>
          <p><strong>{t('shopifyProductModal.originalName')}:</strong> {initialArgs?.name || t('common.notAvailable')}</p>
          <p><strong>{t('shopifyProductModal.originalPrice')}:</strong> {initialArgs?.price?.toFixed(2) || t('common.notAvailable')}</p>
          {actionDetails.product_id && <p><strong>{t('shopifyProductModal.productIdLabel')}:</strong> {actionDetails.product_id}</p>}
          {actionDetails.admin_url && (
            <p style={{ marginTop: '0.5rem' }}>
              <strong>{t('shopifyProductModal.viewProduct')}:</strong> {' '}
              <a href={actionDetails.admin_url} target="_blank" rel="noopener noreferrer"
                style={{ color: primaryButtonBg.includes('linear-gradient') ? 'inherit' : primaryButtonBg, textDecoration: 'none', fontWeight: '600' }}
                onMouseEnter={e => e.currentTarget.style.textDecoration = 'underline'}
                onMouseLeave={e => e.currentTarget.style.textDecoration = 'none'}
              >
                {t('common.openLink')}
              </a>
            </p>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '1.5rem' }}>
          <button onClick={onCancel}
            style={{
              padding: '0.75rem 1.5rem', borderRadius: '0.5rem', border: `1px solid ${inputBorder}`,
              background: 'none', color: textColor, fontWeight: 'bold', cursor: 'pointer',
              boxShadow: 'none', transition: 'all 0.2s ease',
            }}
            onMouseEnter={e => { (e.target as HTMLButtonElement).style.backgroundColor = (darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'); (e.target as HTMLButtonElement).style.transform = 'translateY(-1px)'; }}
            onMouseLeave={e => { (e.target as HTMLButtonElement).style.backgroundColor = 'transparent'; (e.target as HTMLButtonElement).style.transform = 'translateY(0)'; }}
          >
            {t('common.cancelButton')}
          </button>
          <button onClick={handleConfirm}
            style={{
              padding: '0.75rem 1.5rem', borderRadius: '0.5rem', border: 'none',
              background: primaryButtonBg, color: '#fff', fontWeight: 'bold', cursor: 'pointer',
              boxShadow: '0 4px 10px rgba(0,0,0,0.15)', transition: 'all 0.2s ease',
            }}
            onMouseEnter={e => { (e.target as HTMLButtonElement).style.background = primaryButtonHoverBg; (e.target as HTMLButtonElement).style.transform = 'translateY(-1px)'; }}
            onMouseLeave={e => { (e.target as HTMLButtonElement).style.background = primaryButtonBg; (e.target as HTMLButtonElement).style.transform = 'translateY(0)'; }}
          >
            {t('common.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  );
}