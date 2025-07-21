// components/dashboard/modals/ShopifyProductStockModal.tsx
import React from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

interface ActionDetails {
  product_id: string;
  product_title?: string;
  old_stock: number;
  new_stock: number;
  status?: string; // 'success' o 'error'
  message?: string; // Mensaje de éxito/error de la API
}

interface InitialArgs {
  product_id: string;
  new_stock: number;
}

// ⭐ MODIFICADO: onConfirm se convierte en un simple onClose para el botón de confirmar, onCancel para cancelar ⭐
interface ShopifyProductStockModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void; // Aunque no hay edición, mantenemos la prop por consistencia
  onCancel: () => void; // Para cancelar la acción
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function ShopifyProductStockModal({
  isOpen,
  onConfirm, // Lo usaremos para el botón de Confirmar
  onCancel,
  actionDetails,
  initialArgs,
}: ShopifyProductStockModalProps) {
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const modalBg = darkMode ? '#2d3748' : '#fff';
  const textColor = darkMode ? '#e2e8f0' : '#2d3748';
  const lightTextColor = darkMode ? '#a0aec0' : '#555';
  const sectionBg = darkMode ? '#1a202c' : '#f8f8f8';
  const sectionBorder = darkMode ? '#4a5568' : '#eee';
  const primaryButtonBg = 'linear-gradient(135deg, #FF5722, #FF9800)'; // Sofía's gradient
  const primaryButtonHoverBg = 'linear-gradient(135deg, #EA580C, #F57C00)';
  const inputBorder = darkMode ? '#4a5568' : '#ccc'; // Para el botón de cancelar

  const productName = actionDetails.product_title || initialArgs?.product_id || t('shopifyModals.unknownProduct');

  // No hay estado local para edición, ya que la acción se ejecutó
  // Y el modal es para confirmar un resultado, no para re-editar antes de la ejecución.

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
          📦 {t('shopifyProductStockModal.title')}
        </h2>

        <p style={{ fontSize: '1rem', lineHeight: '1.5', color: lightTextColor }}>
          {t('shopifyProductStockModal.description')}
        </p>

        <div style={{
          backgroundColor: sectionBg, padding: '1.2rem', borderRadius: '0.75rem', border: `1px solid ${sectionBorder}`,
          fontSize: '0.95rem', display: 'flex', flexDirection: 'column', gap: '0.7rem',
        }}>
          <p><strong>{t('shopifyProductStockModal.productLabel')}:</strong> {productName}</p>
          <p><strong>{t('shopifyProductStockModal.productIdLabel')}:</strong> {actionDetails.product_id}</p>
          <p><strong>{t('shopifyProductStockModal.oldStockLabel')}:</strong> {actionDetails.old_stock !== undefined ? actionDetails.old_stock : t('common.notAvailable')}</p>
          <p><strong>{t('shopifyProductStockModal.newStockLabel')}:</strong> {actionDetails.new_stock !== undefined ? actionDetails.new_stock : t('common.notAvailable')}</p>
          {actionDetails.status && <p><strong>{t('common.statusLabel')}:</strong> {actionDetails.status === 'success' ? t('common.success') : t('common.error')}</p>}
          {actionDetails.message && <p><strong>{t('common.messageLabel')}:</strong> {actionDetails.message}</p>}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '1.5rem' }}>
          {/* ⭐ NUEVO: Botón de Cancelar ⭐ */}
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
          {/* Botón de Confirmar (solo cierra el modal, ya que la acción ya se ejecutó) */}
          <button onClick={() => onConfirm(initialArgs!)} // Pasa los args originales o null si no se edita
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