import React, { useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  DollarSign, // Icono principal para precio
  Tag, // Para nombre/ID de producto
  Info, // Para detalles generales
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
  ArrowRight, // Para indicar cambio de precio
  XCircle, // Para botón de cerrar
} from 'lucide-react';
import styles from '@/styles/modals/ShopifyProductPriceModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  product_id: string;
  product_title?: string;
  old_price: string; // O number, según cómo lo devuelva tu API
  new_price: string; // O number
  status?: string;
  message?: string;
}

interface InitialArgs {
  product_id: string;
  new_price: number;
}

interface ShopifyProductPriceModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function ShopifyProductPriceModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: ShopifyProductPriceModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const productName = actionDetails.product_title || initialArgs?.product_id || t('shopifyModals.unknownProduct');

  // La función onConfirm simplemente pasa los initialArgs originales
  const handleConfirm = () => {
    onConfirm(initialArgs!); // Aseguramos que initialArgs no sea null
  };

  const statusIcon = actionDetails.status === 'success' ? (
    <CheckCircle size={18} className={styles.successIcon} />
  ) : actionDetails.status === 'error' ? (
    <ErrorCircle size={18} className={styles.errorIcon} />
  ) : null;

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        <div className={styles.modalHeader}>
          <DollarSign size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('shopifyProductPriceModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('shopifyProductPriceModal.description')}
        </p>

        {/* Sección de detalles de la acción (no editable) */}
        <div className={styles.detailsSection}>
          <p className={styles.detailItem}>
            <Tag size={16} className={styles.detailIcon} />
            <strong>{t('shopifyProductPriceModal.productLabel')}:</strong> {productName}
          </p>
          <p className={styles.detailItem}>
            <Info size={16} className={styles.detailIcon} />
            <strong>{t('shopifyProductPriceModal.productIdLabel')}:</strong> {actionDetails.product_id || t('common.notAvailable')}
          </p>
          <p className={styles.detailItem}>
            <DollarSign size={16} className={styles.detailIcon} />
            <strong>{t('shopifyProductPriceModal.oldPriceLabel')}:</strong>{' '}
            {actionDetails.old_price !== undefined ? actionDetails.old_price : t('common.notAvailable')}
          </p>
          <p className={styles.detailItem}>
            <ArrowRight size={16} className={styles.detailIcon} />
            <strong>{t('shopifyProductPriceModal.newPriceLabel')}:</strong>{' '}
            {actionDetails.new_price !== undefined ? actionDetails.new_price : t('common.notAvailable')}
          </p>

          {actionDetails.status && (
            <p className={styles.detailItem}>
              {statusIcon}
              <strong>{t('common.statusLabel')}:</strong>{' '}
              {actionDetails.status === 'success' ? t('common.success') : t('common.error')}
            </p>
          )}
          {actionDetails.message && (
            <p className={styles.detailItem}>
              <strong>{t('common.messageLabel')}:</strong> {actionDetails.message}
            </p>
          )}
        </div>

        {/* Botones de acción del modal */}
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>
            {t('common.cancelButton')}
          </button>
          <button onClick={() => onConfirm(initialArgs!)} className={`${styles.button} ${styles.confirmButton}`}>
            {t('common.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  );
}