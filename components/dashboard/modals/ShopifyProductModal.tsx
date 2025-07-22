import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  ShoppingCart, // Icono principal para Shopify/producto
  Tag, // Para el precio
  FileText, // Para la descripción
  Image as ImageIcon, // Para la imagen del producto
  Info, // Para detalles generales
  Link as LinkIcon, // Para el enlace al producto en admin
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
} from 'lucide-react';
import styles from '@/styles/modals/ShopifyProductModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  product_id?: string;
  product_title?: string;
  admin_url?: string; // URL al producto en el panel de administración de Shopify
  status?: string;
  message?: string;
}

interface InitialArgs {
  name: string;
  price: number;
  description?: string;
  image_base64?: string; // Solo si se subió una imagen con el producto
}

interface ShopifyProductModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function ShopifyProductModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: ShopifyProductModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const [editedName, setEditedName] = useState(initialArgs?.name || '');
  const [editedPrice, setEditedPrice] = useState(initialArgs?.price?.toString() || '');
  const [editedDescription, setEditedDescription] = useState(initialArgs?.description || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedName(initialArgs.name || '');
      setEditedPrice(initialArgs.price?.toString() || '');
      setEditedDescription(initialArgs.description || '');
    }
  }, [initialArgs]);

  // Se omite la lógica de cerrar al hacer clic fuera si no se desea ese comportamiento.

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      name: editedName,
      price: parseFloat(editedPrice), // Convertir a número
      description: editedDescription,
      image_base64: initialArgs?.image_base64, // Mantener imagen base64 original
    };
    onConfirm(modifiedArgs);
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
          <ShoppingCart size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('shopifyProductModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('shopifyProductModal.description')}
        </p>

        <div className={styles.formSection}>
          {/* Previsualización de la imagen si existe */}
          {initialArgs?.image_base64 && (
            <div className={styles.mediaPreview}>
              <img
                src={initialArgs.image_base64}
                alt="Product Preview"
                className={styles.previewImage}
              />
            </div>
          )}

          {/* CAMPO EDITABLE: Nombre del producto */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Tag size={16} /> {t('shopifyProductModal.nameLabel')}
            </span>
            <input
              type="text"
              value={editedName}
              onChange={(e) => setEditedName(e.target.value)}
              className={styles.inputField}
            />
          </label>

          {/* CAMPO EDITABLE: Precio */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Tag size={16} /> {t('shopifyProductModal.priceLabel')}
            </span>
            <input
              type="number"
              step="0.01" /* Permite valores decimales */
              value={editedPrice}
              onChange={(e) => setEditedPrice(e.target.value)}
              className={styles.inputField}
            />
          </label>

          {/* CAMPO EDITABLE: Descripción */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <FileText size={16} /> {t('shopifyProductModal.descriptionLabel')}
            </span>
            <textarea
              value={editedDescription}
              onChange={(e) => setEditedDescription(e.target.value)}
              rows={5}
              className={styles.inputField}
            />
          </label>

          {/* Detalles originales (colapsables) */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('shopifyProductModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>{t('shopifyProductModal.originalName')}:</strong>{' '}
                {initialArgs?.name || t('common.notAvailable')}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('shopifyProductModal.originalPrice')}:</strong>{' '}
                {initialArgs?.price?.toFixed(2) || t('common.notAvailable')}
              </p>
              {initialArgs?.description && (
                <p className={styles.detailItem}>
                  <FileText size={16} className={styles.detailIcon} />
                  <strong>{t('shopifyProductModal.originalDescriptionSnippet')}:</strong>{' '}
                  {initialArgs.description.substring(0, 150)}
                  {initialArgs.description.length > 150 ? '...' : ''}
                </p>
              )}
              {actionDetails.product_id && (
                <p className={styles.detailItem}>
                  <strong>{t('shopifyProductModal.productIdLabel')}:</strong> {actionDetails.product_id}
                </p>
              )}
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
              {actionDetails.admin_url && (
                <p className={styles.detailItem}>
                  <LinkIcon size={16} className={styles.detailIcon} />
                  <strong>{t('shopifyProductModal.viewProduct')}:</strong>{' '}
                  <a
                    href={actionDetails.admin_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.actionLink}
                  >
                    {t('common.openLink')}
                  </a>
                </p>
              )}
            </div>
          </details>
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