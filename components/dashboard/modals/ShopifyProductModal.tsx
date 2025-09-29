import React, { useState, useEffect, useRef } from 'react'
import { useDarkMode } from '@/context/DarkModeContext'
import { useLanguage } from '@/context/LanguageContext'
import {
    ShoppingCart,
    Tag,
    FileText,
    Image as ImageIcon,
    Info,
    Link as LinkIcon,
    XCircle,
    ChevronDown,
    CheckCircle,
    XCircle as ErrorCircle,
    Loader2,
} from 'lucide-react'
import imageCompression from 'browser-image-compression' 
import styles from '@/styles/modals/ShopifyProductModal.module.css'

interface ActionDetails {
    product_id?: string
    product_title?: string
    admin_url?: string
    status?: string
    message?: string
}

// Interfaz que el modal recibe (puede incluir Base64 para previsualización)
interface InitialArgs {
    name: string
    price: number
    description?: string
    // La Base64 se usa aquí solo para cargar el estado inicial si la hay
    image_base64?: string 
}

// Interfaz que el modal devuelve a su ORQUESTADOR
interface ModalOutput {
    name: string
    price: number
    description?: string
    // 💡 PROPIEDAD AUXILIAR QUE LLEVA EL BASE64 FUERA DEL CONTEXTO DE LA IA
    __aux_image_base64_payload__?: string 
}

interface ShopifyProductModalProps {
    isOpen: boolean
    onConfirm: (modifiedArgs: ModalOutput) => void 
    onCancel: () => void
    actionDetails: ActionDetails
    initialArgs?: InitialArgs
}

export default function ShopifyProductModal({
    isOpen,
    onConfirm,
    onCancel,
    actionDetails,
    initialArgs,
}: ShopifyProductModalProps) {
    const modalRef = useRef<HTMLDivElement>(null)
    if (!isOpen) return null

    const { darkMode } = useDarkMode()
    const { t } = useLanguage()

    const [editedName, setEditedName] = useState(initialArgs?.name || '')
    const [editedPrice, setEditedPrice] = useState(initialArgs?.price?.toString() || '')
    const [editedDescription, setEditedDescription] = useState(initialArgs?.description || '')
    const [imagePreviewUrl, setImagePreviewUrl] = useState(initialArgs?.image_base64 || '')
    const [isCompressing, setIsCompressing] = useState(false) 

    useEffect(() => {
        if (initialArgs) {
            setEditedName(initialArgs.name || '')
            setEditedPrice(initialArgs.price?.toString() || '')
            setEditedDescription(initialArgs.description || '')
            setImagePreviewUrl(initialArgs.image_base64 || '')
        }
    }, [initialArgs])

    // Lógica de compresión de imagen (mantenida como buena práctica)
    const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        if (!file) return

        if (!file.type.startsWith('image/')) {
            alert(t('shopifyProductModal.errorFileFormat') || 'Por favor, selecciona un archivo de imagen válido.')
            return
        }

        setIsCompressing(true)

        try {
            const options = {
                maxSizeMB: 0.5,       
                maxWidthOrHeight: 800, 
                useWebWorker: true, 
            }
            
            const compressedFile = await imageCompression(file, options)

            const reader = new FileReader()
            reader.onloadend = () => {
                setImagePreviewUrl(reader.result as string)
                setIsCompressing(false)
            }
            reader.readAsDataURL(compressedFile)

        } catch (error) {
            console.error('Error during image processing:', error)
            alert(t('common.imageCompressionError') || 'Error al procesar la imagen. Por favor, intenta con un archivo más pequeño.')
            setIsCompressing(false)
        }
    }
    
    // 🛑 MODIFICACIÓN CLAVE: DEVUELVE EL BASE64 EN LA PROPIEDAD AUXILIAR
    const handleConfirm = () => {
        if (isCompressing) {
            alert(t('common.waitCompression') || 'Por favor, espera a que la imagen termine de procesarse.')
            return
        }
        if (!editedName || parseFloat(editedPrice) <= 0 || !editedDescription) {
             alert(t('common.fillRequiredFields') || 'Por favor, completa el Nombre, Precio y Descripción.')
             return
        }

        const modifiedArgs: ModalOutput = {
            name: editedName,
            price: parseFloat(editedPrice), 
            description: editedDescription,
            // ✅ Adjuntamos el payload auxiliar
            __aux_image_base64_payload__: imagePreviewUrl, 
        }
        
        onConfirm(modifiedArgs)
    }

    const statusIcon = actionDetails.status === 'success' ? (
        <CheckCircle size={18} className={styles.successIcon} />
    ) : actionDetails.status === 'error' ? (
        <ErrorCircle size={18} className={styles.errorIcon} />
    ) : null

    return (
        <div className={styles.modalOverlay}>
            <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
                <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
                    <XCircle size={20} />
                </button>

                <div className={styles.modalHeader}>
                    <ShoppingCart size={32} className={styles.headerIcon} />
                    <h2 className={styles.modalTitle}>{t('shopifyProductModal.title') || 'Crear/Editar Producto Shopify'}</h2>
                </div>

                <p className={styles.modalDescription}>
                    {t('shopifyProductModal.description') || 'Revisa y ajusta los detalles del producto antes de crearlo en tu tienda Shopify.'}
                </p>

                <div className={styles.formSection}>
                    
                    {/* 📸 CAMPO DE CARGA DE IMAGEN */}
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <ImageIcon size={16} /> {t('shopifyProductModal.imageLabel') || 'Imagen del Producto (Opcional)'}
                            {isCompressing && <Loader2 size={16} className={`${styles.loadingIcon} ${styles.spin}`} />}
                        </span>
                        <input
                            type="file"
                            accept="image/*"
                            onChange={handleImageChange}
                            className={styles.inputField}
                            disabled={isCompressing}
                        />
                    </label>

                    {/* 📸 PREVISUALIZACIÓN DE LA IMAGEN */}
                    {imagePreviewUrl && (
                        <div className={styles.mediaPreview}>
                            <img
                                src={imagePreviewUrl}
                                alt="Product Preview"
                                className={styles.previewImage}
                            />
                        </div>
                    )}
                    
                    {/* CAMPO EDITABLE: Nombre del producto */}
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <Tag size={16} /> {t('shopifyProductModal.nameLabel') || 'Nombre del Producto (Requerido)'}
                        </span>
                        <input
                            type="text"
                            value={editedName}
                            onChange={(e) => setEditedName(e.target.value)}
                            className={styles.inputField}
                        />
                    </label>

                    {/* CAMPO EDITABLE: Precio */}
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <Tag size={16} /> {t('shopifyProductModal.priceLabel') || 'Precio de Venta (Requerido)'}
                        </span>
                        <input
                            type="number"
                            step="0.01" 
                            value={editedPrice}
                            onChange={(e) => setEditedPrice(e.target.value)}
                            className={styles.inputField}
                        />
                    </label>

                    {/* CAMPO EDITABLE: Descripción */}
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <FileText size={16} /> {t('shopifyProductModal.descriptionLabel') || 'Descripción Detallada (Requerida)'}
                        </span>
                        <textarea
                            value={editedDescription}
                            onChange={(e) => setEditedDescription(e.target.value)}
                            rows={5}
                            className={styles.inputField}
                            placeholder={t('shopifyProductModal.descPlaceholder') || "Escribe la descripción de tu producto aquí..."}
                        />
                    </label>

                    {/* Detalles originales (colapsables) */}
                    <details className={styles.originalDetails}>
                        <summary className={styles.originalDetailsSummary}>
                            <Info size={18} /> {t('shopifyProductModal.originalDetails') || 'Ver detalles originales'}
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.originalDetailsContent}>
                            <p className={styles.detailItem}>
                                <strong>{t('shopifyProductModal.originalName') || 'Nombre Original'}:</strong>{' '}
                                {initialArgs?.name || t('common.notAvailable')}
                            </p>
                            <p className={styles.detailItem}>
                                <strong>{t('shopifyProductModal.originalPrice') || 'Precio Original'}:</strong>{' '}
                                {initialArgs?.price?.toFixed(2) || t('common.notAvailable')}
                            </p>
                            {initialArgs?.description && (
                                <p className={styles.detailItem}>
                                    <FileText size={16} className={styles.detailIcon} />
                                    <strong>{t('shopifyProductModal.originalDescriptionSnippet') || 'Descripción Original (Fragmento)'}:</strong>{' '}
                                    {initialArgs.description.substring(0, 150)}
                                    {initialArgs.description.length > 150 ? '...' : ''}
                                </p>
                            )}
                            {actionDetails.product_id && (
                                <p className={styles.detailItem}>
                                    <strong>{t('shopifyProductModal.productIdLabel') || 'ID del Producto'}:</strong> {actionDetails.product_id}
                                </p>
                            )}
                            {actionDetails.status && (
                                <p className={styles.detailItem}>
                                    {statusIcon}
                                    <strong>{t('common.statusLabel') || 'Estado'}:</strong>{' '}
                                    {actionDetails.status === 'success' ? t('common.success') : t('common.error')}
                                </p>
                            )}
                            {actionDetails.message && (
                                <p className={styles.detailItem}>
                                    <strong>{t('common.messageLabel') || 'Mensaje'}:</strong> {actionDetails.message}
                                </p>
                            )}
                            {actionDetails.admin_url && (
                                <p className={styles.detailItem}>
                                    <LinkIcon size={16} className={styles.detailIcon} />
                                    <strong>{t('shopifyProductModal.viewProduct') || 'Ver en Shopify'}:</strong>{' '}
                                    <a
                                        href={actionDetails.admin_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className={styles.actionLink}
                                    >
                                        {t('common.openLink') || 'Abrir Enlace'}
                                    </a>
                                </p>
                            )}
                        </div>
                    </details>
                </div>

                {/* Botones de acción del modal */}
                <div className={styles.modalActions}>
                    <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>
                        {t('common.cancelButton') || 'Cancelar'}
                    </button>
                    <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`} disabled={isCompressing}>
                        {t('common.confirmButton') || 'Confirmar y Crear Producto'}
                    </button>
                </div>
            </div>
        </div>
    )
}