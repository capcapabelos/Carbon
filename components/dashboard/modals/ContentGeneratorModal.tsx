'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { FileText, Type, XCircle, Info, ChevronDown, BookOpen, Target, Hash, PenTool } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  contentType?: string;
  topic?: string;
  generatedContent?: string;
  message?: string;
  length?: string;
  keywords?: string;
  tone?: string;
  product_or_brand_name?: string;
  details?: string;
}

interface InitialArgs {
  contentType?: string;
  topic?: string;
  generatedContent?: string;
  length?: string;
  keywords?: string;
  tone?: string;
  product_or_brand_name?: string;
  details?: string;
}

interface ContentGeneratorModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function ContentGeneratorModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: ContentGeneratorModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();

    // === REPLICACIÓN DE VARIABLES DE ESTILO ===
    const textColor = darkMode ? '#ffffff' : '#222222';
    // Colores replicados: Morado en Dark Mode, Azul en Light Mode
    const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5'; 
    // ==========================================

  // Se mantiene la variable de estado para contentType, aunque ya no se renderiza.
  const [editedContentType, setEditedContentType] = useState(initialArgs?.contentType || "");
  const [editedTopic, setEditedTopic] = useState(initialArgs?.topic || "");
  const [editedContent, setEditedContent] = useState(initialArgs?.generatedContent || "");
  const [editedLength, setEditedLength] = useState(initialArgs?.length || "");
  const [editedKeywords, setEditedKeywords] = useState(initialArgs?.keywords || "");
  const [editedTone, setEditedTone] = useState(initialArgs?.tone || "");
  const [editedProductName, setEditedProductName] = useState(initialArgs?.product_or_brand_name || "");
  const [editedDetails, setEditedDetails] = useState(initialArgs?.details || "");

  useEffect(() => {
    if (initialArgs) {
      setEditedContentType(initialArgs.contentType || "");
      setEditedTopic(initialArgs.topic || "");
      setEditedContent(initialArgs.generatedContent || "");
      setEditedLength(initialArgs.length || "");
      setEditedKeywords(initialArgs.keywords || "");
      setEditedTone(initialArgs.tone || "");
      setEditedProductName(initialArgs.product_or_brand_name || "");
      setEditedDetails(initialArgs.details || "");
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    const argsToConfirm: InitialArgs = {
        ...initialArgs,
        // Al no haber input, se envía el valor original si existe, si no, vacío.
        contentType: initialArgs?.contentType, 
        topic: editedTopic.trim() || initialArgs?.topic,
        generatedContent: editedContent.trim() || initialArgs?.generatedContent,
        length: editedLength.trim() || initialArgs?.length,
        keywords: editedKeywords.trim() || initialArgs?.keywords,
        tone: editedTone.trim() || initialArgs?.tone,
        product_or_brand_name: editedProductName.trim() || initialArgs?.product_or_brand_name,
        details: editedDetails.trim() || initialArgs?.details,
    };
    
    // Eliminamos los campos que quedan vacíos para evitar errores en la API
    Object.keys(argsToConfirm).forEach(key => {
        if (argsToConfirm[key as keyof InitialArgs] === null || argsToConfirm[key as keyof InitialArgs] === undefined || argsToConfirm[key as keyof InitialArgs] === '') {
            delete argsToConfirm[key as keyof InitialArgs];
        }
    });

    onConfirm(argsToConfirm);
  };
  
  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal', { defaultValue: 'Cerrar' })}>
          <XCircle size={20} />
        </button>
        {/* Título Centrado */}
        <div className={styles.modalHeader} style={{ justifyContent: 'center', textAlign: 'center' }}>
          <FileText size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('Generar contenido', { defaultValue: 'Generar Contenido' })}</h2>
        </div>
        {/* Descripción eliminada */}
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><BookOpen size={16} /> {t('Asunto', { defaultValue: 'Tema Principal / Título' })}</span>
            <input
              type="text"
              value={editedTopic}
              onChange={(e) => setEditedTopic(e.target.value)}
              className={styles.inputField}
              placeholder={t('contentGeneratorModal.topicPlaceholder', { defaultValue: 'Ej: Cómo elegir una cafetera, Consejos de marketing' })}
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><PenTool size={16} /> {t('Contenido', { defaultValue: 'Contenido Generado' })}</span>
            <textarea
              value={editedContent}
              onChange={(e) => setEditedContent(e.target.value)}
              rows={12}
              className={styles.inputField}
              placeholder={t('contentGeneratorModal.contentPlaceholder', { defaultValue: 'El contenido del artículo, email o guion aparecerá aquí...' })}
            />
          </label>
          {/* BLOQUE ELIMINADO: contentGeneratorModal.contentTypeLabel */}
          <label className={styles.formLabel}>
              <span className={styles.labelTitle}><Target size={16} /> {t('Tono', { defaultValue: 'Tono (Opcional)' })}</span>
            <input
              type="text"
              value={editedTone}
              onChange={(e) => setEditedTone(e.target.value)}
              className={styles.inputField}
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> Detalles Adicionales (Opcional)</span>
            <textarea
              value={editedDetails}
              onChange={(e) => setEditedDetails(e.target.value)}
              rows={4}
              className={styles.inputField}
              placeholder="Ej: Público objetivo, objetivo del video, llamada a la acción."
            />
          </label>
        </div>
        {/* Sección de acciones del modal (botones) MODIFICADA */}
        <div 
            style={{ 
                display: 'flex', 
                flexDirection: 'column', // Apilados verticalmente
                justifyContent: 'center', 
                gap: '1rem', // Espacio de 1rem entre botones
                marginTop: '1.5rem', 
                minHeight: '46px' 
            }}
        >
            {/* BOTÓN PRIMARIO: CONFIRMAR (Como SAVE) */}
            <button
                onClick={handleConfirm}
                style={{
                    padding: '0.75rem 1.5rem',
                    background: saveButtonColor, // Color primario (Morado/Azul)
                    color: '#ffffff', // Texto siempre blanco
                    border: 'none',
                    borderRadius: '0.5rem', // Esquinas suaves
                    cursor: 'pointer',
                    transition: 'background 0.2s',
                    minWidth: '120px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                }}
            >
                {t('common.confirmButton', { defaultValue: 'Confirmar' })}
            </button>

            {/* BOTÓN SECUNDARIO: CANCELAR (Como SKIP) */}
            <button
                onClick={onCancel}
                style={{
                    padding: '0.75rem 1.5rem',
                    background: 'transparent', // Fondo transparente
                    color: textColor, // Color de texto dinámico
                    border: 'none',
                    borderRadius: '0.5rem',
                    cursor: 'pointer',
                    transition: 'background 0.2s',
                }}
            >
                {t('common.cancelButton', { defaultValue: 'Cancelar' })}
            </button>
        </div>
      </div>
    </div>
  );
}