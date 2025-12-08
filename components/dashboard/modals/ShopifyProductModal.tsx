'use client';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image'; // 👈 Importamos el componente Image
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
    Tag,
    FileText,
    Info,
    Link as LinkIcon,
    XCircle,
    ChevronDown,
    CheckCircle,
    XCircle as ErrorCircle,
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css';

// --- Interfaces ---

interface ActionDetails {
    product_id?: string;
    product_title?: string;
    admin_url?: string;
    status?: string;
    message?: string;
}

interface InitialArgs {
    name: string;
    price: number;
    description?: string;
}

interface ModalOutput {
    name: string;
    price: number;
    description?: string;
}

interface ShopifyProductModalProps {
    isOpen: boolean;
    onConfirm: (modifiedArgs: ModalOutput) => void;
    onCancel: () => void;
    actionDetails: ActionDetails;
    initialArgs?: InitialArgs;
}

// 📌 Ruta estática de la imagen de Shopify
const SHOPIFY_ICON_PATH = '/logos/shopify-white.png'; 

// --- Componente Principal ---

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

    // ESTILOS REPLICADOS DEL COMPONENTE ANTERIOR:
    const textColor = darkMode ? '#ffffff' : '#222222';
    const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5'; // Morado o Azul

    // Traducciones fijas para el componente:
    const T_TITULO = 'Crear Producto Shopify';
    const T_CERRAR_MODAL = 'Cerrar Modal';
    const T_NOMBRE_LABEL = 'Nombre del Producto (Requerido)';
    const T_PRECIO_LABEL = 'Precio de Venta (Requerido)';
    const T_DESCRIPCION_LABEL = 'Descripción Detallada (Requerida)';
    const P_DESCRIPCION = "Escribe la descripción de tu producto aquí...";
    const T_COMPLETAR_CAMPOS = 'Por favor, completa el Nombre, Precio y Descripción.';
    const T_VER_DETALLES = 'Ver detalles originales';
    const T_NOMBRE_ORIGINAL = 'Nombre Original';
    const T_PRECIO_ORIGINAL = 'Precio Original';
    const T_DESCRIPCION_FRAGMENTO = 'Descripción Original (Fragmento)';
    const T_ID_PRODUCTO = 'ID del Producto';
    const T_ESTADO = 'Estado';
    const T_MENSAJE = 'Mensaje';
    const T_VER_PRODUCTO = 'Ver en Shopify';
    const T_ABRIR_ENLACE = 'Abrir Enlace';
    const T_CONFIRMAR = 'Confirmar y Crear Producto';
    const T_CANCELAR = 'Cancelar';
    const T_NO_DISPONIBLE = 'No Disponible';
    const T_EXITO = t('common.success') || 'Éxito';
    const T_ERROR = t('common.error') || 'Error';


    // Estados para la edición de campos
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

    // Función de confirmación
    const handleConfirm = () => {
        // Validación traducida
        if (!editedName || parseFloat(editedPrice) <= 0 || !editedDescription) {
            alert(T_COMPLETAR_CAMPOS);
            return;
        }

        const modifiedArgs: ModalOutput = {
            name: editedName,
            price: parseFloat(editedPrice),
            description: editedDescription,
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
            <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
                <button className={styles.closeButton} onClick={onCancel} aria-label={T_CERRAR_MODAL}>
                    <XCircle size={20} />
                </button>

                {/* 🚨 MODIFICACIÓN DEL ENCABEZADO PARA CENTRADO ELEGANTE Y TAMAÑO GRANDE 🚨 */}
                <div 
                    className={styles.modalHeader} 
                    style={{ 
                        display: 'flex', 
                        flexDirection: 'column', // Apilar verticalmente icono y título
                        alignItems: 'center', // Centrado horizontal
                        justifyContent: 'center', 
                        textAlign: 'center',
                        paddingBottom: '1rem', // Añadir padding inferior para separación sutil
                    }}
                >
                    {/* Uso directo de Image con width/height y margin-bottom para elegancia */}
                    <Image 
                        src={SHOPIFY_ICON_PATH} 
                        alt="Icono de Shopify" 
                        width={48} // 👈 Aumentado a 48px
                        height={48} // 👈 Aumentado a 48px
                        className={styles.headerIcon}
                        style={{ marginBottom: '0.5rem' }} // Separación sutil
                    />
                    <h2 className={styles.modalTitle}>{T_TITULO}</h2>
                </div>

                {/* ELIMINACIÓN: Eliminada la descripción del modal (shopifyProductModal.description) */}

                <div className={styles.formSection}>
                    {/* CAMPO EDITABLE: Nombre del producto (traducido) */}
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <Tag size={16} /> {T_NOMBRE_LABEL}
                        </span>
                        <input
                            type="text"
                            value={editedName}
                            onChange={(e) => setEditedName(e.target.value)}
                            className={styles.inputField}
                        />
                    </label>

                    {/* CAMPO EDITABLE: Precio (traducido) */}
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <Tag size={16} /> {T_PRECIO_LABEL}
                        </span>
                        <input
                            type="number"
                            step="0.01"
                            value={editedPrice}
                            onChange={(e) => setEditedPrice(e.target.value)}
                            className={styles.inputField}
                        />
                    </label>

                    {/* CAMPO EDITABLE: Descripción (traducido) */}
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <FileText size={16} /> {T_DESCRIPCION_LABEL}
                        </span>
                        <textarea
                            value={editedDescription}
                            onChange={(e) => setEditedDescription(e.target.value)}
                            rows={5}
                            className={styles.inputField}
                            placeholder={P_DESCRIPCION}
                        />
                    </label>

                    {/* Detalles originales (colapsables traducidos) */}
                    <details className={styles.originalDetails}>
                        <summary className={styles.originalDetailsSummary}>
                            <Info size={18} /> {T_VER_DETALLES}
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.originalDetailsContent}>
                            <p className={styles.detailItem}>
                                <strong>{T_NOMBRE_ORIGINAL}:</strong>{' '}
                                {initialArgs?.name || T_NO_DISPONIBLE}
                            </p>
                            <p className={styles.detailItem}>
                                <strong>{T_PRECIO_ORIGINAL}:</strong>{' '}
                                {initialArgs?.price?.toFixed(2) || T_NO_DISPONIBLE}
                            </p>
                            {initialArgs?.description && (
                                <p className={styles.detailItem}>
                                    <FileText size={16} className={styles.detailIcon} />
                                    <strong>{T_DESCRIPCION_FRAGMENTO}:</strong>{' '}
                                    {initialArgs.description.substring(0, 150)}
                                    {initialArgs.description.length > 150 ? '...' : ''}
                                </p>
                            )}
                            {actionDetails.product_id && (
                                <p className={styles.detailItem}>
                                    <strong>{T_ID_PRODUCTO}:</strong> {actionDetails.product_id}
                                </p>
                            )}
                            {actionDetails.status && (
                                <p className={styles.detailItem}>
                                    {statusIcon}
                                    <strong>{T_ESTADO}:</strong>{' '}
                                    {actionDetails.status === 'success' ? T_EXITO : T_ERROR}
                                </p>
                            )}
                            {actionDetails.message && (
                                <p className={styles.detailItem}>
                                    <strong>{T_MENSAJE}:</strong> {actionDetails.message}
                                </p>
                            )}
                            {actionDetails.admin_url && (
                                <p className={styles.detailItem}>
                                    <LinkIcon size={16} className={styles.detailIcon} />
                                    <strong>{T_VER_PRODUCTO}:</strong>{' '}
                                    <a
                                        href={actionDetails.admin_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className={styles.actionLink}
                                    >
                                        {T_ABRIR_ENLACE}
                                    </a>
                                </p>
                            )}
                        </div>
                    </details>
                </div>

                {/* Botones de acción del modal con estilos replicados (traducidos) */}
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