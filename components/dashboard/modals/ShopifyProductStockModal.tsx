import React, { useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Package, // Icono principal para stock/inventario
  Tag, // Para el nombre del producto
  Box, // Para el stock (o Package)
  ArrowRight, // Para indicar cambio de stock
  Info, // Para detalles generales
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
  XCircle, // Para botón de cerrar
} from 'lucide-react';
import styles from '@/styles/modals/ShopifyProductStockModal.module.css'; // Importa el CSS Module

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

interface ShopifyProductStockModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function ShopifyProductStockModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: ShopifyProductStockModalProps) {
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
          <Package size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('shopifyProductStockModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('shopifyProductStockModal.description')}
        </p>

        {/* Sección de detalles de la acción (no editable) */}
        <div className={styles.detailsSection}>
          <p className={styles.detailItem}>
            <Tag size={16} className={styles.detailIcon} />
            <strong>{t('shopifyProductStockModal.productLabel')}:</strong> {productName}
          </p>
          <p className={styles.detailItem}>
            <Info size={16} className={styles.detailIcon} />
            <strong>{t('shopifyProductStockModal.productIdLabel')}:</strong> {actionDetails.product_id || t('common.notAvailable')}
          </p>
          <p className={styles.detailItem}>
            <Box size={16} className={styles.detailIcon} />
            <strong>{t('shopifyProductStockModal.oldStockLabel')}:</strong>{' '}
            {actionDetails.old_stock !== undefined ? actionDetails.old_stock : t('common.notAvailable')}
          </p>
          <p className={styles.detailItem}>
            <ArrowRight size={16} className={styles.detailIcon} />
            <strong>{t('shopifyProductStockModal.newStockLabel')}:</strong>{' '}
            {actionDetails.new_stock !== undefined ? actionDetails.new_stock : t('common.notAvailable')}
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
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>
            {t('common.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  );
}