'use client';

import React, { useRef } from 'react';
import Image from 'next/image'; // 👈 Importamos el componente Image
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
    Tag, // Para nombre/ID de producto
    Info, // Para detalles generales
    CheckCircle, // Para éxito
    XCircle as ErrorCircle, // Para error
    ArrowRight, // Para indicar cambio de precio
    XCircle, // Para botón de cerrar
    DollarSign, // Se mantiene para íconos de detalle
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css';// Importa el CSS Module

interface ActionDetails {
    product_id: string;
    product_title?: string;
    old_price: string; // O number, según cómo lo devuelva tu API
    new_price: string; // O number
    status?: string;
    message?: string;
}

interface InitialArgs {
    product_id: string;
    new_price: number;
}

interface ShopifyProductPriceModalProps {
    isOpen: boolean;
    onConfirm: (modifiedArgs: InitialArgs) => void;
    onCancel: () => void;
    actionDetails: ActionDetails;
    initialArgs?: InitialArgs;
}

// 📌 Ruta estática de la imagen de Shopify
const SHOPIFY_ICON_PATH = '/logos/shopify-white.png'; 

export default function ShopifyProductPriceModal({
    isOpen,
    onConfirm,
    onCancel,
    actionDetails,
    initialArgs,
}: ShopifyProductPriceModalProps) {
    const modalRef = useRef<HTMLDivElement>(null);

    if (!isOpen) return null;

    const { darkMode } = useDarkMode();
    const { t } = useLanguage();

    // === REPLICACIÓN DE VARIABLES DE ESTILO ===
    const textColor = darkMode ? '#ffffff' : '#222222';
    const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
    // ==========================================
    
    // Traducciones fijas para el componente:
    const T_TITULO = 'Actualización de Precio';
    const T_CERRAR_MODAL = 'Cerrar Modal';
    const T_PRODUCTO = ' Producto';
    const T_ID_PRODUCTO = ' ID del Producto';
    const T_PRECIO_ANTERIOR = ' Precio Anterior';
    const T_PRECIO_NUEVO = ' Nuevo Precio';
    const T_ESTADO = 'Estado';
    const T_MENSAJE = 'Mensaje';
    const T_CONFIRMAR = 'Confirmar';
    const T_CANCELAR = 'Cancelar';
    const T_PRODUCTO_DESCONOCIDO = t('shopifyModals.unknownProduct') || 'Producto Desconocido';
    const T_NO_DISPONIBLE = 'No Disponible';
    const T_EXITO = t('common.success') || 'Éxito';
    const T_ERROR = t('common.error') || 'Error';


    const productName = actionDetails.product_title || initialArgs?.product_id || T_PRODUCTO_DESCONOCIDO;

    // La función onConfirm simplemente pasa los initialArgs originales
    const handleConfirm = () => {
        onConfirm(initialArgs!); // Aseguramos que initialArgs no sea null
    };

    const statusIcon = actionDetails.status === 'success' ? (
        <CheckCircle size={18} className={styles.successIcon} />
    ) : actionDetails.status === 'error' ? (
        <ErrorCircle size={18} className={styles.errorIcon} />
    ) : null;

    return (
        <div className={styles.modalOverlay}>
            <div className={styles.modalContent} ref={modalRef}>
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

                {/* ELIMINACIÓN: Eliminada la descripción (shopifyProductPriceModal.description) */}

                {/* Sección de detalles de la acción (no editable) */}
                <div className={styles.detailsSection}>
                    <p className={styles.detailItem}>
                        <Tag size={16} className={styles.detailIcon} />
                        <strong>{T_PRODUCTO}:</strong> {productName}
                    </p>
                    <p className={styles.detailItem}>
                        <Info size={16} className={styles.detailIcon} />
                        <strong>{T_ID_PRODUCTO}:</strong> {actionDetails.product_id || T_NO_DISPONIBLE}
                    </p>
                    <p className={styles.detailItem}>
                        <DollarSign size={16} className={styles.detailIcon} />
                        <strong>{T_PRECIO_ANTERIOR}:</strong>{' '}
                        {actionDetails.old_price !== undefined ? actionDetails.old_price : T_NO_DISPONIBLE}
                    </p>
                    <p className={styles.detailItem}>
                        <ArrowRight size={16} className={styles.detailIcon} />
                        <strong>{T_PRECIO_NUEVO}:</strong>{' '}
                        {actionDetails.new_price !== undefined ? actionDetails.new_price : T_NO_DISPONIBLE}
                    </p>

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