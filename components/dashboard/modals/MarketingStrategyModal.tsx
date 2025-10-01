import React, { useState, useEffect, useRef } from 'react';
// Eliminamos LineChart de la importación de lucide-react
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { Briefcase, Target, XCircle, Info, ChevronDown, Users, PenTool } from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css';

interface ActionDetails {
  strategyType?: string;
  business?: string;
  objective?: string;
  targetAudience?: string;
  generatedStrategy?: string; 
  message?: string;
}

interface InitialArgs {
  strategyType: string;
  business: string;
  objective?: string;
  targetAudience?: string;
  generatedStrategy?: string; 
}

interface MarketingStrategyModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function MarketingStrategyModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: MarketingStrategyModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  // ==========================================

  // Traducciones fijas para el componente:
  const T_TITULO = 'Confirmar Estrategia de Marketing';
  const T_CERRAR_MODAL = 'Cerrar Modal';
  const T_TIPO_ESTRATEGIA = 'Tipo de Estrategia';
  const T_NEGOCIO_PRODUCTO = 'Negocio/Producto';
  const T_OBJETIVO_OPCIONAL = 'Objetivo (Opcional)';
  const T_AUDIENCIA_OBJETIVO_OPCIONAL = 'Audiencia Objetivo (Opcional)';
  const T_ESTRATEGIA_GENERADA = 'Estrategia Generada';
  const T_VER_DETALLES = 'Ver Detalles Originales';
  const T_TIPO_ESTRATEGIA_ORIGINAL = 'Tipo de Estrategia Original';
  const T_NEGOCIO_ORIGINAL = 'Negocio/Producto Original';
  const T_MENSAJE = 'Mensaje';
  const T_CONFIRMAR = 'Confirmar';
  const T_CANCELAR = 'Cancelar';
  const T_NO_DISPONIBLE = 'No Disponible';
  
  // Placeholders y Ejemplos
  const P_TIPO_ESTRATEGIA = 'Marketing General, Newsletter, Redes Sociales';
  const P_NEGOCIO = 'Tienda de ropa, Software SaaS';
  const P_OBJETIVO = 'Aumentar ventas, Mejorar reconocimiento';
  const P_AUDIENCIA = 'Jóvenes, Pequeñas empresas';
  const P_ESTRATEGIA = 'La estrategia de marketing detallada aparecerá aquí...';


  const [editedStrategyType, setEditedStrategyType] = useState(initialArgs?.strategyType || '');
  const [editedBusiness, setEditedBusiness] = useState(initialArgs?.business || '');
  const [editedObjective, setEditedObjective] = useState(initialArgs?.objective || '');
  const [editedTargetAudience, setEditedTargetAudience] = useState(initialArgs?.targetAudience || '');
  const [editedStrategy, setEditedStrategy] = useState(initialArgs?.generatedStrategy || ''); 

  useEffect(() => {
    if (initialArgs) {
      setEditedStrategyType(initialArgs.strategyType || '');
      setEditedBusiness(initialArgs.business || '');
      setEditedObjective(initialArgs.objective || '');
      setEditedTargetAudience(initialArgs.targetAudience || '');
      setEditedStrategy(initialArgs.generatedStrategy || ''); 
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      strategyType: editedStrategyType.trim(),
      business: editedBusiness.trim(),
      objective: editedObjective.trim() || undefined,
      targetAudience: editedTargetAudience.trim() || undefined,
      generatedStrategy: editedStrategy, 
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
        
        {/* ELIMINACIÓN: Eliminada la descripción del modal (marketingStrategyModal.description) */}
        
        <div className={styles.formSection}>
          {/* Campos de entrada traducidos */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Briefcase size={16} /> {T_TIPO_ESTRATEGIA}</span>
            <input type="text" value={editedStrategyType} onChange={(e) => setEditedStrategyType(e.target.value)} className={styles.inputField} placeholder={P_TIPO_ESTRATEGIA} />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Briefcase size={16} /> {T_NEGOCIO_PRODUCTO}</span>
            <input type="text" value={editedBusiness} onChange={(e) => setEditedBusiness(e.target.value)} className={styles.inputField} placeholder={P_NEGOCIO} />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Target size={16} /> {T_OBJETIVO_OPCIONAL}</span>
            <input type="text" value={editedObjective} onChange={(e) => setEditedObjective(e.target.value)} className={styles.inputField} placeholder={P_OBJETIVO} />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Users size={16} /> {T_AUDIENCIA_OBJETIVO_OPCIONAL}</span>
            <input type="text" value={editedTargetAudience} onChange={(e) => setEditedTargetAudience(e.target.value)} className={styles.inputField} placeholder={P_AUDIENCIA} />
          </label>
          
          {/* Campo de texto grande para la estrategia generada traducido */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><PenTool size={16} /> {T_ESTRATEGIA_GENERADA}</span>
            <textarea
              value={editedStrategy}
              onChange={(e) => setEditedStrategy(e.target.value)}
              rows={10}
              className={styles.inputField}
              placeholder={P_ESTRATEGIA}
              readOnly={true}
            />
          </label>
          
          {/* Detalles originales traducidos */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {T_VER_DETALLES}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{T_TIPO_ESTRATEGIA_ORIGINAL}:</strong> {actionDetails.strategyType || T_NO_DISPONIBLE}</p>
              <p className={styles.detailItem}><strong>{T_NEGOCIO_ORIGINAL}:</strong> {actionDetails.business || T_NO_DISPONIBLE}</p>
              <p className={styles.detailItem}><strong>{T_MENSAJE}:</strong> {actionDetails.message || T_NO_DISPONIBLE}</p>
            </div>
          </details>
        </div>
        
        {/* Sección de acciones del modal (botones traducidos) */}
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