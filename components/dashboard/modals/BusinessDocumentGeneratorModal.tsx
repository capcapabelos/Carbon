import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { FileText, Briefcase, User, DollarSign, XCircle, Info, ChevronDown } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  documentType?: string;
  clientName?: string;
  projectName?: string;
  message?: string;
}

interface InitialArgs {
  documentType?: string;
  buyer_name: string;
  seller_name?: string;
  item_description?: string;
  sale_price?: number;
  payment_terms?: string;
  delivery_details?: string;
}

interface BusinessDocumentGeneratorModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function BusinessDocumentGeneratorModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: BusinessDocumentGeneratorModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedDocumentType, setEditedDocumentType] = useState(initialArgs?.documentType || '');
  const [editedBuyerName, setEditedBuyerName] = useState(initialArgs?.buyer_name || '');
  const [editedSellerName, setEditedSellerName] = useState(initialArgs?.seller_name || '');
  const [editedItemDescription, setEditedItemDescription] = useState(initialArgs?.item_description || '');
  const [editedSalePrice, setEditedSalePrice] = useState(initialArgs?.sale_price ? String(initialArgs.sale_price) : '');
  const [editedPaymentTerms, setEditedPaymentTerms] = useState(initialArgs?.payment_terms || '');
  const [editedDeliveryDetails, setEditedDeliveryDetails] = useState(initialArgs?.delivery_details || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedDocumentType(initialArgs.documentType || '');
      setEditedBuyerName(initialArgs.buyer_name || '');
      setEditedSellerName(initialArgs.seller_name || '');
      setEditedItemDescription(initialArgs.item_description || '');
      setEditedSalePrice(initialArgs.sale_price ? String(initialArgs.sale_price) : '');
      setEditedPaymentTerms(initialArgs.payment_terms || '');
      setEditedDeliveryDetails(initialArgs.delivery_details || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      documentType: editedDocumentType.trim(),
      buyer_name: editedBuyerName.trim(),
      seller_name: editedSellerName.trim() || undefined,
      item_description: editedItemDescription.trim() || undefined,
      sale_price: editedSalePrice ? parseFloat(editedSalePrice) : undefined,
      payment_terms: editedPaymentTerms.trim() || undefined,
      delivery_details: editedDeliveryDetails.trim() || undefined,
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <FileText size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('businessDocumentGeneratorModal.title') || 'Generar Documento de Negocio'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('businessDocumentGeneratorModal.description') || 'Define los parámetros para el documento que deseas generar.'}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Briefcase size={16} /> {t('businessDocumentGeneratorModal.documentTypeLabel') || 'Tipo de Documento'}</span>
            <input type="text" value={editedDocumentType} onChange={(e) => setEditedDocumentType(e.target.value)} className={styles.inputField} placeholder="Propuesta, Contrato de Venta" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><User size={16} /> {t('businessDocumentGeneratorModal.buyerNameLabel') || 'Nombre del Comprador'}</span>
            <input type="text" value={editedBuyerName} onChange={(e) => setEditedBuyerName(e.target.value)} className={styles.inputField} />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><User size={16} /> {t('businessDocumentGeneratorModal.sellerNameLabel') || 'Nombre del Vendedor'}</span>
            <input type="text" value={editedSellerName} onChange={(e) => setEditedSellerName(e.target.value)} className={styles.inputField} />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><FileText size={16} /> {t('businessDocumentGeneratorModal.itemDescriptionLabel') || 'Descripción del Producto/Servicio'}</span>
            <textarea value={editedItemDescription} onChange={(e) => setEditedItemDescription(e.target.value)} rows={5} className={styles.inputField} placeholder="Una descripción detallada y específica del producto, servicio o alcance del trabajo." />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><DollarSign size={16} /> {t('businessDocumentGeneratorModal.salePriceLabel') || 'Precio de Venta'}</span>
            <input type="number" value={editedSalePrice} onChange={(e) => setEditedSalePrice(e.target.value)} className={styles.inputField} placeholder="10000" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('businessDocumentGeneratorModal.paymentTermsLabel') || 'Términos de Pago'}</span>
            <input type="text" value={editedPaymentTerms} onChange={(e) => setEditedPaymentTerms(e.target.value)} className={styles.inputField} placeholder="50% por adelantado, 50% a la entrega" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('businessDocumentGeneratorModal.deliveryDetailsLabel') || 'Detalles de Entrega (Opcional)'}</span>
            <input type="text" value={editedDeliveryDetails} onChange={(e) => setEditedDeliveryDetails(e.target.value)} className={styles.inputField} placeholder="Entrega en 15 días hábiles..." />
          </label>

          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('businessDocumentGeneratorModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('businessDocumentGeneratorModal.originalDocumentType')}:</strong> {actionDetails.documentType || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('businessDocumentGeneratorModal.originalClientName')}:</strong> {actionDetails.clientName || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('common.message')}:</strong> {actionDetails.message || t('common.notAvailable')}</p>
            </div>
          </details>
        </div>
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>{t('common.cancelButton')}</button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>{t('common.confirmButton')}</button>
        </div>
      </div>
    </div>
  );
}