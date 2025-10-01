'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Globe,
  Tag,
  List,
  Briefcase, // Icono para Industria
  XCircle,
  Info,
  ChevronDown,
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css';

interface ActionDetails {
  platform?: string;
  category?: string;
  limit?: number;
  industry?: string; 
  message?: string;
}

interface InitialArgs {
  platform: string;
  category: string;
  limit: number;
  industry?: string; 
}

interface ViralTrendFinderModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function ViralTrendFinderModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: ViralTrendFinderModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  
  // === TRADUCCIONES FIJAS ===
  const T_TITULO = 'Confirmar Búsqueda de Tendencias';
  const T_CERRAR_MODAL = 'Cerrar Modal';
  const T_PLATAFORMA = 'Plataforma (ej. TikTok)';
  const P_PLATAFORMA = 'TikTok, Instagram, X';
  const T_CATEGORIA = 'Categoría (ej. moda)';
  const P_CATEGORIA = 'moda, tecnología, cocina';
  const T_INDUSTRIA = 'Industria (Obligatorio)';
  const P_INDUSTRIA = 'e-commerce, automotriz, fitness';
  const T_LIMITE = 'Número de tendencias a buscar';
  const P_LIMITE = '3';
  const T_VER_DETALLES = 'Ver detalles originales';
  const T_PLATAFORMA_ORIGINAL = 'Plataforma Original';
  const T_CATEGORIA_ORIGINAL = 'Categoría Original';
  const T_INDUSTRIA_ORIGINAL = 'Industria Original';
  const T_LIMITE_ORIGINAL = 'Límite Original';
  const T_MENSAJE = 'Mensaje';
  const T_CONFIRMAR = 'Confirmar';
  const T_CANCELAR = 'Cancelar';
  const T_NO_DISPONIBLE = 'No Disponible';
  
  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  // Nota: Mantenemos las variables aunque los botones usen clases CSS Module
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5'; 
  const T_EXITO = t('common.success') || 'Éxito';
  const T_ERROR = t('common.error') || 'Error';
  // ==========================================


  const [editedPlatform, setEditedPlatform] = useState(initialArgs?.platform || '');
  const [editedCategory, setEditedCategory] = useState(initialArgs?.category || '');
  const [editedLimit, setEditedLimit] = useState(initialArgs?.limit ? String(initialArgs.limit) : '');
  const [editedIndustry, setEditedIndustry] = useState(initialArgs?.industry || ''); 

  useEffect(() => {
    if (initialArgs) {
      setEditedPlatform(initialArgs.platform || '');
      setEditedCategory(initialArgs.category || '');
      setEditedLimit(initialArgs.limit ? String(initialArgs.limit) : '');
      setEditedIndustry(initialArgs.industry || ''); 
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      platform: editedPlatform.trim(),
      category: editedCategory.trim(),
      limit: parseInt(editedLimit, 10),
      industry: editedIndustry.trim() || undefined, 
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={T_CERRAR_MODAL}>
          <XCircle size={20} />
        </button>
        {/* MODIFICACIÓN: Centrar título y eliminar icono */}
        <div className={styles.modalHeader} style={{ justifyContent: 'center', textAlign: 'center' }}>
          {/* ICONO ELIMINADO */}
          <h2 className={styles.modalTitle}>{T_TITULO}</h2>
        </div>
        
        {/* ELIMINACIÓN: Eliminada la descripción del modal (viralTrendFinderModal.description) */}
        
        <div className={styles.formSection}>
          {/* CAMPO EDITABLE: Plataforma (traducido) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Globe size={16} /> {T_PLATAFORMA}</span>
            <input
              type="text"
              value={editedPlatform}
              onChange={(e) => setEditedPlatform(e.target.value)}
              className={styles.inputField}
              placeholder={P_PLATAFORMA}
            />
          </label>

          {/* CAMPO EDITABLE: Categoría (traducido) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Tag size={16} /> {T_CATEGORIA}</span>
            <input
              type="text"
              value={editedCategory}
              onChange={(e) => setEditedCategory(e.target.value)}
              className={styles.inputField}
              placeholder={P_CATEGORIA}
            />
          </label>

          {/* CAMPO EDITABLE: Industria (traducido) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Briefcase size={16} /> {T_INDUSTRIA}</span>
            <input
              type="text"
              value={editedIndustry}
              onChange={(e) => setEditedIndustry(e.target.value)}
              className={styles.inputField}
              placeholder={P_INDUSTRIA}
            />
          </label>

          {/* CAMPO EDITABLE: Límite (traducido) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><List size={16} /> {T_LIMITE}</span>
            <input
              type="number"
              value={editedLimit}
              onChange={(e) => setEditedLimit(e.target.value)}
              className={styles.inputField}
              placeholder={P_LIMITE}
              min="1"
            />
          </label>

          {/* Detalles originales (colapsables traducidos) */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {T_VER_DETALLES}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{T_PLATAFORMA_ORIGINAL}:</strong> {actionDetails.platform || T_NO_DISPONIBLE}</p>
              <p className={styles.detailItem}><strong>{T_CATEGORIA_ORIGINAL}:</strong> {actionDetails.category || T_NO_DISPONIBLE}</p>
              <p className={styles.detailItem}><strong>{T_INDUSTRIA_ORIGINAL}:</strong> {actionDetails.industry || T_NO_DISPONIBLE}</p>
              <p className={styles.detailItem}><strong>{T_LIMITE_ORIGINAL}:</strong> {actionDetails.limit || T_NO_DISPONIBLE}</p>
              {actionDetails.message && <p className={styles.detailItem}><strong>{T_MENSAJE}:</strong> {actionDetails.message}</p>}
            </div>
          </details>
        </div>
        
        {/* Sección de acciones del modal (botones traducidos) */}
        <div 
            style={{ 
                display: 'flex', 
                flexDirection: 'column', 
                justifyContent: 'center', 
                gap: '1rem', 
                marginTop: '1.5rem', 
                minHeight: '46px' 
            }}
        >
            {/* BOTÓN PRIMARIO: CONFIRMAR */}
            <button
                onClick={handleConfirm}
                style={{
                    padding: '0.75rem 1.5rem', 
                    background: saveButtonColor, // Color primario dinámico
                    color: '#ffffff', // Texto siempre blanco
                    border: 'none',
                    borderRadius: '0.5rem', 
                    cursor: 'pointer',
                    transition: 'background 0.2s',
                    minWidth: '120px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                }}
            >
                {T_CONFIRMAR}
            </button>

            {/* BOTÓN SECUNDARIO: CANCELAR */}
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
                {T_CANCELAR}
            </button>
        </div>
      </div>
    </div>
  );
}