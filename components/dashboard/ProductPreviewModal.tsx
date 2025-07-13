'use client';

import React from 'react';
import styles from '@/styles/ProductDatabasePage.module.css'; // Usaremos los mismos estilos o añadiremos específicos

// Define la interfaz Product (asegúrate de que sea la misma que en otros archivos)
interface Product {
  id: number;
  name: string;
  price: number | null;
  min_price: number | null;
  max_price: number | null;
  image_url: string;
  source_url: string;
  ratingStars: number | null;
  review_count: number | null;
  estimated_sales_monthly: number | null;
  estimated_revenue_monthly: number | null;
  platform: string | null;
  category: string | null;
  subcategory: string | null;
  seller_name: string | null;
  seller_country: string | null;
  shipping_cost: number | null;
  shipping_time_days: string | null;
  published_at: string | null;
  last_scraped_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  isInStock: boolean;
  freeShipping: boolean;
}

interface ProductPreviewModalProps {
  product: Product;
  onClose: () => void; // Función para cerrar el modal
}

const CloseIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18"></line>
    <line x1="6" y1="6" x2="18" y2="18"></line>
  </svg>
);

export default function ProductPreviewModal({ product, onClose }: ProductPreviewModalProps) {
  if (!product) return null; // No renderizar si no hay producto

  // URL de la imagen con proxy
  const cleanedImageUrl = product.image_url
    ? product.image_url.replace(/^https?:\/\//, '')
    : '';
  const proxyImageUrl = `/api/drop/image-proxy/${cleanedImageUrl}`;

  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modalContent} onClick={(e) => e.stopPropagation()}> {/* Evita que el clic en el contenido cierre el modal */}
        <button className={styles.modalCloseButton} onClick={onClose} aria-label="Cerrar vista previa">
          <CloseIcon />
        </button>

        <div className={styles.modalBody}>
          <div className={styles.modalImageContainer}>
            <img src={proxyImageUrl} alt={product.name} className={styles.modalImage} />
          </div>
          <div className={styles.modalDetails}>
            <h2 className={styles.modalProductName}>{product.name}</h2>
            <p className={styles.modalPrice}>
              Precio: {product.price !== null ? `$${product.price.toFixed(2)}` : 'N/A'}
            </p>
            {product.min_price !== null && product.max_price !== null && (
              <p className={styles.modalDetail}>Rango de Precio: ${product.min_price.toFixed(2)} - ${product.max_price.toFixed(2)}</p>
            )}
            {product.ratingStars !== null && (
              <p className={styles.modalDetail}>
                Valoración: {product.ratingStars} estrellas ({product.review_count || 0} reseñas)
              </p>
            )}
            {product.estimated_sales_monthly !== null && (
              <p className={styles.modalDetail}>Ventas Est. Mensuales: {product.estimated_sales_monthly.toLocaleString()}</p>
            )}
            {product.estimated_revenue_monthly !== null && (
              <p className={styles.modalDetail}>Ingresos Est. Mensuales: ${product.estimated_revenue_monthly.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
            )}
            {product.platform && (
              <p className={styles.modalDetail}>Plataforma: {product.platform}</p>
            )}
            {product.category && (
              <p className={styles.modalDetail}>Categoría: {product.category}</p>
            )}
            {product.seller_name && (
              <p className={styles.modalDetail}>Vendedor: {product.seller_name}</p>
            )}
            {product.seller_country && (
              <p className={styles.modalDetail}>País Vendedor: {product.seller_country}</p>
            )}
            {product.shipping_cost !== null && (
              <p className={styles.modalDetail}>Costo Envío: ${product.shipping_cost.toFixed(2)}</p>
            )}
            {product.shipping_time_days && (
              <p className={styles.modalDetail}>Tiempo Envío: {product.shipping_time_days}</p>
            )}
            {product.published_at && (
              <p className={styles.modalDetail}>Publicado: {product.published_at}</p>
            )}
            <p className={styles.modalDetail}>En Stock: {product.isInStock ? 'Sí' : 'No'}</p>
            <p className={styles.modalDetail}>Envío Gratis: {product.freeShipping ? 'Sí' : 'No'}</p>
            
            <a href={product.source_url} target="_blank" rel="noopener noreferrer" className={styles.modalSourceLink}>
              Ir a la Fuente del Producto
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}