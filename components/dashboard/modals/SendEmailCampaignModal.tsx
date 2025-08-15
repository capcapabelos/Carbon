'use client';

import { useState, useRef, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
    Send, Users, PenTool, XCircle, Info, ChevronDown, ShoppingBag,
    Target, Percent, Goal, BookOpen, ListOrdered
} from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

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

export default function SendEmailCampaignModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: SendEmailCampaignModalProps) {
    const modalRef = useRef<HTMLDivElement>(null);
    if (!isOpen) return null;

    const { darkMode } = useDarkMode();

    const defaultTo = "Clientes que abandonaron el carrito";
    const defaultCampaignType = "Recuperación de Carrito";

    const generateSubject = (args: InitialArgs | undefined) => {
        if (args?.subject) return args.subject;
        if (args?.campaign_goal && args?.offer_details) {
            return `¡Una oferta especial para ${args.target_segment || 'ti'}! ${args.offer_details} para tu ${args.campaign_goal}`;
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

        if (args?.campaign_goal && args?.offer_details && args?.target_segment) {
            generatedBody += `Hola ${args.target_segment || 'cliente'}!\n\n`;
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

            // --- Carga de valores para los nuevos estados de Win-Back ---
            setEditedReasonForInactivity(initialArgs.reason_for_inactivity || '');
            setEditedNewOfferOrFeature(initialArgs.new_offer_or_feature || '');
        }
    }, [initialArgs, t]);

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
        
        // --- Mapeo de los nuevos campos de Win-Back ---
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
                <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal') || 'Cerrar'}>
                    <XCircle size={20} />
                </button>

                <div className={styles.modalHeader}>
                    <Send size={32} className={styles.headerIcon} />
                    <h2 className={styles.modalTitle}>{t('sendEmailCampaignModal.title') || 'Confirmar Envío de Email/Campaña'}</h2>
                </div>

                <p className={styles.modalDescription}>
                    {t('sendEmailCampaignModal.description') || 'Por favor, revisa el contenido del email antes de enviarlo a tu audiencia.'}
                </p>

                <div className={styles.formSection}>
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><Users size={16} /> {t('sendEmailCampaignModal.toLabel') || 'Destinatarios'}</span>
                        <input type="text" value={editedTo} onChange={(e) => setEditedTo(e.target.value)} className={styles.inputField} placeholder="Clientes de Carrito Abandonado" />
                    </label>
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><Info size={16} /> {t('sendEmailCampaignModal.campaignTypeLabel') || 'Tipo de Campaña'}</span>
                        <input type="text" value={editedCampaignType} onChange={(e) => setEditedCampaignType(e.target.value)} className={styles.inputField} placeholder="Recuperación de Carrito" />
                    </label>
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><PenTool size={16} /> {t('sendEmailCampaignModal.subjectLabel') || 'Asunto'}</span>
                        <input type="text" value={editedSubject} onChange={(e) => setEditedSubject(e.target.value)} className={styles.inputField} />
                    </label>
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><PenTool size={16} /> {t('sendEmailCampaignModal.bodyLabel') || 'Cuerpo del Email'}</span>
                        <textarea value={editedBody} onChange={(e) => setEditedBody(e.target.value)} rows={8} className={styles.inputField} />
                    </label>

                    <details className={styles.detailsSection} open={isGeneralCampaignDetailsOpen}>
                        <summary className={styles.detailsSummary}>
                            <Goal size={18} /> {t('sendEmailCampaignModal.generalCampaignDetails') || 'Detalles de Campaña General (Opcional)'}
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.detailsContent}>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><Goal size={16} /> {t('sendEmailCampaignModal.campaignGoalLabel') || 'Objetivo de la Campaña'}</span>
                                <input type="text" value={editedCampaignGoal} onChange={(e) => setEditedCampaignGoal(e.target.value)} className={styles.inputField} placeholder="Ej: Aumentar ventas, Fidelizar clientes" />
                            </label>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><Percent size={16} /> {t('sendEmailCampaignModal.offerDetailsLabel') || 'Detalles de la Oferta'}</span>
                                <input type="text" value={editedOfferDetails} onChange={(e) => setEditedOfferDetails(e.target.value)} className={styles.inputField} placeholder="Ej: 20% de descuento, Envío gratis" />
                            </label>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><Target size={16} /> {t('sendEmailCampaignModal.targetSegmentLabel') || 'Segmento Objetivo'}</span>
                                <input type="text" value={editedTargetSegment} onChange={(e) => setEditedTargetSegment(e.target.value)} className={styles.inputField} placeholder="Ej: Clientes inactivos, Nuevos suscriptores" />
                            </label>
                            {/* --- NUEVOS CAMPOS para Win-Back --- */}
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

                    <details className={styles.detailsSection} open={isNewsletterDetailsOpen}>
                        <summary className={styles.detailsSummary}>
                            <BookOpen size={18} /> {t('sendEmailCampaignModal.newsletterDetails') || 'Detalles de Newsletter (Opcional)'}
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.detailsContent}>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><BookOpen size={16} /> {t('sendEmailCampaignModal.topicLabel') || 'Tema de la Newsletter'}</span>
                                <input type="text" value={editedTopic} onChange={(e) => setEditedTopic(e.target.value)} className={styles.inputField} placeholder="Ej: Últimas noticias, Guía de inicio" />
                            </label>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><ListOrdered size={16} /> {t('sendEmailCampaignModal.keyPointsLabel') || 'Puntos Clave (separados por línea)'}</span>
                                <textarea value={editedKeyPoints} onChange={(e) => setEditedKeyPoints(e.target.value)} rows={4} className={styles.inputField} placeholder="Ej: &#10;- Novedad 1&#10;- Dato importante&#10;- Próximo evento" />
                            </label>
                        </div>
                    </details>

                    <details className={styles.detailsSection} open={isProductFlowDetailsOpen}>
                        <summary className={styles.detailsSummary}>
                            <ShoppingBag size={18} /> {t('sendEmailCampaignModal.productFlowDetails') || 'Detalles de Producto/Carrito (Opcional)'}
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.detailsContent}>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><ShoppingBag size={16} /> {t('sendEmailCampaignModal.productNameLabel') || 'Nombre del Producto'}</span>
                                <input type="text" value={editedProductName} onChange={(e) => setEditedProductName(e.target.value)} className={styles.inputField} placeholder="Ej: Zapatillas deportivas, Libro, etc." />
                            </label>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}><Percent size={16} /> {t('sendEmailCampaignModal.discountOfferLabel') || 'Oferta de Descuento'}</span>
                                <input type="text" value={editedDiscountOffer} onChange={(e) => setEditedDiscountOffer(e.target.value)} className={styles.inputField} placeholder="Ej: 10%, Envío gratis" />
                            </label>
                            <label className={styles.formLabel}>
                                <span className={styles.labelTitle}>
                                    <Info size={16} /> {t('sendEmailCampaignModal.urgencyFactorLabel') || 'Añadir Urgencia'}
                                    <input type="checkbox" checked={editedUrgencyFactor} onChange={(e) => setEditedUrgencyFactor(e.target.checked)} className={styles.checkboxField} />
                                </span>
                            </label>
                        </div>
                    </details>

                    <details className={styles.originalDetails} open>
                        <summary className={styles.originalDetailsSummary}>
                            <Info size={18} /> {t('sendEmailCampaignModal.originalDetails') || 'Ver detalles originales (De la IA)'}
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.originalDetailsContent}>
                            <p className={styles.detailItem}><strong>{t('sendEmailCampaignModal.originalTo') || 'Destinatarios Originales'}:</strong> {actionDetails.to || initialArgs?.to || 'No disponible'}</p>
                            <p className={styles.detailItem}><strong>{t('sendEmailCampaignModal.originalSubject') || 'Asunto Original'}:</strong> {actionDetails.subject || initialArgs?.subject || 'No disponible'}</p>
                            <p className={styles.detailItem}><strong>{t('sendEmailCampaignModal.originalBody') || 'Cuerpo Original'}:</strong> {actionDetails.body || initialArgs?.body || 'No disponible'}</p>
                            <p className={styles.detailItem}><strong>{t('sendEmailCampaignModal.originalCampaignType') || 'Tipo de Campaña Original'}:</strong> {actionDetails.campaignType || initialArgs?.campaignType || 'No disponible'}</p>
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
                            {actionDetails.message && <p className={styles.detailItem}><strong>{t('common.message') || 'Mensaje'}:</strong> {actionDetails.message}</p>}
                        </div>
                    </details>
                </div>

                <div className={styles.modalActions}>
                    <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>{t('common.cancelButton') || 'Cancelar'}</button>
                    <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>{t('common.confirmButton') || 'Confirmar'}</button>
                </div>
            </div>
        </div>
    );
}