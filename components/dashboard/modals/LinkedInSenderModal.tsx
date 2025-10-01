import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image'; // 👈 Importamos el componente Image
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  User,
  MessageCircle,
  XCircle,
  Info,
  ChevronDown,
  CheckCircle,
  XCircle as ErrorCircle,
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css';

interface InitialArgs {
  connection_name: string;
  message_body: string;
}

interface ActionDetails {
  recipient?: string;
  message_sent?: string;
  status?: string;
}

interface LinkedInSenderModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails?: ActionDetails;
  initialArgs?: InitialArgs;
}

// 📌 Ruta estática de la imagen de LinkedIn
const LINKEDIN_ICON_PATH = '/logos/linkedin.png'; 

export default function LinkedInSenderModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: LinkedInSenderModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  // ==========================================

  // Traducciones fijas para el componente:
  const T_TITULO = 'Enviar Mensaje';
  const T_CERRAR_MODAL = 'Cerrar Modal';
  const T_DESTINATARIO_LABEL = 'Destinatario (Nombre de Conexión)';
  const T_CUERPO_MENSAJE_LABEL = 'Cuerpo del Mensaje';
  const T_VER_DETALLES = 'Ver Detalles Originales';
  const T_DESTINATARIO_ORIGINAL = 'Destinatario Original';
  const T_EXTRACTO_CUERPO_ORIGINAL = 'Extracto del Mensaje Enviado';
  const T_ESTADO = 'Estado';
  const T_CONFIRMAR = 'Confirmar';
  const T_CANCELAR = 'Cancelar';
  const T_NO_DISPONIBLE = 'No Disponible';
  const T_MENSAJE_ENVIADO = 'Mensaje enviado con éxito.';
  const T_ERROR_ENVIO = 'Error al enviar.';
  const T_EJEMPLO_DESTINATARIO = 'Ej: Alcina';
  const T_EJEMPLO_MENSAJE = 'Escribe tu mensaje aquí...';


  const [editedConnectionName, setEditedConnectionName] = useState(initialArgs?.connection_name || '');
  const [editedMessageBody, setEditedMessageBody] = useState(initialArgs?.message_body || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedConnectionName(initialArgs.connection_name || '');
      setEditedMessageBody(initialArgs.message_body || '');
    }
  }, [initialArgs]);

  if (!isOpen) return null;

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      connection_name: editedConnectionName,
      message_body: editedMessageBody,
    };
    onConfirm(modifiedArgs);
  };

  // Ícono de estado basado en la acción (usa ErrorCircle para el estado de error, Info si no hay status o success)
  const statusIcon = actionDetails?.status === 'sent' ? (
    <CheckCircle size={18} className={styles.successIcon} />
  ) : actionDetails?.status === 'error' ? (
    <ErrorCircle size={18} className={styles.errorIcon} />
  ) : (
    <Info size={18} className={styles.detailIcon} />
  );


  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={T_CERRAR_MODAL}>
          <XCircle size={20} />
        </button>

        {/* MODIFICACIÓN: Centrar título y usar logo de LinkedIn */}
        <div className={styles.modalHeader} style={{ justifyContent: 'center', textAlign: 'center' }}>
          {/* Contenedor con dimensiones explícitas y posición relativa para Image con 'fill' */}
          <div style={{ position: 'relative', width: '32px', height: '32px', marginRight: '0.5rem' }}>
             <Image 
                src={LINKEDIN_ICON_PATH} 
                alt="Icono de LinkedIn" 
                fill // Ocupa el 100% del contenedor padre
                style={{ objectFit: 'contain' }} // Mantiene proporciones sin estirar
                className={styles.headerIcon} 
                sizes="32px"
            />
          </div>
          <h2 className={styles.modalTitle}>{T_TITULO}</h2>
        </div>

        {/* ELIMINACIÓN: Se elimina la descripción (linkedInSenderModal.description) */}

        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <User size={16} /> {T_DESTINATARIO_LABEL}
            </span>
            <input
              type="text"
              value={editedConnectionName}
              onChange={(e) => setEditedConnectionName(e.target.value)}
              className={styles.inputField}
              placeholder={T_EJEMPLO_DESTINATARIO}
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <MessageCircle size={16} /> {T_CUERPO_MENSAJE_LABEL}
            </span>
            <textarea
              value={editedMessageBody}
              onChange={(e) => setEditedMessageBody(e.target.value)}
              rows={8}
              className={styles.inputField}
              placeholder={T_EJEMPLO_MENSAJE}
            />
          </label>
        </div>

        {/* Detalles originales (Textos traducidos) */}
        <details className={styles.originalDetails}>
          <summary className={styles.originalDetailsSummary}>
            <Info size={18} /> {T_VER_DETALLES}
            <ChevronDown size={18} className={styles.summaryChevron} />
          </summary>
          <div className={styles.originalDetailsContent}>
            <p className={styles.detailItem}>
              <strong>{T_DESTINATARIO_ORIGINAL}:</strong>{' '}
              {actionDetails?.recipient || T_NO_DISPONIBLE}
            </p>
            <p className={styles.detailItem}>
              <strong>{T_EXTRACTO_CUERPO_ORIGINAL}:</strong>{' '}
              {actionDetails?.message_sent ? (
                <>
                  {actionDetails.message_sent.substring(0, 150)}
                  {actionDetails.message_sent.length > 150 ? '...' : ''}
                </>
              ) : (
                T_NO_DISPONIBLE
              )}
            </p>
            {actionDetails?.status && (
              <p className={styles.detailItem}>
                {statusIcon}
                <strong>{T_ESTADO}:</strong>{' '}
                {actionDetails.status === 'sent' ? T_MENSAJE_ENVIADO : T_ERROR_ENVIO}
              </p>
            )}
          </div>
        </details>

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