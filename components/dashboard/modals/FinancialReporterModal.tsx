'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { BarChart, Calendar as CalendarIcon, XCircle, Info, ChevronDown } from 'lucide-react'; // DollarSign eliminado
import styles from '@/styles/modals/CalendarEventModal.module.css';

interface ActionDetails {
  financial_data_source?: string;
  report_type?: string;
  start_date?: string;
  end_date?: string;
  key_metrics_to_highlight?: string[];
  message?: string;
}

interface InitialArgs {
  financial_data_source: string;
  report_type: string;
  start_date: string;
  end_date: string;
  key_metrics_to_highlight?: string[];
}

interface FinancialReporterModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function FinancialReporterModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: FinancialReporterModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  // Colores replicados de Card5 para Save/Skip
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  // ==========================================

  const [editedDataSource, setEditedDataSource] = useState(initialArgs?.financial_data_source || '');
  const [editedReportType, setEditedReportType] = useState(initialArgs?.report_type || '');
  const [editedStartDate, setEditedStartDate] = useState(initialArgs?.start_date || '');
  const [editedEndDate, setEditedEndDate] = useState(initialArgs?.end_date || '');
  const [editedMetrics, setEditedMetrics] = useState(initialArgs?.key_metrics_to_highlight?.join('\n') || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedDataSource(initialArgs.financial_data_source || '');
      setEditedReportType(initialArgs.report_type || '');
      setEditedStartDate(initialArgs.start_date || '');
      setEditedEndDate(initialArgs.end_date || '');
      setEditedMetrics(initialArgs.key_metrics_to_highlight?.join('\n') || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      financial_data_source: editedDataSource.trim(),
      report_type: editedReportType.trim(),
      start_date: editedStartDate.trim(),
      end_date: editedEndDate.trim(),
      key_metrics_to_highlight: editedMetrics.split('\n').map(m => m.trim()).filter(m => m)
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>
        {/* MODIFICACIÓN: Se añade estilo inline para centrar el contenido (el título) */}
        <div className={styles.modalHeader} style={{ justifyContent: 'center' }}>
          {/* MODIFICACIÓN: El título se cambia a estático 'Reporte Financiero' y se centra */}
          <h2 className={styles.modalTitle} style={{ textAlign: 'center', margin: '0' }}>Reporte Financiero</h2>
        </div>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('Fuente de datos') || 'Fuente de Datos'}</span>
            <input type="text" value={editedDataSource} onChange={(e) => setEditedDataSource(e.target.value)} className={styles.inputField} placeholder="Ej: Hoja de cálculo de Google Sheets" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><BarChart size={16} /> {t('Tipo de informe') || 'Tipo de Informe'}</span>
            <input type="text" value={editedReportType} onChange={(e) => setEditedReportType(e.target.value)} className={styles.inputField} placeholder="Ej: ingresos_gastos, flujo_caja, balance_general" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><CalendarIcon size={16} /> {t('Fecha de incio') || 'Fecha de Inicio'}</span>
            <input type="text" value={editedStartDate} onChange={(e) => setEditedStartDate(e.target.value)} className={styles.inputField} placeholder="YYYY-MM-DD" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><CalendarIcon size={16} /> {t('Fecha de fin') || 'Fecha de Fin'}</span>
            <input type="text" value={editedEndDate} onChange={(e) => setEditedEndDate(e.target.value)} className={styles.inputField} placeholder="YYYY-MM-DD" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('Métricas a Destacar') || 'Métricas a Destacar (separadas por línea)'}</span>
            <textarea value={editedMetrics} onChange={(e) => setEditedMetrics(e.target.value)} rows={3} className={styles.inputField} placeholder="beneficio_neto&#10;margen_bruto" />
          </label>
        </div>
        
        {/* Sección de acciones del modal (botones) MODIFICADA con estilos inline */}
        <div 
            // Se usa un div simple con estilos INLINE, sin ninguna clase CSS Module para evitar interferencias.
            style={{ 
                display: 'flex', 
                flexDirection: 'column', // FUERZA LA PILA VERTICAL
                justifyContent: 'center', 
                gap: '1rem', 
                marginTop: '1.5rem', 
                minHeight: '46px' 
            }}
        >
          {/* BOTÓN PRIMARIO: CONFIRMAR (Como SAVE) */}
          <button
            onClick={handleConfirm}
            style={{
              padding: '0.75rem 1.5rem', 
              background: saveButtonColor, // Color primario
              color: '#ffffff', 
              border: 'none',
              borderRadius: '0.5rem', 
              cursor: 'pointer',
              transition: 'background 0.2s',
              minWidth: '120px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: '600',
              fontSize: '1rem',
            }}
          >
            {t('Confirmar')}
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
              fontWeight: '600',
              fontSize: '1rem',
            }}
          >
            {t('Cancelar')}
          </button>
        </div>
      </div>
    </div>
  );
}