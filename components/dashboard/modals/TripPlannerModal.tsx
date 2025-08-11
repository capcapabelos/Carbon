'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import {
  Calendar,
  Globe,
  XCircle,
  Info,
  ChevronDown,
  Tag,
  Wallet,
  PenTool
} from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface InitialArgs {
  destination: string;
  duration_days: number;
  interests?: string[];
  budget_level?: string;
  generatedItinerary?: string; // ✅ AÑADIDO: El itinerario generado
}

interface TripPlannerModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  initialArgs?: InitialArgs;
  t: (key: string) => string;
}

export default function TripPlannerModal({ isOpen, onConfirm, onCancel, initialArgs, t }: TripPlannerModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedDestination, setEditedDestination] = useState(initialArgs?.destination || '');
  const [editedDuration, setEditedDuration] = useState(initialArgs?.duration_days ? String(initialArgs.duration_days) : '');
  const [editedInterests, setEditedInterests] = useState(initialArgs?.interests?.join(', ') || '');
  const [editedBudget, setEditedBudget] = useState(initialArgs?.budget_level || '');
  const [editedItinerary, setEditedItinerary] = useState(initialArgs?.generatedItinerary || ''); // ✅ AÑADIDO: Nuevo estado

  useEffect(() => {
    if (initialArgs) {
      setEditedDestination(initialArgs.destination || '');
      setEditedDuration(initialArgs.duration_days ? String(initialArgs.duration_days) : '');
      setEditedInterests(initialArgs.interests?.join(', ') || '');
      setEditedBudget(initialArgs.budget_level || '');
      setEditedItinerary(initialArgs.generatedItinerary || ''); // ✅ AÑADIDO: Inicializar el estado
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      destination: editedDestination,
      duration_days: parseInt(editedDuration, 10),
      interests: editedInterests.split(',').map(i => i.trim()).filter(i => i),
      budget_level: editedBudget || undefined,
      generatedItinerary: editedItinerary, // ✅ AÑADIDO: Pasar el nuevo valor
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <Globe size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('tripPlannerModal.title') || 'Confirmar Plan de Viaje'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('tripPlannerModal.description') || 'Revisa los detalles para generar tu itinerario de viaje.'}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Globe size={16} /> {t('tripPlannerModal.destinationLabel') || 'Destino'}</span>
            <input type="text" value={editedDestination} onChange={(e) => setEditedDestination(e.target.value)} className={styles.inputField} placeholder="Ej: París, Francia" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Calendar size={16} /> {t('tripPlannerModal.durationLabel') || 'Duración (días)'}</span>
            <input type="number" value={editedDuration} onChange={(e) => setEditedDuration(e.target.value)} className={styles.inputField} placeholder="Ej: 5" min="1" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Tag size={16} /> {t('tripPlannerModal.interestsLabel') || 'Intereses (separados por coma)'}</span>
            <input type="text" value={editedInterests} onChange={(e) => setEditedInterests(e.target.value)} className={styles.inputField} placeholder="Ej: historia, gastronomía" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Wallet size={16} /> {t('tripPlannerModal.budgetLabel') || 'Presupuesto (Opcional)'}</span>
            <input type="text" value={editedBudget} onChange={(e) => setEditedBudget(e.target.value)} className={styles.inputField} placeholder="Ej: económico, medio, lujo" />
          </label>
          
          {/* ✅ AÑADIDO: Campo para mostrar el itinerario generado */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><PenTool size={16} /> {t('tripPlannerModal.itineraryLabel') || 'Itinerario Generado'}</span>
            <textarea
              value={editedItinerary}
              onChange={(e) => setEditedItinerary(e.target.value)}
              rows={10}
              className={styles.inputField}
              placeholder={t('tripPlannerModal.itineraryPlaceholder') || 'El itinerario detallado aparecerá aquí después de la generación...'}
              readOnly={true} // Se hace de solo lectura para evitar que el usuario lo edite
            />
          </label>
        </div>
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>{t('common.cancelButton')}</button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>{t('common.confirmButton')}</button>
        </div>
      </div>
    </div>
  );
}