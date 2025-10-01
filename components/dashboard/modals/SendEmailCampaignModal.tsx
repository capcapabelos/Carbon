'use client';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
    Users, PenTool, XCircle, Info, ChevronDown, ShoppingBag,
    Target, Percent, Goal, BookOpen, ListOrdered
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css';

interface ActionDetails {
    to?: string;
    subject?: string;
    body?: string;
    campaignType?: string;
    discount_offer?: string;
    product_name?: string;
    urgency_factor?: boolean;
    message?: string;
    campaign_goal?: string;
    offer_details?: string;
    target_segment?: string;
    topic?: string;
    key_points?: string | string[];
    reason_for_inactivity?: string;
    new_offer_or_feature?: string;
}

interface InitialArgs {
    to?: string;
    subject?: string;
    body?: string;
    campaignType?: string;
    discount_offer?: string;
    product_name?: string;
    urgency_factor?: boolean;
    campaign_goal?: string;
    offer_details?: string;
    target_segment?: string;
    topic?: string;
    key_points?: string | string[];
    product_purchased?: string;
    reason_for_inactivity?: string;
    new_offer_or_feature?: string;
}

interface SendEmailCampaignModalProps {
    isOpen: boolean;
    onConfirm: (modifiedArgs: InitialArgs) => void;
    onCancel: () => void;
    actionDetails: ActionDetails;
    initialArgs?: InitialArgs;
    t: (key: string, options?: Record<string, any>) => string;
}

// 📌 Rutas estáticas
const GMAIL_ICON_PATH = '/logos/gmail.png'; 
const T_CONFIRMAR = 'Confirmar';
const T_CANCELAR = 'Cancelar';

export default function SendEmailCampaignModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: SendEmailCampaignModalProps) {
    const modalRef = useRef<HTMLDivElement>(null);
    if (!isOpen) return null;

    const { darkMode } = useDarkMode();

    // === REPLICACIÓN DE VARIABLES DE ESTILO ===
    const textColor = darkMode ? '#ffffff' : '#222222';
    const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
    // ==========================================

    // Traducciones fijas para el componente (CORRECCIÓN APLICADA AQUÍ):
    const T_TITULO = ' Campaña de Email';
    const T_CERRAR_MODAL = 'Cerrar Modal'; // 👈 ¡CORREGIDO!
    const T_NO_DISPONIBLE = 'No disponible';

    const defaultTo = "Clientes que abandonaron el carrito";
    const defaultCampaignType = "Recuperación de Carrito";

    const generateSubject = (args: InitialArgs | undefined) => {
        if (args?.subject) return args.subject;
        
        const targetSegment = args?.target_segment || 'ti';
        
        if (args?.campaign_goal && args?.offer_details) {
            return `¡Una oferta especial para ${targetSegment}! ${args.offer_details} para ${args.campaign_goal}`;
        }
        if (args?.topic) {
            return `Novedades sobre: ${args.topic}`;
        }
        if (args?.reason_for_inactivity || args?.new_offer_or_feature) {
             return `Te extrañamos. ¡Tenemos algo para ti!`;
        }
        const productNameOrPurchased = args?.product_name || args?.product_purchased;
        if (args?.discount_offer || productNameOrPurchased) {
            return `¡No te olvides de tu carrito! 🛒 Descuento del ${args.discount_offer || ''} te espera`;
        }
        return "¡Revisa esta información importante!";
    };

    const generateBody = (args: InitialArgs | undefined) => {
        if (args?.body) return args.body;

        let generatedBody = '';
        
        const targetSegment = args?.target_segment || 'cliente';
        
        if (args?.campaign_goal && args?.offer_details && args?.target_segment) {
            generatedBody += `Hola ${targetSegment}!\n\n`;
            generatedBody += `Tenemos una noticia emocionante para ayudarte a ${args.campaign_goal}. Queremos ofrecerte **${args.offer_details}**.\n\n`;
            generatedBody += `Haz clic aquí para aprovecharla: [Enlace a tu oferta]\n\n`;
        } else if (args?.topic || args?.key_points) {
            generatedBody += `Estimado suscriptor,\n\n`;
            generatedBody += `En este boletín, te ponemos al día sobre **${args.topic || 'nuestras últimas novedades'}**.\n\n`;
            const keyPointsContent = Array.isArray(args.key_points)
                ? args.key_points.join('\n').trim()
                : (typeof args.key_points === 'string' ? args.key_points.trim() : '');
            if (keyPointsContent) {
                generatedBody += `Aquí te dejamos los puntos clave:\n${keyPointsContent.split('\n').map(p => `- ${p}`).join('\n')}\n\n`;
            }
            generatedBody += `Para más detalles, visita nuestra web: [Enlace a tu Blog/Web]\n\n`;
        } else if (args?.reason_for_inactivity || args?.new_offer_or_feature) {
             generatedBody += `¡Hola!\n\nHemos notado que ha pasado un tiempo desde tu última interacción. Queremos reconectar contigo y ofrecerte algo especial.`;
             if (args.reason_for_inactivity) {
                 generatedBody += ` Sabemos que la inactividad puede ser por varias razones, como "${args.reason_for_inactivity}".`;
             }
             if (args.new_offer_or_feature) {
                 generatedBody += ` Para animarte a volver, te presentamos **${args.new_offer_or_feature}**.`;
             }
             generatedBody += `\n\nEsperamos verte pronto.\n\nSaludos,\nEl equipo.`;
        } else {
            const productNameOrPurchased = args?.product_name || args?.product_purchased;
            generatedBody += `Hola!\n\nParece que dejaste algunos artículos interesantes en tu carrito. `;
            if (productNameOrPurchased && productNameOrPurchased !== '[Producto en Carrito]') {
                generatedBody += `Vimos que te interesaba nuestro ${productNameOrPurchased}.`;
            } else {
                generatedBody += `Nos encantaría que completaras tu compra.`;
            }
            if (args?.discount_offer) {
                generatedBody += ` Para ayudarte a decidirte, queremos ofrecerte un **${args.discount_offer}** de descuento en tu pedido.`;
            }
            generatedBody += `\n\nHaz clic aquí para finalizar tu compra: [Enlace al carrito de compras]\n\n`;
        }

        if (args?.urgency_factor) {
            generatedBody += `¡Date prisa! Esta oferta es válida por tiempo limitado (24 horas). `;
        }

        generatedBody += `\n\nSaludos,\nEl equipo.`;
        return generatedBody;
    };

    // --- Estados del Modal ---
    const [editedTo, setEditedTo] = useState(initialArgs?.to || defaultTo);
    const [editedCampaignType, setEditedCampaignType] = useState(initialArgs?.campaignType || defaultCampaignType);
    const [editedSubject, setEditedSubject] = useState(generateSubject(initialArgs));
    const [editedBody, setEditedBody] = useState(generateBody(initialArgs));

    const [editedCampaignGoal, setEditedCampaignGoal] = useState(initialArgs?.campaign_goal || '');
    const [editedOfferDetails, setEditedOfferDetails] = useState(initialArgs?.offer_details || '');
    const [editedTargetSegment, setEditedTargetSegment] = useState(initialArgs?.target_segment || '');

    const [editedTopic, setEditedTopic] = useState(initialArgs?.topic || '');
    const [editedKeyPoints, setEditedKeyPoints] = useState(
        Array.isArray(initialArgs?.key_points)
            ? initialArgs.key_points.join('\n')
            : (initialArgs?.key_points || '')
    );

    const [editedProductName, setEditedProductName] = useState(initialArgs?.product_name || initialArgs?.product_purchased || '');
    const [editedDiscountOffer, setEditedDiscountOffer] = useState(initialArgs?.discount_offer || '');
    const [editedUrgencyFactor, setEditedUrgencyFactor] = useState(initialArgs?.urgency_factor || false);
    
    // --- NUEVOS estados para Win-Back ---
    const [editedReasonForInactivity, setEditedReasonForInactivity] = useState(initialArgs?.reason_for_inactivity || '');
    const [editedNewOfferOrFeature, setEditedNewOfferOrFeature] = useState(initialArgs?.new_offer_or_feature || '');

    useEffect(() => {
        if (initialArgs) {
            setEditedTo(initialArgs.to || defaultTo);
            setEditedCampaignType(initialArgs.campaignType || defaultCampaignType);
            setEditedSubject(generateSubject(initialArgs));
            setEditedBody(generateBody(initialArgs));
            setEditedCampaignGoal(initialArgs.campaign_goal || '');
            setEditedOfferDetails(initialArgs.offer_details || '');
            setEditedTargetSegment(initialArgs.target_segment || '');
            
            setEditedTopic(initialArgs.topic || '');
            setEditedKeyPoints(
                Array.isArray(initialArgs.key_points) ? initialArgs.key_points.join('\n') : (initialArgs.key_points || '')
            );
            
            setEditedProductName(initialArgs.product_name || initialArgs.product_purchased || '');
            setEditedDiscountOffer(initialArgs.discount_offer || '');
            setEditedUrgencyFactor(initialArgs.urgency_factor || false);

            setEditedReasonForInactivity(initialArgs.reason_for_inactivity || '');
            setEditedNewOfferOrFeature(initialArgs.new_offer_or_feature || '');
        }
    }, [initialArgs]);

    const handleConfirm = () => {
        const modifiedArgs: InitialArgs = {};

        if (editedTo.trim()) modifiedArgs.to = editedTo.trim();
        if (editedSubject.trim()) modifiedArgs.subject = editedSubject.trim();
        if (editedBody.trim()) modifiedArgs.body = editedBody.trim();
        if (editedCampaignType.trim()) modifiedArgs.campaignType = editedCampaignType.trim();

        if (editedCampaignGoal.trim()) modifiedArgs.campaign_goal = editedCampaignGoal.trim();
        if (editedOfferDetails.trim()) modifiedArgs.offer_details = editedOfferDetails.trim();
        if (editedTargetSegment.trim()) modifiedArgs.target_segment = editedTargetSegment.trim();

        if (editedTopic.trim()) modifiedArgs.topic = editedTopic.trim();
        const keyPointsArray = editedKeyPoints.split('\n').filter(p => p.trim() !== '');
        if (keyPointsArray.length > 0) {
            modifiedArgs.key_points = keyPointsArray;
        }

        if (editedProductName.trim()) {
            modifiedArgs.product_purchased = editedProductName.trim();
        }
        
        if (initialArgs?.product_name?.trim()) {
            modifiedArgs.product_name = initialArgs.product_name.trim();
        }

        if (editedDiscountOffer.trim()) modifiedArgs.discount_offer = editedDiscountOffer.trim();
        if (editedUrgencyFactor) modifiedArgs.urgency_factor = editedUrgencyFactor;
        
        if (editedReasonForInactivity.trim()) modifiedArgs.reason_for_inactivity = editedReasonForInactivity.trim();
        if (editedNewOfferOrFeature.trim()) modifiedArgs.new_offer_or_feature = editedNewOfferOrFeature.trim();

        onConfirm(modifiedArgs);
    };

    const isGeneralCampaignDetailsOpen = Boolean(initialArgs?.campaign_goal || initialArgs?.offer_details || initialArgs?.target_segment || initialArgs?.reason_for_inactivity || initialArgs?.new_offer_or_feature);
    const isNewsletterDetailsOpen = Boolean(initialArgs?.topic || initialArgs?.key_points);
    const isProductFlowDetailsOpen = Boolean(initialArgs?.product_name || initialArgs?.product_purchased || initialArgs?.discount_offer || initialArgs?.urgency_factor);

    return (
        <div className={styles.modalOverlay}>
            <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
                <button className={styles.closeButton} onClick={onCancel} aria-label={T_CERRAR_MODAL}>
                    <XCircle size={20} />
                </button>

                {/* MODIFICACIÓN: Centrar título y usar logo de Gmail */}
                <div className={styles.modalHeader} style={{ justifyContent: 'center', textAlign: 'center' }}>
                    {/* Contenedor con dimensiones explícitas y posición relativa para Image con 'fill' */}
                    <div style={{ position: 'relative', width: '32px', height: '32px', marginRight: '0.5rem' }}>
                        <Image 
                            src={GMAIL_ICON_PATH} 
                            alt="Icono de Gmail" 
                            fill 
                            style={{ objectFit: 'contain' }} 
                            className={styles.headerIcon} 
                            sizes="32px"
                        />
                    </div>
                    <h2 className={styles.modalTitle}>{T_TITULO}</h2>
                </div>

                {/* ELIMINACIÓN: Se elimina la descripción del modal (sendEmailCampaignModal.description) */}

                <div className={styles.formSection}>
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><Users size={16} /> Destinatarios</span>
                        <input type="text" value={editedTo} onChange={(e) => setEditedTo(e.target.value)} className={styles.inputField} placeholder="Clientes de Carrito Abandonado" />
                    </label>
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><Info size={16} /> Tipo de Campaña</span>
                        <input type="text" value={editedCampaignType} onChange={(e) => setEditedCampaignType(e.target.value)} className={styles.inputField} placeholder="Recuperación de Carrito" />
                    </label>
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><PenTool size={16} /> Asunto</span>
                        <input type="text" value={editedSubject} onChange={(e) => setEditedSubject(e.target.value)} className={styles.inputField} />
                    </label>
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><PenTool size={16} /> Cuerpo del Email</span>
                        <textarea value={editedBody} onChange={(e) => setEditedBody(e.target.value)} rows={8} className={styles.inputField} />
                    </label>

                    {/* SECCIÓN: Detalles de Campaña General (traducido) */}
                    <details className={styles.detailsSection} open={isGeneralCampaignDetailsOpen}>
                        <summary className={styles.detailsSummary}>
                            <Goal size={18} /> Detalles de Campaña General (Opcional)
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.detailsContent}>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><Goal size={16} /> Objetivo de la Campaña</span>
                                <input type="text" value={editedCampaignGoal} onChange={(e) => setEditedCampaignGoal(e.target.value)} className={styles.inputField} placeholder="Ej: Aumentar ventas, Fidelizar clientes" />
                            </label>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><Percent size={16} /> Detalles de la Oferta</span>
                                <input type="text" value={editedOfferDetails} onChange={(e) => setEditedOfferDetails(e.target.value)} className={styles.inputField} placeholder="Ej: 20% de descuento, Envío gratis" />
                            </label>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><Target size={16} /> Segmento Objetivo</span>
                                <input type="text" value={editedTargetSegment} onChange={(e) => setEditedTargetSegment(e.target.value)} className={styles.inputField} placeholder="Ej: Clientes inactivos, Nuevos suscriptores" />
                            </label>
                            {/* --- CAMPOS Win-Back (traducido) --- */}
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><Info size={16} /> Razón de la Inactividad</span>
                                <input type="text" value={editedReasonForInactivity} onChange={(e) => setEditedReasonForInactivity(e.target.value)} className={styles.inputField} placeholder="Ej: 'hace tiempo que no compra'" />
                            </label>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><Percent size={16} /> Nueva Oferta o Característica</span>
                                <input type="text" value={editedNewOfferOrFeature} onChange={(e) => setEditedNewOfferOrFeature(e.target.value)} className={styles.inputField} placeholder="Ej: '20% de descuento', 'Nuevo producto'" />
                            </label>
                        </div>
                    </details>

                    {/* SECCIÓN: Detalles de Newsletter (traducido) */}
                    <details className={styles.detailsSection} open={isNewsletterDetailsOpen}>
                        <summary className={styles.detailsSummary}>
                            <BookOpen size={18} /> Detalles de Newsletter (Opcional)
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.detailsContent}>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><BookOpen size={16} /> Tema de la Newsletter</span>
                                <input type="text" value={editedTopic} onChange={(e) => setEditedTopic(e.target.value)} className={styles.inputField} placeholder="Ej: Últimas noticias, Guía de inicio" />
                            </label>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><ListOrdered size={16} /> Puntos Clave (separados por línea)</span>
                                <textarea value={editedKeyPoints} onChange={(e) => setEditedKeyPoints(e.target.value)} rows={4} className={styles.inputField} placeholder="Ej: &#10;- Novedad 1&#10;- Dato importante&#10;- Próximo evento" />
                            </label>
                        </div>
                    </details>

                    {/* SECCIÓN: Detalles de Producto/Carrito (traducido) */}
                    <details className={styles.detailsSection} open={isProductFlowDetailsOpen}>
                        <summary className={styles.detailsSummary}>
                            <ShoppingBag size={18} /> Detalles de Producto/Carrito (Opcional)
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.detailsContent}>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><ShoppingBag size={16} /> Nombre del Producto</span>
                                <input type="text" value={editedProductName} onChange={(e) => setEditedProductName(e.target.value)} className={styles.inputField} placeholder="Ej: Zapatillas deportivas, Libro, etc." />
                            </label>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><Percent size={16} /> Oferta de Descuento</span>
                                <input type="text" value={editedDiscountOffer} onChange={(e) => setEditedDiscountOffer(e.target.value)} className={styles.inputField} placeholder="Ej: 10%, Envío gratis" />
                            </label>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}>
                                    <Info size={16} /> Añadir Urgencia
                                    <input type="checkbox" checked={editedUrgencyFactor} onChange={(e) => setEditedUrgencyFactor(e.target.checked)} className={styles.checkboxField} />
                                </span>
                            </label>
                        </div>
                    </details>

                    {/* SECCIÓN: Detalles Originales (traducido) */}
                    <details className={styles.originalDetails} open>
                        <summary className={styles.originalDetailsSummary}>
                            <Info size={18} /> Ver detalles originales
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.originalDetailsContent}>
                            <p className={styles.detailItem}><strong>Destinatarios Originales:</strong> {actionDetails.to || initialArgs?.to || T_NO_DISPONIBLE}</p>
                            <p className={styles.detailItem}><strong>Asunto Original:</strong> {actionDetails.subject || initialArgs?.subject || T_NO_DISPONIBLE}</p>
                            <p className={styles.detailItem}><strong>Cuerpo Original:</strong> {actionDetails.body || initialArgs?.body || T_NO_DISPONIBLE}</p>
                            <p className={styles.detailItem}><strong>Tipo de Campaña Original:</strong> {actionDetails.campaignType || initialArgs?.campaignType || T_NO_DISPONIBLE}</p>
                            {initialArgs?.campaign_goal && <p className={styles.detailItem}><strong>Objetivo de Campaña (IA):</strong> {initialArgs.campaign_goal}</p>}
                            {initialArgs?.offer_details && <p className={styles.detailItem}><strong>Detalles de Oferta (IA):</strong> {initialArgs.offer_details}</p>}
                            {initialArgs?.target_segment && <p className={styles.detailItem}><strong>Segmento Objetivo (IA):</strong> {initialArgs.target_segment}</p>}
                            {initialArgs?.topic && <p className={styles.detailItem}><strong>Tema de Newsletter (IA):</strong> {initialArgs.topic}</p>}
                            {initialArgs?.key_points && <p className={styles.detailItem}><strong>Puntos Clave (IA):</strong> {Array.isArray(initialArgs.key_points) ? initialArgs.key_points.join(', ') : initialArgs.key_points}</p>}
                            {initialArgs?.product_name && <p className={styles.detailItem}><strong>Producto (IA):</strong> {initialArgs.product_name}</p>}
                            {initialArgs?.discount_offer && <p className={styles.detailItem}><strong>Descuento (IA):</strong> {initialArgs.discount_offer}</p>}
                            {initialArgs?.urgency_factor && <p className={styles.detailItem}><strong>Factor de Urgencia (IA):</strong> Sí</p>}
                            {initialArgs?.product_purchased && <p className={styles.detailItem}><strong>Producto Comprado (IA):</strong> {initialArgs.product_purchased}</p>}
                            {initialArgs?.reason_for_inactivity && <p className={styles.detailItem}><strong>Razón Inactividad (IA):</strong> {initialArgs.reason_for_inactivity}</p>}
                            {initialArgs?.new_offer_or_feature && <p className={styles.detailItem}><strong>Nueva Oferta (IA):</strong> {initialArgs.new_offer_or_feature}</p>}
                            {actionDetails.message && <p className={styles.detailItem}><strong>Mensaje:</strong> {actionDetails.message}</p>}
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
                            background: saveButtonColor, 
                            color: '#ffffff', 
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
                            background: 'transparent', 
                            color: textColor, 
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