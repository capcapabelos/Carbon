// src/components/dashboard/modals/SalesScriptGeneratorModal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { Phone, FileText, User, XCircle, Info, ChevronDown, Briefcase, PenTool } from 'lucide-react'; // Added PenTool import
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  scriptType?: string;
  productService?: string;
  customerProfile?: string;
  objective?: string;
  generatedScript?: string; // ✅ AÑADIDO: Campo para el guion generado
  message?: string;
}

interface InitialArgs {
  scriptType: string;
  productService: string;
  customerProfile?: string;
  objective?: string;
  generatedScript?: string; // ✅ AÑADIDO: Campo para el guion generado
}

interface SalesScriptGeneratorModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function SalesScriptGeneratorModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: SalesScriptGeneratorModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedScriptType, setEditedScriptType] = useState(initialArgs?.scriptType || '');
  const [editedProductService, setEditedProductService] = useState(initialArgs?.productService || '');
  const [editedCustomerProfile, setEditedCustomerProfile] = useState(initialArgs?.customerProfile || '');
  const [editedObjective, setEditedObjective] = useState(initialArgs?.objective || '');
  const [editedGeneratedScript, setEditedGeneratedScript] = useState(initialArgs?.generatedScript || ''); // ✅ AÑADIDO: Estado para el guion

  useEffect(() => {
    if (initialArgs) {
      setEditedScriptType(initialArgs.scriptType || '');
      setEditedProductService(initialArgs.productService || '');
      setEditedCustomerProfile(initialArgs.customerProfile || '');
      setEditedObjective(initialArgs.objective || '');
      setEditedGeneratedScript(initialArgs.generatedScript || ''); // ✅ AÑADIDO: Inicializar estado del guion
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      scriptType: editedScriptType.trim(),
      productService: editedProductService.trim(),
      customerProfile: editedCustomerProfile.trim() || undefined,
      objective: editedObjective.trim() || undefined,
      generatedScript: editedGeneratedScript, // ✅ AÑADIDO: Enviar el guion modificado
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <Phone size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('salesScriptGeneratorModal.title') || 'Generar Script de Ventas'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('salesScriptGeneratorModal.description') || 'Define los parámetros para el script de tu llamada de ventas.'}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><FileText size={16} /> {t('salesScriptGeneratorModal.scriptTypeLabel') || 'Tipo de Script'}</span>
            <input type="text" value={editedScriptType} onChange={(e) => setEditedScriptType(e.target.value)} className={styles.inputField} placeholder="Llamada en frío, Cierre, Descubrimiento" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Briefcase size={16} /> {t('salesScriptGeneratorModal.productServiceLabel') || 'Producto/Servicio'}</span>
            <input type="text" value={editedProductService} onChange={(e) => setEditedProductService(e.target.value)} className={styles.inputField} placeholder="Software CRM, Servicios de Consultoría" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><User size={16} /> {t('salesScriptGeneratorModal.customerProfileLabel') || 'Perfil del Cliente (Opcional)'}</span>
            <input type="text" value={editedCustomerProfile} onChange={(e) => setEditedCustomerProfile(e.target.value)} className={styles.inputField} placeholder="Empresas pequeñas, Startups tecnológicas" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('salesScriptGeneratorModal.objectiveLabel') || 'Objetivo del Script (Opcional)'}</span>
            <input type="text" value={editedObjective} onChange={(e) => setEditedObjective(e.target.value)} className={styles.inputField} placeholder="Agendar reunión, Cerrar venta" />
          </label>
          {/* ✅ AÑADIDO: Campo de texto grande para el guion generado */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><PenTool size={16} /> {t('salesScriptGeneratorModal.generatedScriptLabel') || 'Guion Generado'}</span>
            <textarea
              value={editedGeneratedScript}
              onChange={(e) => setEditedGeneratedScript(e.target.value)}
              rows={10}
              className={styles.inputField}
              placeholder={t('salesScriptGeneratorModal.scriptPlaceholder') || 'El guion de ventas detallado aparecerá aquí...'}
              readOnly={true}
            />
          </label>
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('salesScriptGeneratorModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('salesScriptGeneratorModal.originalScriptType') || 'Tipo de Script Original'}:</strong> {actionDetails.scriptType || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('salesScriptGeneratorModal.originalProductService') || 'Producto/Servicio Original'}:</strong> {actionDetails.productService || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('common.message') || 'Mensaje'}:</strong> {actionDetails.message || t('common.notAvailable')}</p>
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